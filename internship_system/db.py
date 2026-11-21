"""E3 - DBMS: MongoDB connection, indexes and ID generation (PyMongo)."""
from pymongo import MongoClient, ASCENDING
from pymongo.errors import PyMongoError

_client = None
_db = None

# Numeric IDs start here so the first student is 101, first internship 201 ...
ID_START = {
    "users": 100, "internships": 200, "applications": 300,
    "companies": 400, "progress": 500, "notifications": 600, "feedback": 700,
    "assignments": 800, "cases": 900, "liaison": 1000,
}


def init_app(app):
    global _client, _db
    _client = MongoClient(app.config["MONGO_URI"], serverSelectionTimeoutMS=4000)
    _db = _client[app.config["DB_NAME"]]
    ensure_indexes(_db)


def get_db():
    if _db is None:
        raise RuntimeError("Database not initialised. Call db.init_app(app) first.")
    return _db


def get_client():
    return _client


def ensure_indexes(db):
    """MongoDB indexes are B-tree based - this is the 'B+ Tree indexing' of the handbook."""
    db.users.create_index([("user_id", ASCENDING)], unique=True)
    db.users.create_index([("username", ASCENDING)], unique=True)
    db.companies.create_index([("company_id", ASCENDING)], unique=True)
    db.companies.create_index([("name", ASCENDING)], unique=True)
    db.internships.create_index([("internship_id", ASCENDING)], unique=True)
    db.internships.create_index([("company_id", ASCENDING)])
    db.applications.create_index([("application_id", ASCENDING)], unique=True)
    # Database-level duplicate prevention (also protects against simultaneous submissions)
    db.applications.create_index(
        [("student_id", ASCENDING), ("internship_id", ASCENDING)], unique=True)
    db.progress.create_index([("application_id", ASCENDING), ("created_at", ASCENDING)])
    db.notifications.create_index([("user_id", ASCENDING), ("state", ASCENDING)])
    db.assignments.create_index([("application_id", ASCENDING)])
    db.cases.create_index([("status", ASCENDING)])
    db.liaison.create_index([("company_id", ASCENDING)])


def next_id(db, name):
    """Atomic auto-increment counter."""
    doc = db.counters.find_one_and_update(
        {"_id": name}, {"$inc": {"seq": 1}}, upsert=True, return_document=True)
    return ID_START[name] + doc["seq"]


__all__ = ["init_app", "get_db", "get_client", "ensure_indexes", "next_id", "PyMongoError"]
