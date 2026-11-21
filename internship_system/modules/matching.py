"""E2 - DSA: Skill matching, eligibility, ranking and duplicate prevention.

Data structures / algorithms (from the Sprint 2 handbook):
  * Hash set  - set intersection to find matched skills
  * Merge sort - rank internships by match percentage (stable: ties keep order)
  * Hash map  - (student_id, internship_id) lookup for duplicate applications
  * Formula   - match % = matched / required * 100
These functions are pure Python (no database) so they are easy to unit test.
"""


def normalize_skills(skills):
    """Accept a list or comma separated string. Return unique, trimmed skills (order kept)."""
    if skills is None:
        return []
    if isinstance(skills, str):
        skills = skills.split(",")
    seen, result = set(), []
    for item in skills:
        name = " ".join(str(item).split())
        if name and name.lower() not in seen:
            seen.add(name.lower())
            result.append(name)
    return result


def matched_skills(student_skills, required_skills):
    """Hash-set intersection. Returns matched skills in the order the internship lists them."""
    student_set = {s.lower() for s in normalize_skills(student_skills)}
    return [s for s in normalize_skills(required_skills) if s.lower() in student_set]


def missing_skills(student_skills, required_skills):
    student_set = {s.lower() for s in normalize_skills(student_skills)}
    return [s for s in normalize_skills(required_skills) if s.lower() not in student_set]


def match_percentage(student_skills, required_skills):
    """2 matched of 3 required -> 66.67. No required skills -> 0.0 (edge case)."""
    required = normalize_skills(required_skills)
    if not required:
        return 0.0
    return round(len(matched_skills(student_skills, required)) / len(required) * 100, 2)


def merge_sort(items, key=lambda x: x, reverse=False):
    """Stable merge sort, O(n log n). Equal keys keep their original order."""
    if len(items) <= 1:
        return list(items)
    mid = len(items) // 2
    left = merge_sort(items[:mid], key, reverse)
    right = merge_sort(items[mid:], key, reverse)
    merged, i, j = [], 0, 0
    while i < len(left) and j < len(right):
        take_left = key(left[i]) >= key(right[j]) if reverse else key(left[i]) <= key(right[j])
        if take_left:
            merged.append(left[i]); i += 1
        else:
            merged.append(right[j]); j += 1
    merged.extend(left[i:])
    merged.extend(right[j:])
    return merged


def check_eligibility(student, internship, min_match_percent=40.0):
    """Return (eligible, reason). Rules: CGPA >= minimum and match % >= threshold."""
    percent = match_percentage(student.get("skills", []), internship.get("required_skills", []))
    if not normalize_skills(internship.get("required_skills", [])):
        return False, "This internship lists no required skills, so a match cannot be calculated."
    min_cgpa = float(internship.get("min_cgpa", 0) or 0)
    cgpa = float(student.get("cgpa", 0) or 0)
    if cgpa < min_cgpa:
        return False, f"Minimum CGPA is {min_cgpa:.1f}; your CGPA is {cgpa:.1f}."
    if percent < min_match_percent:
        return False, f"Skill match is {percent:.0f}%; at least {min_match_percent:.0f}% is needed."
    return True, "Eligible"


def evaluate(student, internship, min_match_percent=40.0):
    """One internship scored for one student."""
    required = internship.get("required_skills", [])
    eligible, reason = check_eligibility(student, internship, min_match_percent)
    return {
        **internship,
        "match_percent": match_percentage(student.get("skills", []), required),
        "matched": matched_skills(student.get("skills", []), required),
        "missing": missing_skills(student.get("skills", []), required),
        "eligible": eligible,
        "eligibility_reason": reason,
    }


def rank_internships(student, internships, min_match_percent=40.0):
    """Score every internship and sort best match first (merge sort)."""
    scored = [evaluate(student, i, min_match_percent) for i in internships]
    return merge_sort(scored, key=lambda x: x["match_percent"], reverse=True)


class DuplicateChecker:
    """Hash map keyed by (student_id, internship_id) -> O(1) duplicate detection."""

    def __init__(self, existing_pairs=()):
        self._seen = {tuple(p): True for p in existing_pairs}

    def is_duplicate(self, student_id, internship_id):
        return (student_id, internship_id) in self._seen

    def register(self, student_id, internship_id):
        """Return True if newly added, False if it was a duplicate."""
        key = (student_id, internship_id)
        if key in self._seen:
            return False
        self._seen[key] = True
        return True
