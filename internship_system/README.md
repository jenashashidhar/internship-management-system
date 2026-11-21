# Internship Management System (Team 13 · Role Based Access Management)

Flask + MongoDB web app built from the Sprint 2 Student Handbook.

## Technology stack
| Technology | Purpose |
|---|---|
| Python | Main language |
| Flask | Backend and JSON API |
| MongoDB + PyMongo | Project data |
| HTML / CSS / JavaScript | Pages, styling, interactions |

## Roles (from the problem statement)
| Role | What they do in the system |
|---|---|
| Student | Profile and resume upload; sees companies that meet the skill-match threshold; proposes extra companies; tracks applications with rejection reasons and skill gaps; submits progress and assignments; sees feedback and final grade |
| Internship Coordinator | Maintains companies and required skills; reviews student proposals and records Approved / Rejected (with reason) / Pending; selects students; allocates faculty |
| Placement Officer | Records each student's placement status (offer from same organization / placed without offer / unplaced); verifies company information; logs contact with companies; adds sourced companies; takes part in selection and faculty allocation |
| Faculty Guide | Sees assigned students, monitors progress and assignments, gives feedback, awards the final grade |
| HOD | Gives final approval on company decisions; reports dashboard; resolves exceptional cases; takes part in selection and faculty allocation |
| Admin | Creates, deactivates and resets user accounts; sets the match threshold and registration switch |

**Company approval chain:** proposed or sourced -> Coordinator decision -> HOD final approval. Students see a company only when both approve.

## Engines
| Engine | File | What it does |
|---|---|---|
| E1 - OS | `modules/auth.py` | Salted SHA-256 login, six roles, permission map, sessions, idle timeout, lockout, deactivated accounts |
| E2 - DSA | `modules/matching.py` | Hash-set skill match, match %, eligibility, merge-sort ranking, duplicate check (hash map) |
| E3 - DBMS | `modules/database.py`, `db.py` | Companies and approval chain, internships, applications, settings, liaison log, unique indexes, rollback |
| E4 - CN | `modules/monitoring.py` | Status workflow with rejection reasons, progress, assignments, feedback, grades, cases, FIFO notifications |

Routes: `modules/views.py` (student, faculty, shared), `modules/staff.py` (coordinator, placement, HOD, admin), JSON APIs in `modules/api.py`.

## Run it
```bash
python -m venv venv && venv\Scripts\activate      # macOS/Linux: source venv/bin/activate
pip install -r requirements.txt
# make sure MongoDB is running on localhost:27017
python seed.py        # demo users + sample data (run once)
python app.py         # open http://127.0.0.1:5000
```
| Username | Password | Role |
|---|---|---|
| admin | Admin@123 | Admin |
| hod | Hod@123 | HOD |
| coordinator | Coord@123 | Internship Coordinator |
| placement | Place@123 | Placement Officer |
| faculty1 | Faculty@123 | Faculty Guide |
| student1 / student2 | Student@123 | Student |

If you already ran an older `seed.py`, drop the database first (`mongosh` -> `use internship_ms` -> `db.dropDatabase()`), then seed again.

## Try the full flow
1. **placement** -> Student placement: classify students. Companies: verify *Nimbus Labs*.
2. **coordinator** -> Companies: Approve *Nimbus Labs*. **hod** -> Companies: give final approval.
3. **student1** -> Propose a company, or Find internships and apply.
4. **coordinator** (or placement / hod) -> Applications: Shortlist -> Select (reject needs a reason). Assign **faculty1**.
5. **student1** -> Progress & grades: post updates up to 100% and upload an assignment.
6. **faculty1** -> My students: give feedback, then award the final grade.
7. **hod** -> Reports and Exceptional cases. **admin** -> change the match threshold.

## Tests
`python -m pytest -v` runs the partial test cases (IDs TC-E1-01 … TC-E4-03) – use them in handbook sections 9 and 10.

## Notes for the handbook
* MongoDB indexes are B-tree based (the "B+ Tree indexing" row). `applications(student_id, internship_id)` is unique, which stops duplicate and simultaneous submissions.
* Real multi-document transactions need a MongoDB replica set: set `USE_TRANSACTIONS=true`. Otherwise the code uses a compensating rollback.
* HTTPS/TLS: run behind a TLS proxy and set `HTTPS=true` (secure cookies). Until then record it as *pending*.
* Environment variables: `SECRET_KEY`, `MONGO_URI`, `DB_NAME`.
