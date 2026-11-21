"""Partial tests for each engine (no database needed).  Run:  python -m pytest -v"""
import unittest

from modules.auth import hash_password, has_permission, verify_password
from modules.matching import (DuplicateChecker, check_eligibility, match_percentage,
                              matched_skills, merge_sort, normalize_skills, rank_internships)
from modules.database import is_active
from modules.monitoring import FifoQueue, can_transition, grade_for


class TestE1Auth(unittest.TestCase):
    def test_valid_password(self):                                   # TC-E1-01
        self.assertTrue(verify_password("Student@123", hash_password("Student@123")))

    def test_incorrect_password(self):                               # TC-E1-02
        self.assertFalse(verify_password("wrong", hash_password("Student@123")))

    def test_same_password_different_salt(self):                     # TC-E1-03
        self.assertNotEqual(hash_password("abc123"), hash_password("abc123"))

    def test_malformed_stored_hash(self):                            # TC-E1-04
        self.assertFalse(verify_password("x", "not-a-valid-hash"))

    def test_role_permissions(self):                                 # TC-E1-05
        self.assertTrue(has_permission("student", "apply"))
        self.assertFalse(has_permission("student", "manage_companies"))
        self.assertFalse(has_permission("unknown", "apply"))


class TestE2Matching(unittest.TestCase):
    student = ["Java", "Python", "SQL"]
    required = ["Java", "SQL", "HTML"]

    def test_common_skills(self):                                    # TC-E2-01
        self.assertEqual(matched_skills(self.student, self.required), ["Java", "SQL"])

    def test_no_matching_skills(self):                               # TC-E2-02
        self.assertEqual(matched_skills(["C"], self.required), [])
        self.assertEqual(match_percentage(["C"], self.required), 0.0)

    def test_percentage_formula(self):                               # TC-E2-03
        self.assertEqual(match_percentage(self.student, self.required), 66.67)

    def test_no_required_skills(self):                               # TC-E2-04
        self.assertEqual(match_percentage(self.student, []), 0.0)

    def test_case_insensitive(self):                                 # TC-E2-05
        self.assertEqual(match_percentage(["java", "sql"], ["JAVA", "Sql"]), 100.0)

    def test_normalize_removes_duplicates(self):                     # TC-E2-06
        self.assertEqual(normalize_skills("Java, java , SQL,,"), ["Java", "SQL"])

    def test_merge_sort_descending(self):                            # TC-E2-07
        self.assertEqual(merge_sort([60, 90, 75], reverse=True), [90, 75, 60])

    def test_merge_sort_equal_values_stable(self):                   # TC-E2-08
        data = [("a", 50), ("b", 50), ("c", 80)]
        self.assertEqual([x[0] for x in merge_sort(data, key=lambda x: x[1], reverse=True)],
                         ["c", "a", "b"])

    def test_merge_sort_empty(self):                                 # TC-E2-09
        self.assertEqual(merge_sort([]), [])

    def test_duplicate_application(self):                            # TC-E2-10
        checker = DuplicateChecker([(101, 201)])
        self.assertTrue(checker.is_duplicate(101, 201))
        self.assertFalse(checker.is_duplicate(102, 201))             # different student
        self.assertFalse(checker.register(101, 201))
        self.assertTrue(checker.register(101, 202))

    def test_eligibility_rules(self):                                # TC-E2-11
        student = {"skills": self.student, "cgpa": 8.0}
        ok, _ = check_eligibility(student, {"required_skills": self.required, "min_cgpa": 7})
        self.assertTrue(ok)
        ok, why = check_eligibility(student, {"required_skills": self.required, "min_cgpa": 9})
        self.assertFalse(ok); self.assertIn("CGPA", why)
        ok, _ = check_eligibility(student, {"required_skills": ["Go", "Rust", "C"], "min_cgpa": 0})
        self.assertFalse(ok)
        ok, _ = check_eligibility(student, {"required_skills": [], "min_cgpa": 0})
        self.assertFalse(ok)

    def test_ranking_order(self):                                    # TC-E2-12
        student = {"skills": ["Java", "SQL"], "cgpa": 8}
        items = [{"title": "low", "required_skills": ["Java", "HTML", "CSS"]},
                 {"title": "top", "required_skills": ["Java", "SQL"]},
                 {"title": "mid", "required_skills": ["Java", "Go"]}]
        self.assertEqual([r["title"] for r in rank_internships(student, items)], ["top", "mid", "low"])


class TestE4Monitoring(unittest.TestCase):
    def test_fifo_order(self):                                       # TC-E4-01
        q = FifoQueue()
        for item in "ABC":
            q.enqueue(item)
        self.assertEqual([q.dequeue(), q.dequeue(), q.dequeue()], ["A", "B", "C"])

    def test_empty_queue(self):                                      # TC-E4-02
        q = FifoQueue()
        self.assertTrue(q.is_empty()); self.assertIsNone(q.dequeue())

    def test_status_workflow(self):                                  # TC-E4-03
        self.assertTrue(can_transition("Applied", "Shortlisted"))
        self.assertFalse(can_transition("Applied", "Completed"))
        self.assertFalse(can_transition("Rejected", "Selected"))
        self.assertFalse(can_transition("Nonsense", "Selected"))


class TestRolesAndWorkflow(unittest.TestCase):
    def test_six_roles_have_permissions(self):                       # TC-E1-06
        from modules.auth import ROLES
        self.assertEqual(set(ROLES), {"student", "coordinator", "placement", "faculty", "hod", "admin"})
        self.assertTrue(has_permission("hod", "final_approval"))
        self.assertTrue(has_permission("placement", "record_placement"))
        self.assertTrue(has_permission("faculty", "award_grade"))
        self.assertFalse(has_permission("student", "award_grade"))
        self.assertFalse(has_permission("coordinator", "final_approval"))
        self.assertTrue(has_permission("admin", "system_config"))

    def test_company_active_only_when_both_approve(self):            # TC-E3-01
        self.assertTrue(is_active({"decision": "Approved", "final": "Approved"}))
        self.assertFalse(is_active({"decision": "Approved", "final": "Awaiting"}))
        self.assertFalse(is_active({"decision": "Pending", "final": "Awaiting"}))
        self.assertFalse(is_active({"decision": "Rejected", "final": "Rejected"}))
        self.assertFalse(is_active(None))

    def test_grade_letters(self):                                    # TC-E4-04
        self.assertEqual([grade_for(m) for m in (95, 85, 72, 65, 55, 45, 10)],
                         ["A+", "A", "B+", "B", "C", "D", "F"])
        self.assertEqual(grade_for(90), "A+"); self.assertEqual(grade_for(39), "F")


if __name__ == "__main__":
    unittest.main()
