"""E3 - DBMS: companies, internships, applications, settings, liaison log (PyMongo).

Relationships (foreign keys are enforced here in code, because MongoDB has none):
    users(student) 1--* applications *--1 internships *--1 companies

Company approval chain:
    proposed / sourced -> Coordinator decision (Approved | Rejected + reason | Pending)
                       -> HOD final approval  (Approved | Rejected + reason | Awaiting)
    A company is ACTIVE (visible to students) only when both say Approved.
"""
import re

from pymongo.errors import DuplicateKeyError, PyMongoError

from db import get_client, next_id
from modules.matching import normalize_skills
from modules.monitoring import notify, notify_role
from utils import clean, now, parse_float, parse_int

DECISIONS = ("Approved", "Rejected", "Pending")
FINALS = ("Approved", "Rejected")

PLACEMENT_STATUSES = {
    "placed_offer": "Placed - internship offer from the same organization",
    "placed_no_offer": "Placed - no internship offer",
    "unplaced": "Unplaced - must secure an internship independently",
    "unrecorded": "Not recorded yet",
}


class DuplicateApplication(Exception):
    """The student already applied to this internship."""


# ---------- system settings (Admin) ----------
def get_settings(db, defaults):
    doc = db.settings.find_one({"_id": "system"}) or {}
    return {"min_match_percent": float(doc.get("min_match_percent", defaults["MIN_MATCH_PERCENT"])),
            "registration_open": bool(doc.get("registration_open", defaults["REGISTRATION_OPEN"]))}


def update_settings(db, min_match_percent, registration_open):
    value = parse_float(min_match_percent, "Match threshold", 0, 100)
    db.settings.update_one({"_id": "system"},
                           {"$set": {"min_match_percent": value,
                                     "registration_open": bool(registration_open)}}, upsert=True)


def settings():
    """Convenience wrapper for request handlers."""
    from flask import current_app
    from db import get_db
    return get_settings(get_db(), current_app.config)


# ---------- companies ----------
def is_active(company):
    return bool(company) and company.get("decision") == "Approved" and company.get("final") == "Approved"


def create_company(db, name, industry, location, website="", contact_email="",
                   proposed_by=None, verified=False):
    name = clean(name, 100)
    if not name:
        raise ValueError("Company name is required.")
    if db.companies.find_one({"name": {"$regex": f"^{re.escape(name)}$", "$options": "i"}}):
        raise ValueError("A company with this name already exists.")
    doc = {"company_id": next_id(db, "companies"), "name": name,
           "industry": clean(industry, 80), "location": clean(location, 80),
           "website": clean(website, 120), "contact_email": clean(contact_email, 120),
           "proposed_by": proposed_by, "verified": verified, "verified_note": "",
           "decision": "Pending", "decision_reason": "",
           "final": "Awaiting", "final_reason": "", "created_at": now()}
    db.companies.insert_one(doc)
    return doc["company_id"]


def list_companies(db, **flt):
    companies = list(db.companies.find(flt, {"_id": 0}).sort("company_id", -1))
    ids = {c["proposed_by"] for c in companies if c.get("proposed_by")}
    names = {u["user_id"]: u["name"] for u in db.users.find({"user_id": {"$in": list(ids)}}, {"user_id": 1, "name": 1})}
    for c in companies:
        c["proposer"] = names.get(c.get("proposed_by"), "")
        c["active"] = is_active(c)
    return companies


def set_decision(db, company_id, decision, reason, actor_name):
    """Coordinator records Approved / Rejected (reason required) / Pending."""
    company = db.companies.find_one({"company_id": company_id})
    if not company:
        raise ValueError("Company not found.")
    if decision not in DECISIONS:
        raise ValueError("Choose Approved, Rejected or Pending.")
    reason = clean(reason, 300)
    if decision == "Rejected" and not reason:
        raise ValueError("A reason is required when rejecting a company.")
    final = "Awaiting" if decision == "Approved" else ("Rejected" if decision == "Rejected" else "Awaiting")
    db.companies.update_one({"company_id": company_id}, {"$set": {
        "decision": decision, "decision_reason": reason if decision == "Rejected" else "",
        "final": final, "final_reason": "" if final == "Awaiting" else "Rejected at coordinator stage",
        "decided_by": actor_name, "decided_at": now()}})
    if company.get("proposed_by"):
        text = f"Your proposed company {company['name']} was {decision.lower()} by the coordinator."
        if decision == "Rejected":
            text += f" Reason: {reason}"
        notify(db, company["proposed_by"], text, "company", "/student/propose")
    if decision == "Approved":
        notify_role(db, "hod", f"{company['name']} is approved by the coordinator and awaits your final approval.",
                    "company", "/staff/companies?tab=awaiting")


def set_final(db, company_id, final, reason, actor_name):
    """HOD gives the final approval. Only possible after the coordinator approved."""
    company = db.companies.find_one({"company_id": company_id})
    if not company:
        raise ValueError("Company not found.")
    if company["decision"] != "Approved":
        raise ValueError("The coordinator must approve the company first.")
    if final not in FINALS:
        raise ValueError("Choose Approved or Rejected.")
    reason = clean(reason, 300)
    if final == "Rejected" and not reason:
        raise ValueError("A reason is required when rejecting a company.")
    db.companies.update_one({"company_id": company_id}, {"$set": {
        "final": final, "final_reason": reason if final == "Rejected" else "",
        "final_by": actor_name, "final_at": now()}})
    if company.get("proposed_by"):
        text = f"The HOD gave final {final.lower()} to {company['name']}."
        if final == "Rejected":
            text += f" Reason: {reason}"
        notify(db, company["proposed_by"], text, "company", "/student/propose")
    if final == "Approved":
        notify_role(db, "student", f"{company['name']} is now open for internship applications.",
                    "company", "/student/internships")


def verify_company(db, company_id, note, actor_name):
    if not db.companies.find_one({"company_id": company_id}):
        raise ValueError("Company not found.")
    db.companies.update_one({"company_id": company_id}, {"$set": {
        "verified": True, "verified_note": clean(note, 200), "verified_by": actor_name, "verified_at": now()}})


def add_liaison(db, company_id, user_id, contact_type, person, note):
    if not db.companies.find_one({"company_id": company_id}):
        raise ValueError("Company not found.")
    note = clean(note, 400)
    if not note:
        raise ValueError("Write what was discussed.")
    db.liaison.insert_one({"liaison_id": next_id(db, "liaison"), "company_id": company_id,
                           "user_id": user_id, "contact_type": clean(contact_type, 30) or "Call",
                           "person": clean(person, 80), "note": note, "created_at": now()})


def list_liaison(db, company_id):
    return list(db.liaison.find({"company_id": company_id}, {"_id": 0}).sort("created_at", -1))


# ---------- internships ----------
def create_internship(db, company_id, title, description, required_skills,
                      min_cgpa, duration_weeks, stipend, openings):
    company_id = parse_int(company_id, "Company")
    if not db.companies.find_one({"company_id": company_id}):      # foreign key check
        raise ValueError("Selected company does not exist.")
    title = clean(title, 120)
    skills = normalize_skills(required_skills)
    if not title:
        raise ValueError("Role title is required.")
    if not skills:
        raise ValueError("List at least one required skill.")
    doc = {
        "internship_id": next_id(db, "internships"), "company_id": company_id,
        "title": title, "description": clean(description, 1000),
        "required_skills": skills,
        "min_cgpa": parse_float(min_cgpa or 0, "Minimum CGPA", 0, 10),
        "duration_weeks": parse_int(duration_weeks or 8, "Duration", 1, 52),
        "stipend": parse_int(stipend or 0, "Stipend", 0),
        "openings": parse_int(openings or 1, "Openings", 1),
        "applicants": 0, "status": "open", "created_at": now(),
    }
    db.internships.insert_one(doc)
    return doc["internship_id"]


def propose_company(db, student, form):
    """Student proposes an additional company (and the role/skills they would work on)."""
    skills = normalize_skills(form.get("required_skills", ""))
    if not skills:
        raise ValueError("List the skills the company needs.")
    company_id = create_company(db, form.get("name"), form.get("industry"), form.get("location"),
                                form.get("website"), form.get("contact_email"),
                                proposed_by=student["user_id"])
    create_internship(db, company_id, form.get("title") or "Intern", form.get("description"),
                      skills, 0, form.get("duration_weeks") or 8, form.get("stipend") or 0, 1)
    notify_role(db, "coordinator", f"{student['name']} proposed a new company: {clean(form.get('name'), 100)}.",
                "company", "/staff/companies?tab=pending")
    return company_id


def get_internship(db, internship_id):
    internship = db.internships.find_one({"internship_id": internship_id}, {"_id": 0})
    if internship:
        company = db.companies.find_one({"company_id": internship["company_id"]}, {"_id": 0}) or {}
        internship["company_name"] = company.get("name", "Unknown")
        internship["location"] = company.get("location", "")
        internship["company_active"] = is_active(company)
    return internship


def list_internships(db, only_open=True, query="", active_only=False):
    """Hash map of companies avoids one query per internship."""
    flt = {"status": "open"} if only_open else {}
    items = list(db.internships.find(flt, {"_id": 0}).sort("internship_id", 1))
    companies = {c["company_id"]: c for c in db.companies.find({}, {"_id": 0})}
    q = (query or "").strip().lower()
    result = []
    for item in items:
        company = companies.get(item["company_id"], {})
        item["company_name"] = company.get("name", "Unknown")
        item["location"] = company.get("location", "")
        item["company_active"] = is_active(company)
        if active_only and not item["company_active"]:
            continue
        haystack = " ".join([item["title"], item["company_name"], *item["required_skills"]]).lower()
        if not q or q in haystack:
            result.append(item)
    return result


# ---------- applications ----------
def get_user(db, user_id):
    return db.users.find_one({"user_id": user_id}, {"_id": 0, "password": 0})


def create_application(db, student_id, internship_id, match_percent, use_transactions=False):
    """Insert the application and bump the applicant counter as ONE unit of work.

    * USE_TRANSACTIONS=True  -> real MongoDB transaction (needs a replica set).
    * otherwise              -> compensating rollback if the second step fails.
    Raises DuplicateApplication when (student, internship) already exists.
    """
    if not db.users.find_one({"user_id": student_id, "role": "student"}):
        raise ValueError("Student does not exist.")
    internship = db.internships.find_one({"internship_id": internship_id, "status": "open"})
    if not internship:
        raise ValueError("Internship does not exist or is closed.")
    if not is_active(db.companies.find_one({"company_id": internship["company_id"]})):
        raise ValueError("This company is not approved yet.")

    doc = {"application_id": next_id(db, "applications"), "student_id": student_id,
           "internship_id": internship_id, "match_percent": match_percent,
           "status": "Applied", "status_reason": "", "faculty_id": None,
           "applied_at": now(), "updated_at": now()}

    def work(session):
        db.applications.insert_one(doc.copy(), session=session)
        db.internships.update_one({"internship_id": internship_id},
                                  {"$inc": {"applicants": 1}}, session=session)

    try:
        if use_transactions:
            with get_client().start_session() as session:
                session.with_transaction(lambda s: work(s))
        else:
            db.applications.insert_one(doc.copy())
            try:
                db.internships.update_one({"internship_id": internship_id}, {"$inc": {"applicants": 1}})
            except PyMongoError:
                db.applications.delete_one({"application_id": doc["application_id"]})  # rollback
                raise
    except DuplicateKeyError:
        raise DuplicateApplication("You have already applied to this internship.")
    return doc["application_id"]


def get_application(db, application_id):
    return db.applications.find_one({"application_id": application_id}, {"_id": 0})


def enrich_applications(db, applications):
    """Attach student, internship, company and faculty names using bulk look-ups."""
    if not applications:
        return []
    ids = lambda key: list({a[key] for a in applications if a.get(key)})
    users = {u["user_id"]: u for u in db.users.find(
        {"user_id": {"$in": ids("student_id") + ids("faculty_id")}}, {"_id": 0, "password": 0})}
    internships = {i["internship_id"]: i for i in db.internships.find(
        {"internship_id": {"$in": ids("internship_id")}}, {"_id": 0})}
    companies = {c["company_id"]: c for c in db.companies.find({}, {"_id": 0})}
    for a in applications:
        student = users.get(a["student_id"], {})
        internship = internships.get(a["internship_id"], {})
        a["student_name"] = student.get("name", "Unknown")
        a["student_usn"] = student.get("usn", "")
        a["internship_title"] = internship.get("title", "Unknown")
        a["required_skills"] = internship.get("required_skills", [])
        a["company_name"] = companies.get(internship.get("company_id"), {}).get("name", "Unknown")
        a["faculty_name"] = users.get(a.get("faculty_id"), {}).get("name", "")
    return applications


def list_applications(db, **flt):
    apps = list(db.applications.find(flt, {"_id": 0}).sort("applied_at", -1))
    return enrich_applications(db, apps)
