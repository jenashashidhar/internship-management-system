"""E4 - CN: status workflow, progress monitoring, faculty feedback and notifications."""
from collections import deque

from db import next_id
from utils import clean, now, parse_int

# ---------- status-based workflow ----------
STATUS_FLOW = {
    "Applied": ["Shortlisted", "Rejected"],
    "Shortlisted": ["Selected", "Rejected"],
    "Selected": ["In Progress", "Completed"],
    "In Progress": ["Completed"],
    "Rejected": [],
    "Completed": [],
}


def can_transition(current, new):
    return new in STATUS_FLOW.get(current, [])


# ---------- FIFO notification queue ----------
class FifoQueue:
    """First notification in is the first delivered: A, B, C -> A, B, C."""

    def __init__(self, items=()):
        self._items = deque(items)

    def enqueue(self, item):
        self._items.append(item)

    def dequeue(self):
        return self._items.popleft() if self._items else None     # empty queue -> None

    def is_empty(self):
        return not self._items

    def __len__(self):
        return len(self._items)


def notify(db, user_id, message, kind="info", link=""):
    """Put a notification on the queue, then deliver the queue in FIFO order."""
    db.notifications.insert_one({
        "notification_id": next_id(db, "notifications"), "user_id": user_id,
        "message": clean(message, 300), "kind": kind, "link": link,
        "state": "queued", "read": False, "created_at": now()})
    deliver_pending(db)


def notify_role(db, role, message, kind="info", link=""):
    for user in db.users.find({"role": role}, {"user_id": 1}):
        notify(db, user["user_id"], message, kind, link)


def deliver_pending(db):
    """Dequeue oldest-first and mark each as delivered. Returns how many were delivered."""
    queued = db.notifications.find({"state": "queued"}).sort("notification_id", 1)
    queue = FifoQueue(queued)
    delivered = 0
    while not queue.is_empty():
        item = queue.dequeue()
        db.notifications.update_one({"notification_id": item["notification_id"]},
                                    {"$set": {"state": "delivered", "delivered_at": now()}})
        delivered += 1
    return delivered


def list_notifications(db, user_id, limit=50):
    return list(db.notifications.find({"user_id": user_id, "state": "delivered"}, {"_id": 0})
                .sort("notification_id", -1).limit(limit))


def unread_count(db, user_id):
    return db.notifications.count_documents(
        {"user_id": user_id, "state": "delivered", "read": False})


def mark_all_read(db, user_id):
    db.notifications.update_many({"user_id": user_id, "read": False}, {"$set": {"read": True}})


def check_notification_access(db, user_id, role):
    user = db.users.find_one({"user_id": user_id}, {"role": 1})
    ok = bool(user and user["role"] == role)
    return {"authorized": ok,
            "message": "Notification access granted" if ok else "Notification access denied"}


# ---------- application status ----------
def update_application_status(db, application_id, new_status, reason="", actor_name=""):
    """Move an application along the workflow. Rejection needs a reason the student can read."""
    app = db.applications.find_one({"application_id": application_id})
    if not app:
        raise ValueError("Application not found.")
    if not can_transition(app["status"], new_status):
        raise ValueError(f"Cannot move an application from {app['status']} to {new_status}.")
    reason = clean(reason, 300)
    if new_status == "Rejected" and not reason:
        raise ValueError("Give a reason when rejecting an application.")
    db.applications.update_one({"application_id": application_id}, {"$set": {
        "status": new_status, "status_reason": reason if new_status == "Rejected" else "",
        "decided_by": actor_name, "updated_at": now()}})
    internship = db.internships.find_one({"internship_id": app["internship_id"]}) or {}
    text = f"Your application for {internship.get('title', 'an internship')} is now {new_status}."
    if new_status == "Rejected":
        text += f" Reason: {reason}"
    notify(db, app["student_id"], text, "status", "/student/applications")
    if app.get("faculty_id") and new_status in ("Completed",):
        notify(db, app["faculty_id"], f"Application #{application_id} has been completed.",
               "status", f"/faculty/reviews/{application_id}")
    return {"message": "Status update received", "status": new_status}


def assign_faculty(db, application_id, faculty_id):
    app = db.applications.find_one({"application_id": application_id})
    faculty = db.users.find_one({"user_id": faculty_id, "role": "faculty"})
    if not app:
        raise ValueError("Application not found.")
    if not faculty:
        raise ValueError("Faculty member not found.")
    if app["status"] not in ("Selected", "In Progress", "Completed"):
        raise ValueError("Faculty can only be assigned after the student is selected.")
    db.applications.update_one({"application_id": application_id},
                               {"$set": {"faculty_id": faculty_id, "updated_at": now()}})
    notify(db, faculty_id, f"You have been assigned to review application #{application_id}.",
           "assignment", f"/faculty/reviews/{application_id}")
    notify(db, app["student_id"], f"{faculty['name']} is your faculty mentor.",
           "assignment", "/student/progress")


# ---------- progress ----------
def add_progress(db, application_id, student_id, percent, note):
    app = db.applications.find_one({"application_id": application_id, "student_id": student_id})
    if not app:
        raise ValueError("Application not found.")
    if app["status"] not in ("Selected", "In Progress"):
        raise ValueError("Progress can only be updated for a selected, active internship.")
    percent = parse_int(percent, "Progress", 0, 100)
    note = clean(note, 500)
    if not note:
        raise ValueError("Write a short note about what you did.")
    last = db.progress.find_one({"application_id": application_id}, sort=[("created_at", -1)])
    if last and percent < last["percent"]:
        raise ValueError(f"Progress cannot go below your last update ({last['percent']}%).")
    status = "Completed" if percent == 100 else "In Progress"
    db.progress.insert_one({"progress_id": next_id(db, "progress"), "application_id": application_id,
                            "student_id": student_id, "percent": percent, "status": status,
                            "note": note, "created_at": now()})
    if app["status"] != status:
        db.applications.update_one({"application_id": application_id},
                                   {"$set": {"status": status, "updated_at": now()}})
    if app.get("faculty_id"):
        notify(db, app["faculty_id"], f"Progress update ({percent}%) on application #{application_id}.",
               "progress", f"/faculty/reviews/{application_id}")
    return {"studentId": student_id, "progressStatus": status, "percent": percent}


def progress_history(db, application_id):
    return list(db.progress.find({"application_id": application_id}, {"_id": 0}).sort("created_at", 1))


def latest_progress(db, application_id):
    return db.progress.find_one({"application_id": application_id}, {"_id": 0},
                                sort=[("created_at", -1)])


def student_progress_summary(db, student_id):
    """Used by the DBMS -> CN API: getStudentProgress(studentId)."""
    apps = list(db.applications.find({"student_id": student_id,
                                      "status": {"$in": ["Selected", "In Progress", "Completed"]}}))
    if not apps:
        return {"studentId": student_id, "progressStatus": "Not Started"}
    latest = latest_progress(db, apps[0]["application_id"])
    return {"studentId": student_id,
            "progressStatus": latest["status"] if latest else "Not Started",
            "percent": latest["percent"] if latest else 0}


# ---------- faculty feedback ----------
def add_feedback(db, application_id, faculty_id, comment, score):
    app = db.applications.find_one({"application_id": application_id, "faculty_id": faculty_id})
    if not app:
        raise ValueError("You are not assigned to this application.")
    comment = clean(comment, 600)
    if not comment:
        raise ValueError("Feedback cannot be empty.")
    score = parse_int(score, "Score", 0, 10)
    db.feedback.insert_one({"feedback_id": next_id(db, "feedback"), "application_id": application_id,
                            "faculty_id": faculty_id, "comment": comment, "score": score,
                            "created_at": now()})
    notify(db, app["student_id"], f"New faculty feedback received (score {score}/10).",
           "feedback", "/student/progress")


def grade_for(marks):
    """Marks out of 100 -> letter grade."""
    for cutoff, letter in ((90, "A+"), (80, "A"), (70, "B+"), (60, "B"), (50, "C"), (40, "D")):
        if marks >= cutoff:
            return letter
    return "F"


def award_grade(db, application_id, faculty_id, marks, remarks):
    """Faculty guide awards the final grade once the internship is completed."""
    app = db.applications.find_one({"application_id": application_id, "faculty_id": faculty_id})
    if not app:
        raise ValueError("You are not assigned to this application.")
    if app["status"] != "Completed":
        raise ValueError("The final grade can be awarded only after the internship is completed.")
    marks = parse_int(marks, "Marks", 0, 100)
    grade = grade_for(marks)
    db.applications.update_one({"application_id": application_id}, {"$set": {
        "final_marks": marks, "final_grade": grade, "grade_remarks": clean(remarks, 300),
        "graded_at": now(), "updated_at": now()}})
    notify(db, app["student_id"], f"Your final internship grade is {grade} ({marks}/100).",
           "grade", "/student/progress")
    notify_role(db, "hod", f"Final grade {grade} awarded for application #{application_id}.",
                "grade", "/hod/reports")
    return grade


# ---------- assignments ----------
def add_assignment(db, application_id, student_id, title, note, stored_name, original_name):
    app = db.applications.find_one({"application_id": application_id, "student_id": student_id})
    if not app:
        raise ValueError("Application not found.")
    if app["status"] not in ("Selected", "In Progress", "Completed"):
        raise ValueError("Assignments can be submitted only for a selected internship.")
    title = clean(title, 120)
    if not title:
        raise ValueError("Give the assignment a title.")
    assignment_id = next_id(db, "assignments")
    db.assignments.insert_one({"assignment_id": assignment_id, "application_id": application_id,
                               "student_id": student_id, "title": title, "note": clean(note, 300),
                               "stored_name": stored_name, "original_name": original_name,
                               "created_at": now()})
    if app.get("faculty_id"):
        notify(db, app["faculty_id"], f"New assignment submitted: {title}.", "assignment",
               f"/faculty/reviews/{application_id}")
    return assignment_id


def list_assignments(db, application_id):
    return list(db.assignments.find({"application_id": application_id}, {"_id": 0}).sort("created_at", -1))


# ---------- exceptional cases (resolved by the HOD) ----------
def raise_case(db, user, subject, description, application_id=None):
    subject = clean(subject, 120)
    description = clean(description, 800)
    if not subject or not description:
        raise ValueError("Add a subject and a description.")
    case_id = next_id(db, "cases")
    db.cases.insert_one({"case_id": case_id, "raised_by": user["user_id"], "raised_by_name": user["name"],
                         "raised_role": user["role"], "application_id": application_id,
                         "subject": subject, "description": description, "status": "Open",
                         "resolution": "", "created_at": now()})
    notify_role(db, "hod", f"Exceptional case raised by {user['name']}: {subject}", "case", "/cases")
    return case_id


def resolve_case(db, case_id, hod, resolution):
    case = db.cases.find_one({"case_id": case_id})
    if not case:
        raise ValueError("Case not found.")
    if case["status"] == "Resolved":
        raise ValueError("This case is already resolved.")
    resolution = clean(resolution, 600)
    if not resolution:
        raise ValueError("Write the resolution.")
    db.cases.update_one({"case_id": case_id}, {"$set": {
        "status": "Resolved", "resolution": resolution, "resolved_by": hod["name"], "resolved_at": now()}})
    notify(db, case["raised_by"], f"Your case \"{case['subject']}\" was resolved by the HOD.", "case", "/cases")


def feedback_history(db, application_id):
    return list(db.feedback.find({"application_id": application_id}, {"_id": 0}).sort("created_at", -1))
