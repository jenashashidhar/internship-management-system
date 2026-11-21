"""JSON endpoints for the cross-engine calls listed in handbook section 5."""
from flask import Blueprint, jsonify, request, session

from db import get_db
from modules import database as dbm
from modules import monitoring as mon
from modules.auth import current_user, login_required, role_required, validate_user_access
from modules.matching import evaluate

api_bp = Blueprint("api", __name__, url_prefix="/api")


@api_bp.route("/validate-access")                      # OS -> DSA   validateUserAccess
@login_required
def validate_access():
    try:
        user_id = int(request.args.get("user_id", ""))
    except ValueError:
        return jsonify({"authorized": False, "message": "user_id must be a number"}), 400
    return jsonify(validate_user_access(user_id, request.args.get("role", "")))


@api_bp.route("/internships/<int:internship_id>")      # DBMS -> DSA  getInternshipDetails
@login_required
def internship_details(internship_id):
    item = dbm.get_internship(get_db(), internship_id)
    if not item:
        return jsonify({"error": "Internship not found"}), 404
    return jsonify({"internshipId": item["internship_id"], "title": item["title"],
                    "requiredSkills": item["required_skills"]})


@api_bp.route("/match/<int:internship_id>")             # preview of the E2 engine for the signed-in student
@role_required("student")
def match_preview(internship_id):
    item = dbm.get_internship(get_db(), internship_id)
    if not item:
        return jsonify({"error": "Internship not found"}), 404
    r = evaluate(current_user(), item, dbm.settings()["min_match_percent"])
    return jsonify({"matchPercent": r["match_percent"], "matched": r["matched"],
                    "missing": r["missing"], "eligible": r["eligible"]})


@api_bp.route("/applications/<int:application_id>/status", methods=["POST"])   # DSA -> CN
@role_required("coordinator", "placement", "hod")
def application_status(application_id):
    data = request.get_json(silent=True) or {}
    try:
        return jsonify(mon.update_application_status(get_db(), application_id, data.get("status", ""),
                                                         data.get("reason", ""), current_user()["name"]))
    except ValueError as err:
        return jsonify({"error": str(err)}), 400


@api_bp.route("/students/<int:student_id>/progress")   # DBMS -> CN  getStudentProgress
@login_required
def student_progress(student_id):
    user = current_user()
    if user["role"] == "student" and user["user_id"] != student_id:
        return jsonify({"error": "Forbidden"}), 403
    if user["role"] == "admin":
        return jsonify({"error": "Forbidden"}), 403
    return jsonify(mon.student_progress_summary(get_db(), student_id))


@api_bp.route("/notification-access")                   # CN -> OS     checkNotificationAccess
@login_required
def notification_access():
    user = current_user()
    return jsonify(mon.check_notification_access(get_db(), user["user_id"], user["role"]))


@api_bp.route("/notifications/unread-count")
@login_required
def unread():
    return jsonify({"count": mon.unread_count(get_db(), current_user()["user_id"])})
