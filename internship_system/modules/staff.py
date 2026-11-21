"""Coordinator, Placement Officer, HOD and Admin areas."""
from collections import Counter

from flask import Blueprint, abort, flash, redirect, render_template, request, session, url_for

from db import get_db
from modules import database as dbm
from modules import monitoring as mon
from modules.auth import (ROLE_LABELS, ROLES, create_user, current_user, hash_password,
                          role_required)
from modules.database import PLACEMENT_STATUSES
from utils import clean, parse_int

staff_bp = Blueprint("staff", __name__, url_prefix="/staff")
placement_bp = Blueprint("placement", __name__, url_prefix="/placement")
hod_bp = Blueprint("hod", __name__, url_prefix="/hod")
admin_bp = Blueprint("admin", __name__, url_prefix="/admin")

COMPANY_ROLES = ("coordinator", "placement", "hod")
DECIDERS = ("coordinator", "placement", "hod")       # selection and faculty allocation


def _back(default):
    return redirect(request.referrer or url_for(default))


# ====================== companies: sourcing -> coordinator -> HOD ======================
@staff_bp.route("/companies", methods=["GET", "POST"])
@role_required(*COMPANY_ROLES)
def companies():
    db, user = get_db(), current_user()
    if request.method == "POST":
        if user["role"] not in ("coordinator", "placement"):
            abort(403)
        f = request.form
        try:
            dbm.create_company(db, f.get("name"), f.get("industry"), f.get("location"),
                               f.get("website"), f.get("contact_email"),
                               verified=(user["role"] == "placement"))
            flash("Company added. It now follows the approval steps.", "success")
        except ValueError as err:
            flash(str(err), "error")
        return redirect(url_for("staff.companies"))
    tab = request.args.get("tab", "all")
    items = dbm.list_companies(db)
    if tab == "pending":
        items = [c for c in items if c["decision"] == "Pending"]
    elif tab == "awaiting":
        items = [c for c in items if c["decision"] == "Approved" and c["final"] == "Awaiting"]
    elif tab == "active":
        items = [c for c in items if c["active"]]
    elif tab == "rejected":
        items = [c for c in items if c["decision"] == "Rejected" or c["final"] == "Rejected"]
    elif tab == "unverified":
        items = [c for c in items if not c["verified"]]
    for c in items:
        c["skills"] = sorted({s for i in db.internships.find({"company_id": c["company_id"]}) for s in i["required_skills"]})
        c["liaison"] = dbm.list_liaison(db, c["company_id"])[:3] if user["role"] == "placement" else []
    return render_template("staff_companies.html", items=items, tab=tab)


@staff_bp.route("/companies/<int:company_id>/decision", methods=["POST"])
@role_required("coordinator")
def decide_company(company_id):
    try:
        dbm.set_decision(get_db(), company_id, request.form.get("decision"),
                         request.form.get("reason"), current_user()["name"])
        flash("Decision recorded.", "success")
    except ValueError as err:
        flash(str(err), "error")
    return _back("staff.companies")


@staff_bp.route("/companies/<int:company_id>/verify", methods=["POST"])
@role_required("placement")
def verify_company(company_id):
    try:
        dbm.verify_company(get_db(), company_id, request.form.get("note"), current_user()["name"])
        flash("Company information marked as verified.", "success")
    except ValueError as err:
        flash(str(err), "error")
    return _back("staff.companies")


@staff_bp.route("/companies/<int:company_id>/final", methods=["POST"])
@role_required("hod")
def final_company(company_id):
    try:
        dbm.set_final(get_db(), company_id, request.form.get("final"),
                      request.form.get("reason"), current_user()["name"])
        flash("Final decision recorded.", "success")
    except ValueError as err:
        flash(str(err), "error")
    return _back("staff.companies")


@staff_bp.route("/companies/<int:company_id>/liaison", methods=["POST"])
@role_required("placement")
def liaison(company_id):
    f = request.form
    try:
        dbm.add_liaison(get_db(), company_id, current_user()["user_id"],
                        f.get("contact_type"), f.get("person"), f.get("note"))
        flash("Contact logged.", "success")
    except ValueError as err:
        flash(str(err), "error")
    return _back("staff.companies")


# ====================== internships (roles and required skills) ======================
@staff_bp.route("/internships", methods=["GET", "POST"])
@role_required("coordinator", "placement")
def internships():
    db = get_db()
    if request.method == "POST":
        f = request.form
        try:
            dbm.create_internship(db, f.get("company_id"), f.get("title"), f.get("description"),
                                  f.get("required_skills"), f.get("min_cgpa"),
                                  f.get("duration_weeks"), f.get("stipend"), f.get("openings"))
            flash("Role saved with its required skills.", "success")
        except ValueError as err:
            flash(str(err), "error")
        return redirect(url_for("staff.internships"))
    return render_template("staff_internships.html", companies=dbm.list_companies(db),
                           items=dbm.list_internships(db, only_open=False))


@staff_bp.route("/internships/<int:internship_id>/toggle", methods=["POST"])
@role_required("coordinator", "placement")
def toggle_internship(internship_id):
    db = get_db()
    item = db.internships.find_one({"internship_id": internship_id})
    if not item:
        abort(404)
    db.internships.update_one({"internship_id": internship_id},
                              {"$set": {"status": "closed" if item["status"] == "open" else "open"}})
    return redirect(url_for("staff.internships"))


# ====================== applications: selection and faculty allocation ======================
@staff_bp.route("/applications")
@role_required(*DECIDERS)
def applications():
    db = get_db()
    status = request.args.get("status", "")
    apps = dbm.list_applications(db, **({"status": status} if status in mon.STATUS_FLOW else {}))
    for a in apps:
        a["next_states"] = mon.STATUS_FLOW[a["status"]]
    faculty = list(db.users.find({"role": "faculty", "active": {"$ne": False}}, {"_id": 0, "password": 0}))
    return render_template("staff_applications.html", apps=apps, faculty=faculty,
                           statuses=list(mon.STATUS_FLOW), current=status)


@staff_bp.route("/applications/<int:application_id>/status", methods=["POST"])
@role_required(*DECIDERS)
def set_status(application_id):
    try:
        mon.update_application_status(get_db(), application_id, request.form.get("status", ""),
                                      request.form.get("reason", ""), current_user()["name"])
        flash("Status updated and the student was notified.", "success")
    except ValueError as err:
        flash(str(err), "error")
    return _back("staff.applications")


@staff_bp.route("/applications/<int:application_id>/assign", methods=["POST"])
@role_required(*DECIDERS)
def assign(application_id):
    try:
        mon.assign_faculty(get_db(), application_id, parse_int(request.form.get("faculty_id"), "Faculty"))
        flash("Faculty guide assigned.", "success")
    except ValueError as err:
        flash(str(err), "error")
    return _back("staff.applications")


# ====================== placement officer ======================
@placement_bp.route("/students", methods=["GET", "POST"])
@role_required("placement")
def students():
    db = get_db()
    if request.method == "POST":
        try:
            sid = parse_int(request.form.get("student_id"), "Student")
            status = request.form.get("placement_status")
            if status not in PLACEMENT_STATUSES or status == "unrecorded":
                raise ValueError("Choose a placement status.")
            if not db.users.find_one({"user_id": sid, "role": "student"}):
                raise ValueError("Student not found.")
            db.users.update_one({"user_id": sid}, {"$set": {
                "placement_status": status, "placement_company": clean(request.form.get("company"), 100)}})
            mon.notify(db, sid, f"Your placement status was recorded: {PLACEMENT_STATUSES[status]}.",
                       "placement", "/student/profile")
            flash("Placement status recorded.", "success")
        except ValueError as err:
            flash(str(err), "error")
        return redirect(url_for("placement.students", **({"filter": request.args["filter"]} if request.args.get("filter") else {})))
    flt = request.args.get("filter", "")
    query = {"role": "student", **({"placement_status": flt} if flt in PLACEMENT_STATUSES else {})}
    items = list(db.users.find(query, {"_id": 0, "password": 0}).sort("name", 1))
    counts = Counter(u.get("placement_status", "unrecorded") for u in db.users.find({"role": "student"}))
    return render_template("placement_students.html", items=items, statuses=PLACEMENT_STATUSES,
                           counts=counts, current=flt)


# ====================== HOD ======================
@hod_bp.route("/reports")
@role_required("hod")
def reports():
    db = get_db()
    students = list(db.users.find({"role": "student"}))
    apps = dbm.list_applications(db)
    companies = dbm.list_companies(db)
    rows = []
    for a in apps:
        if a["status"] in ("Selected", "In Progress", "Completed"):
            latest = mon.latest_progress(db, a["application_id"])
            a["percent"] = latest["percent"] if latest else 0
            rows.append(a)
    grades = Counter(a["final_grade"] for a in apps if a.get("final_grade"))
    return render_template(
        "hod_reports.html",
        placement=[(PLACEMENT_STATUSES[k], Counter(s.get("placement_status", "unrecorded") for s in students).get(k, 0))
                   for k in PLACEMENT_STATUSES],
        app_status=[(s, sum(1 for a in apps if a["status"] == s)) for s in mon.STATUS_FLOW],
        company_stats=[("Approved & active", sum(c["active"] for c in companies)),
                       ("Awaiting HOD", sum(c["decision"] == "Approved" and c["final"] == "Awaiting" for c in companies)),
                       ("Pending coordinator", sum(c["decision"] == "Pending" for c in companies)),
                       ("Rejected", sum(c["decision"] == "Rejected" or c["final"] == "Rejected" for c in companies))],
        grades=sorted(grades.items()), rows=rows, open_cases=db.cases.count_documents({"status": "Open"}))


@hod_bp.route("/cases/<int:case_id>/resolve", methods=["POST"])
@role_required("hod")
def resolve(case_id):
    try:
        mon.resolve_case(get_db(), case_id, current_user(), request.form.get("resolution"))
        flash("Case resolved and the requester was notified.", "success")
    except ValueError as err:
        flash(str(err), "error")
    return redirect(url_for("main.cases"))


# ====================== admin ======================
@admin_bp.route("/users", methods=["GET", "POST"])
@role_required("admin")
def users():
    db = get_db()
    if request.method == "POST":
        f = request.form
        try:
            role = f.get("role")
            extra = {"department": clean(f.get("department"), 60)}
            if role == "student":
                extra.update(usn="", branch=clean(f.get("department"), 60), cgpa=0.0, skills=[],
                             placement_status="unrecorded", placement_company="", resume_text="", resume_file="")
            create_user(db, f.get("username"), f.get("password"), f.get("name"), role, **extra)
            flash("Account created.", "success")
        except ValueError as err:
            flash(str(err), "error")
        return redirect(url_for("admin.users"))
    role = request.args.get("role", "")
    flt = {"role": role} if role in ROLES else {}
    items = list(db.users.find(flt, {"_id": 0, "password": 0}).sort("user_id", 1))
    return render_template("admin_users.html", items=items, roles=ROLES, labels=ROLE_LABELS, current=role)


@admin_bp.route("/users/<int:user_id>/toggle", methods=["POST"])
@role_required("admin")
def toggle_user(user_id):
    db = get_db()
    if user_id == session.get("user_id"):
        flash("You cannot deactivate your own account.", "error")
        return _back("admin.users")
    user = db.users.find_one({"user_id": user_id})
    if not user:
        abort(404)
    db.users.update_one({"user_id": user_id}, {"$set": {"active": user.get("active") is False}})
    flash("Account updated.", "success")
    return _back("admin.users")


@admin_bp.route("/users/<int:user_id>/password", methods=["POST"])
@role_required("admin")
def reset_password(user_id):
    password = request.form.get("password", "")
    if len(password) < 6:
        flash("Password must be at least 6 characters.", "error")
    elif not get_db().users.find_one({"user_id": user_id}):
        abort(404)
    else:
        get_db().users.update_one({"user_id": user_id}, {"$set": {
            "password": hash_password(password), "failed_attempts": 0, "locked_until": None}})
        flash("Password reset.", "success")
    return _back("admin.users")


@admin_bp.route("/settings", methods=["GET", "POST"])
@role_required("admin")
def system_settings():
    db = get_db()
    if request.method == "POST":
        try:
            dbm.update_settings(db, request.form.get("min_match_percent"),
                                request.form.get("registration_open") == "on")
            flash("Settings saved.", "success")
        except ValueError as err:
            flash(str(err), "error")
        return redirect(url_for("admin.system_settings"))
    return render_template("admin_settings.html", s=dbm.settings())
