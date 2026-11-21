"""Small input-validation helpers shared by all engines."""
import re
from datetime import datetime, timezone


def now():
    return datetime.now(timezone.utc).replace(tzinfo=None)


def clean(text, max_len=200):
    return (text or "").strip()[:max_len]


def parse_int(value, field, minimum=None, maximum=None):
    try:
        number = int(str(value).strip())
    except (TypeError, ValueError):
        raise ValueError(f"{field} must be a whole number.")
    if minimum is not None and number < minimum:
        raise ValueError(f"{field} must be at least {minimum}.")
    if maximum is not None and number > maximum:
        raise ValueError(f"{field} must be at most {maximum}.")
    return number


def parse_float(value, field, minimum=None, maximum=None):
    try:
        number = float(str(value).strip())
    except (TypeError, ValueError):
        raise ValueError(f"{field} must be a number.")
    if minimum is not None and number < minimum:
        raise ValueError(f"{field} must be at least {minimum}.")
    if maximum is not None and number > maximum:
        raise ValueError(f"{field} must be at most {maximum}.")
    return number


USERNAME_RE = re.compile(r"^[A-Za-z0-9_.]{3,30}$")


def valid_username(username):
    return bool(USERNAME_RE.match(username or ""))


ALLOWED_UPLOADS = {"pdf", "doc", "docx", "txt", "zip", "png", "jpg", "jpeg", "ppt", "pptx"}


def save_upload(file_storage, subdir, prefix, allowed=ALLOWED_UPLOADS):
    """Validate and store an uploaded file. Returns (stored_name, original_name)."""
    import os
    import secrets
    from flask import current_app
    from werkzeug.utils import secure_filename
    if not file_storage or not file_storage.filename:
        raise ValueError("Choose a file to upload.")
    original = secure_filename(file_storage.filename)
    ext = original.rsplit(".", 1)[-1].lower() if "." in original else ""
    if ext not in allowed:
        raise ValueError("Allowed file types: " + ", ".join(sorted(allowed)) + ".")
    folder = os.path.join(current_app.config["UPLOAD_DIR"], subdir)
    os.makedirs(folder, exist_ok=True)
    stored = f"{prefix}_{secrets.token_hex(4)}_{original}"
    file_storage.save(os.path.join(folder, stored))
    return stored, original
