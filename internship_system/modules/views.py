"""Page routes shared by all roles, plus the Student and Faculty Guide areas."""
import os

from flask import (Blueprint, abort, current_app, flash, redirect, render_template,
                   request, send_from_directory, url_for)

from db import get_db
from modules import database as dbm
from modules import monitoring as mon
from modules.auth import current_user, login_required, role_required
from modules.database import PLACEMENT_STATUSES, settings
from modules.matching import (DuplicateChecker, evaluate, match_percentage, missing_skills,
                              normalize_skills, rank_internships)
from utils import clean, parse_float, parse_int, save_upload

main_bp = Blueprint("main", __name__)
student_bp = Blueprint("student", __name__, url_prefix="/student")
faculty_bp = Blueprint("faculty", __name__, url_prefix="/faculty")

STAFF_ROLES = ("coordinator", "placement", "faculty", "hod", "admin")


def _min_match():
    return settings()["min_match_percent"]


# ====================== dashboard ======================
@main_bp.route("/")
def home():
    return redirect(url_for("main.dashboard"))


@main_bp.route("/dashboard")
@login_required
def dashboard():
    db, user = get_db(), current_user()
    role = user["role"]
    ctx = {"notifications": mon.list_notifications(db, user["user_id"], 5)}
    unread = ("Unread alerts", mon.unread_count(db, user["user_id"]))
    if role == "student":
        apps = dbm.list_applications(db, student_id=user["user_id"])
        ranked = rank_internships(user, dbm.list_internships(db, active_only=True), _min_match())
        applied = {a["internship_id"] for a in apps}
        ctx.update(applications=apps[:5],
                   placement=PLACEMENT_STATUSES.get(user.get("placement_status", "unrecorded")),
                   top_matches=[r for r in ranked if r["eligible"] and r["internship_id"] not in applied][:3],
                   stats=[("Applications", len(apps)),
                          ("Shortlisted", sum(a["status"] == "Shortlisted" for a in apps)),
                          ("Active internships", sum(a["status"] in ("Selected", "In Progress") for a in apps)),
                          unread])
    elif role == "coordinator":
        apps = dbm.list_applications(db)
        ctx.update(applications=apps[:6],
                   stats=[("Companies awaiting decision", db.companies.count_documents({"decision": "Pending"})),
                          ("Active companies", db.companies.count_documents({"decision": "Approved", "final": "Approved"})),
                          ("Applications to review", sum(a["status"] in ("Applied", "Shortlisted") for a in apps)),
                          unread])
    elif role == "placement":
        apps = dbm.list_applications(db)
        ctx.update(applications=apps[:6],
                   stats=[("Students not classified", db.users.count_documents({"role": "student", "placement_status": "unrecorded"})),
                          ("Unverified companies", db.companies.count_documents({"verified": False})),
                          ("Applications to review", sum(a["status"] in ("Applied", "Shortlisted") for a in apps)),
                          unread])
    elif role == "hod":
        apps = dbm.list_applications(db)
        ctx.update(applications=apps[:6],
                   stats=[("Awaiting final approval", db.companies.count_documents({"decision": "Approved", "final": "Awaiting"})),
                          ("Open cases", db.cases.count_documents({"status": "Open"})),
                          ("Active internships", sum(a["status"] in ("Selected", "In Progress") for a in apps)),
                          unread])
    elif role == "faculty":
        apps = dbm.list_applications(db, faculty_id=user["user_id"])
        ctx.update(applications=apps,
                   stats=[("Assigned students", len(apps)),
                          ("In progress", sum(a["status"] == "In Progress" for a in apps)),
                          ("Ready for grading", sum(a["status"] == "Completed" and "final_grade" not in a for a in apps)),
                          unread])
    else:   # admin
        ctx.update(applications=[],
                   stats=[("Users", db.users.count_documents({})),
                          ("Students", db.users.count_documents({"role": "student"})),
                          ("Inactive accounts", db.users.count_documents({"active": False})),
                          unread])
    return render_template("dashboard.html", **ctx)


# ====================== notifications ======================
@main_bp.route("/notifications", methods=["GET", "POST"])
@login_required
def notifications():
    db, user = get_db(), current_user()
    if request.method == "POST":
        mon.mark_all_read(db, user["user_id"])
        return redirect(url_for("main.notifications"))
    return render_template("notifications.html", items=mon.list_notifications(db, user["user_id"]))


# ====================== exceptional cases ======================
@main_bp.route("/cases", methods=["GET", "POST"])
@login_required
def cases():
    db, user = get_db(), current_user()
    if user["role"] == "admin":
        abort(403)
    if request.method == "POST":
        if user["role"] == "hod":
            abort(403)
        try:
            app_id = request.form.get("application_id")
            mon.raise_case(db, user, request.form.get("subject"), request.form.get("description"),
                           parse_int(app_id, "Application") if app_id else None)
            flash("Case sent to the HOD.", "success")
        except ValueError as err:
            flash(str(err), "error")
        return redirect(url_for("main.cases"))
    flt = {} if user["role"] == "hod" else {"raised_by": user["user_id"]}
    items = list(db.cases.find(flt, {"_id": 0}).sort("case_id", -1))
    return render_template("cases.html", items=items)


# ====================== file downloads ======================
@main_bp.route("/files/<kind>/<int:item_id>")
@login_required
def download(kind, item_id):
    db, user = get_db(), current_user()
    root = current_app.config["UPLOAD_DIR"]
    if kind == "resume":
        owner = db.users.find_one({"user_id": item_id, "role": "student"})
        if not owner or not owner.get("resume_file"):
            abort(404)
        if user["role"] == "student" and user["user_id"] != item_id:
            abort(403)
        return send_from_directory(os.path.join(root, "resumes"), owner["resume_file"],
                                   download_name=owner.get("resume_name") or owner["resume_file"])
    if kind == "assignment":
        item = db.assignments.find_one({"assignment_id": item_id})
        if not item:
            abort(404)
        app = dbm.get_application(db, item["application_id"]) or {}
        allowed = (user["role"] in ("coordinator", "placement", "hod", "admin")
                   or (user["role"] == "student" and item["student_id"] == user["user_id"])
                   or (user["role"] == "faculty" and app.get("faculty_id") == user["user_id"]))
        if not allowed:
            abort(403)
        return send_from_directory(os.path.join(root, "assignments"), item["stored_name"],
                                   download_name=item["original_name"])
    abort(404)


# ====================== student ======================
@student_bp.route("/profile", methods=["GET", "POST"])
@role_required("student")
def profile():
    db, user = get_db(), current_user()
    if request.method == "POST":
        try:
            skills = normalize_skills(request.form.get("skills", ""))
            if not skills:
                raise ValueError("Add at least one skill.")
            update = {"skills": skills, "cgpa": parse_float(request.form.get("cgpa"), "CGPA", 0, 10),
                      "branch": clean(request.form.get("branch"), 60),
                      "usn": clean(request.form.get("usn"), 20).upper(),
                      "resume_text": clean(request.form.get("resume_text"), 2000)}
            upload = request.files.get("resume")
            if upload and upload.filename:
                stored, original = save_upload(upload, "resumes", str(user["user_id"]),
                                               {"pdf", "doc", "docx"})
                update.update(resume_file=stored, resume_name=original)
            db.users.update_one({"user_id": user["user_id"]}, {"$set": update})
            flash("Profile saved. Your match scores are updated.", "success")
            return redirect(url_for("student.profile"))
        except ValueError as err:
            flash(str(err), "error")
    return render_template("profile.html", student=db.users.find_one({"user_id": user["user_id"]}),
                           placement=PLACEMENT_STATUSES)


@student_bp.route("/internships")
@role_required("student")
def internships():
    db, user = get_db(), current_user()
    q, show_all = request.args.get("q", ""), request.args.get("all") == "1"
    items = dbm.list_internships(db, query=q, active_only=True)
    ranked = rank_internships(user, items, _min_match())
    if not show_all:
        ranked = [r for r in ranked if r["eligible"]]          # only companies that meet the threshold
    applied = {a["internship_id"] for a in db.applications.find({"student_id": user["user_id"]})}
    return render_template("internships.html", items=ranked, applied=applied, q=q,
                           show_all=show_all, min_match=_min_match())


@student_bp.route("/internships/<int:internship_id>")
@role_required("student")
def internship_detail(internship_id):
    db, user = get_db(), current_user()
    internship = dbm.get_internship(db, internship_id)
    if not internship or not internship["company_active"]:
        abort(404)
    result = evaluate(user, internship, _min_match())
    pairs = [(a["student_id"], a["internship_id"])
             for a in db.applications.find({"student_id": user["user_id"]})]
    already = DuplicateChecker(pairs).is_duplicate(user["user_id"], internship_id)
    return render_template("internship_detail.html", i=result, already=already)


@student_bp.route("/internships/<int:internship_id>/apply", methods=["POST"])
@role_required("student")
def apply(internship_id):
    db, user = get_db(), current_user()
    internship = dbm.get_internship(db, internship_id)
    if not internship or not internship["company_active"]:
        abort(404)
    result = evaluate(user, internship, _min_match())
    if not result["eligible"]:
        flash(result["eligibility_reason"], "error")
        return redirect(url_for("student.internship_detail", internship_id=internship_id))
    try:
        dbm.create_application(db, user["user_id"], internship_id, result["match_percent"],
                               current_app.config["USE_TRANSACTIONS"])
    except dbm.DuplicateApplication as err:
        flash(str(err), "error")
        return redirect(url_for("student.internship_detail", internship_id=internship_id))
    except ValueError as err:
        flash(str(err), "error")
        return redirect(url_for("student.internships"))
    mon.notify(db, user["user_id"], f"Application submitted for {internship['title']}.",
               "status", "/student/applications")
    for role in ("coordinator", "placement"):
        mon.notify_role(db, role, f"{user['name']} applied for {internship['title']} "
                        f"({result['match_percent']:.0f}% match).", "application", "/staff/applications")
    flash("Application submitted.", "success")
    return redirect(url_for("student.applications"))


@student_bp.route("/applications")
@role_required("student")
def applications():
    user = current_user()
    apps = dbm.list_applications(get_db(), student_id=user["user_id"])
    for a in apps:                                   # skill gap shown to the student
        a["missing"] = missing_skills(user.get("skills", []), a["required_skills"])
    return render_template("applications.html", apps=apps)


@student_bp.route("/propose", methods=["GET", "POST"])
@role_required("student")
def propose():
    db, user = get_db(), current_user()
    if request.method == "POST":
        try:
            dbm.propose_company(db, user, request.form)
            flash("Company proposed. The coordinator will review it.", "success")
        except ValueError as err:
            flash(str(err), "error")
        return redirect(url_for("student.propose"))
    mine = dbm.list_companies(db, proposed_by=user["user_id"])
    return render_template("propose.html", mine=mine)


@student_bp.route("/progress", methods=["GET", "POST"])
@role_required("student")
def progress():
    db, user = get_db(), current_user()
    if request.method == "POST":
        try:
            mon.add_progress(db, parse_int(request.form.get("application_id"), "Application"),
                             user["user_id"], request.form.get("percent"), request.form.get("note"))
            flash("Progress saved. Your faculty guide has been notified.", "success")
        except ValueError as err:
            flash(str(err), "error")
        return redirect(url_for("student.progress"))
    apps = [a for a in dbm.list_applications(db, student_id=user["user_id"])
            if a["status"] in ("Selected", "In Progress", "Completed")]
    for a in apps:
        a["history"] = mon.progress_history(db, a["application_id"])
        a["feedback"] = mon.feedback_history(db, a["application_id"])
        a["assignments"] = mon.list_assignments(db, a["application_id"])
        a["percent"] = a["history"][-1]["percent"] if a["history"] else 0
    return render_template("progress.html", apps=apps)


@student_bp.route("/assignments", methods=["POST"])
@role_required("student")
def submit_assignment():
    db, user = get_db(), current_user()
    try:
        app_id = parse_int(request.form.get("application_id"), "Application")
        stored, original = save_upload(request.files.get("file"), "assignments", f"{user['user_id']}_{app_id}")
        mon.add_assignment(db, app_id, user["user_id"], request.form.get("title"),
                           request.form.get("note"), stored, original)
        flash("Assignment submitted.", "success")
    except ValueError as err:
        flash(str(err), "error")
    return redirect(url_for("student.progress"))


# ====================== faculty guide ======================
@faculty_bp.route("/reviews")
@role_required("faculty")
def reviews():
    db, user = get_db(), current_user()
    apps = dbm.list_applications(db, faculty_id=user["user_id"])
    for a in apps:
        a["latest"] = mon.latest_progress(db, a["application_id"])
    return render_template("faculty_reviews.html", apps=apps)


@faculty_bp.route("/reviews/<int:application_id>", methods=["GET", "POST"])
@role_required("faculty")
def review(application_id):
    db, user = get_db(), current_user()
    app = dbm.get_application(db, application_id)
    if not app or app.get("faculty_id") != user["user_id"]:
        abort(403)
    if request.method == "POST":
        try:
            mon.add_feedback(db, application_id, user["user_id"],
                             request.form.get("comment"), request.form.get("score"))
            flash("Feedback saved and sent to the student.", "success")
        except ValueError as err:
            flash(str(err), "error")
        return redirect(url_for("faculty.review", application_id=application_id))
    app = dbm.enrich_applications(db, [app])[0]
    return render_template("faculty_review.html", a=app, history=mon.progress_history(db, application_id),
                           feedback=mon.feedback_history(db, application_id),
                           assignments=mon.list_assignments(db, application_id))


@faculty_bp.route("/reviews/<int:application_id>/grade", methods=["POST"])
@role_required("faculty")
def grade(application_id):
    try:
        letter = mon.award_grade(get_db(), application_id, current_user()["user_id"],
                                 request.form.get("marks"), request.form.get("remarks"))
        flash(f"Final grade {letter} awarded.", "success")
    except ValueError as err:
        flash(str(err), "error")
    return redirect(url_for("faculty.review", application_id=application_id))
