"""E1 - OS: authentication, role identification, session management, access control."""
import hashlib
import hmac
import secrets
from datetime import timedelta
from functools import wraps

from flask import (Blueprint, abort, current_app, flash, g, redirect,
                   render_template, request, session, url_for)

from db import get_db, next_id
from utils import clean, now, parse_float, valid_username

auth_bp = Blueprint("auth", __name__)

ROLES = ("student", "coordinator", "placement", "faculty", "hod", "admin")
ROLE_LABELS = {"student": "Student", "coordinator": "Internship Coordinator",
               "placement": "Placement Officer", "faculty": "Faculty Guide", "hod": "HOD", "admin": "Admin"}

# Role -> permission mapping (Sprint 1 design: role-permission mapping)
ROLE_PERMISSIONS = {
    "student": {"view_companies", "propose_company", "apply", "track_applications", "submit_progress",
                "submit_assignment", "view_feedback", "view_grade", "manage_resume", "raise_case"},
    "coordinator": {"manage_companies", "manage_internships", "decide_company", "manage_applications",
                    "assign_faculty", "raise_case"},
    "placement": {"record_placement", "verify_company", "company_liaison", "manage_applications",
                  "assign_faculty", "select_company", "raise_case"},
    "faculty": {"monitor_progress", "give_feedback", "award_grade", "raise_case"},
    "hod": {"final_approval", "view_reports", "resolve_case", "manage_applications",
            "assign_faculty", "select_company"},
    "admin": {"manage_users", "system_config"},
}


# ---------- password hashing (SHA-256 with a random salt) ----------
def hash_password(password, salt=None):
    salt = salt or secrets.token_hex(16)
    digest = hashlib.sha256((salt + password).encode("utf-8")).hexdigest()
    return f"{salt}${digest}"


def verify_password(password, stored):
    try:
        salt, digest = stored.split("$", 1)
    except ValueError:
        return False
    candidate = hashlib.sha256((salt + password).encode("utf-8")).hexdigest()
    return hmac.compare_digest(candidate, digest)


def has_permission(role, permission):
    return permission in ROLE_PERMISSIONS.get(role, set())


# ---------- session helpers ----------
def current_user():
    if "user" in g:
        return g.user
    g.user = None
    uid = session.get("user_id")
    if uid:
        g.user = get_db().users.find_one({"user_id": uid}, {"_id": 0, "password": 0})
    return g.user


def _session_expired():
    last = session.get("last_active")
    if last is None:
        return True
    return (now().timestamp() - last) > current_app.config["SESSION_TIMEOUT_MIN"] * 60


def login_required(view):
    @wraps(view)
    def wrapper(*args, **kwargs):
        if "user_id" not in session:
            flash("Please sign in to continue.", "info")
            return redirect(url_for("auth.login", next=request.path))
        if _session_expired():
            session.clear()
            flash("Your session expired. Please sign in again.", "info")
            return redirect(url_for("auth.login"))
        session["last_active"] = now().timestamp()
        user = current_user()
        if user is None or user.get("active") is False:
            session.clear()
            flash("This account is not active.", "error")
            return redirect(url_for("auth.login"))
        return view(*args, **kwargs)
    return wrapper


def role_required(*roles):
    def decorator(view):
        @wraps(view)
        @login_required
        def wrapper(*args, **kwargs):
            if session.get("role") not in roles:
                abort(403)
            return view(*args, **kwargs)
        return wrapper
    return decorator


def validate_user_access(user_id, role):
    """API used by other engines: is this user really registered with this role?"""
    user = get_db().users.find_one({"user_id": user_id}, {"_id": 0, "role": 1})
    if user and user["role"] == role:
        return {"authorized": True, "message": "Access granted"}
    return {"authorized": False, "message": "Access denied"}


# ---------- user creation ----------
def create_user(db, username, password, name, role, **extra):
    if role not in ROLES:
        raise ValueError("Unknown role.")
    username = clean(username, 30).lower()
    if not valid_username(username):
        raise ValueError("Username must be 3-30 letters, numbers, dots or underscores.")
    if len(password or "") < 6:
        raise ValueError("Password must be at least 6 characters.")
    if not clean(name, 80):
        raise ValueError("Name is required.")
    if db.users.find_one({"username": username}):
        raise ValueError("That username is already taken.")
    doc = {
        "user_id": next_id(db, "users"), "username": username,
        "password": hash_password(password), "name": clean(name, 80), "role": role,
        "active": True, "failed_attempts": 0, "locked_until": None, "created_at": now(), **extra,
    }
    db.users.insert_one(doc)
    return doc["user_id"]


# ---------- routes ----------
@auth_bp.route("/login", methods=["GET", "POST"])
def login():
    if "user_id" in session and not _session_expired():
        return redirect(url_for("main.dashboard"))
    if request.method == "POST":
        db = get_db()
        username = clean(request.form.get("username"), 30).lower()
        password = request.form.get("password", "")
        user = db.users.find_one({"username": username})
        cfg = current_app.config

        if user and user.get("active") is False:
            flash("This account is deactivated. Contact the admin.", "error")
        elif user and user.get("locked_until") and user["locked_until"] > now():
            flash("Too many failed attempts. Try again in a few minutes.", "error")
        elif user and verify_password(password, user["password"]):
            db.users.update_one({"user_id": user["user_id"]},
                                {"$set": {"failed_attempts": 0, "locked_until": None}})
            session.clear()
            session.permanent = True
            session.update(user_id=user["user_id"], role=user["role"], name=user["name"],
                           last_active=now().timestamp())
            flash(f"Welcome back, {user['name']}.", "success")
            nxt = request.args.get("next", "")
            return redirect(nxt if nxt.startswith("/") and not nxt.startswith("//")
                            else url_for("main.dashboard"))
        else:
            if user:
                attempts = user.get("failed_attempts", 0) + 1
                update = {"failed_attempts": attempts}
                if attempts >= cfg["MAX_FAILED_LOGINS"]:
                    update.update(failed_attempts=0,
                                  locked_until=now() + timedelta(minutes=cfg["LOCK_MINUTES"]))
                db.users.update_one({"user_id": user["user_id"]}, {"$set": update})
            # Same message for unknown user and wrong password (no account enumeration)
            flash("Incorrect username or password.", "error")
    return render_template("login.html")


@auth_bp.route("/register", methods=["GET", "POST"])
def register():
    """Only students can self-register (Admin can close registration). Staff accounts come from the Admin."""
    from modules.database import settings
    if not settings()["registration_open"]:
        flash("Registration is closed. Ask the admin for an account.", "info")
        return redirect(url_for("auth.login"))
    if request.method == "POST":
        f = request.form
        try:
            if f.get("password") != f.get("confirm"):
                raise ValueError("Passwords do not match.")
            from modules.matching import normalize_skills
            cgpa = parse_float(f.get("cgpa"), "CGPA", 0, 10)
            skills = normalize_skills(f.get("skills", ""))
            if not skills:
                raise ValueError("Add at least one skill.")
            create_user(get_db(), f.get("username"), f.get("password"), f.get("name"),
                        "student", usn=clean(f.get("usn"), 20).upper(),
                        branch=clean(f.get("branch"), 60), cgpa=cgpa, skills=skills,
                        placement_status="unrecorded", placement_company="",
                        resume_text="", resume_file="")
            flash("Account created. You can sign in now.", "success")
            return redirect(url_for("auth.login"))
        except ValueError as err:
            flash(str(err), "error")
    return render_template("register.html")


@auth_bp.route("/logout")
def logout():
    session.clear()
    flash("You have been signed out.", "info")
    return redirect(url_for("auth.login"))
