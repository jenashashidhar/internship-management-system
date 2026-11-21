"""Internship Management System - Flask entry point.

Run:  python app.py        then open http://127.0.0.1:5000
"""
from datetime import timedelta

from flask import Flask, render_template, session

import db as database
from config import Config


def create_app(config=None):
    app = Flask(__name__)
    app.config.from_object(Config)
    if config:
        app.config.update(config)
    app.permanent_session_lifetime = timedelta(minutes=app.config["SESSION_TIMEOUT_MIN"] * 4)
    database.init_app(app)
    import os
    os.makedirs(app.config["UPLOAD_DIR"], exist_ok=True)

    from modules.api import api_bp
    from modules.auth import auth_bp, current_user
    from modules.staff import admin_bp, hod_bp, placement_bp, staff_bp
    from modules.views import faculty_bp, main_bp, student_bp
    for bp in (auth_bp, main_bp, student_bp, faculty_bp, staff_bp, placement_bp, hod_bp, admin_bp, api_bp):
        app.register_blueprint(bp)

    @app.context_processor
    def inject_globals():
        user = current_user() if "user_id" in session else None
        unread = 0
        if user:
            from modules.monitoring import unread_count
            unread = unread_count(database.get_db(), user["user_id"])
        return {"me": user, "unread": unread}

    @app.template_filter("label")
    def role_label(role):
        from modules.auth import ROLE_LABELS
        return ROLE_LABELS.get(role, role)

    @app.template_filter("dt")
    def fmt_date(value, pattern="%d %b %Y, %H:%M"):
        return value.strftime(pattern) if value else ""

    @app.errorhandler(403)
    def forbidden(_):
        return render_template("error.html", code=403, title="Access denied",
                               message="Your role does not have permission to open this page."), 403

    @app.errorhandler(404)
    def not_found(_):
        return render_template("error.html", code=404, title="Page not found",
                               message="Check the address or go back to your dashboard."), 404

    @app.errorhandler(500)
    def server_error(_):
        return render_template("error.html", code=500, title="Something went wrong",
                               message="The error was logged. Please try again."), 500

    return app


if __name__ == "__main__":
    create_app().run(debug=True)
