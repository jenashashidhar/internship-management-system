"""Central configuration. Override any value with an environment variable."""
import os


class Config:
    SECRET_KEY = os.environ.get("SECRET_KEY", "change-this-secret-in-production")
    MONGO_URI = os.environ.get("MONGO_URI", "mongodb://localhost:27017")
    DB_NAME = os.environ.get("DB_NAME", "internship_ms")

    # E1 - OS: session and login policy
    SESSION_TIMEOUT_MIN = 30          # idle minutes before auto-logout
    MAX_FAILED_LOGINS = 5             # lock account after this many bad passwords
    LOCK_MINUTES = 5

    # E2 - DSA: eligibility rule
    MIN_MATCH_PERCENT = 40.0          # student must match at least this much

    # File uploads (resumes and assignments)
    UPLOAD_DIR = os.environ.get("UPLOAD_DIR", os.path.join(os.path.dirname(os.path.abspath(__file__)), "uploads"))
    MAX_CONTENT_LENGTH = 5 * 1024 * 1024          # 5 MB per upload
    REGISTRATION_OPEN = True                      # default; Admin can change it in Settings

    # E3 - DBMS: MongoDB multi-document transactions need a replica set.
    # Leave False for a standalone MongoDB (compensating rollback is used).
    USE_TRANSACTIONS = os.environ.get("USE_TRANSACTIONS", "false").lower() == "true"

    # Set SESSION_COOKIE_SECURE=True when the site is served over HTTPS (E4 - CN)
    SESSION_COOKIE_HTTPONLY = True
    SESSION_COOKIE_SAMESITE = "Lax"
    SESSION_COOKIE_SECURE = os.environ.get("HTTPS", "false").lower() == "true"
