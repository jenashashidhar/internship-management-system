# Role-Based Internship Management System

## Run (Node.js 22.13 or newer – no C++ build tools needed)
    npm install
    npm start          # http://localhost:3000
    npm test           # 185 automated tests on a temporary database
    npm run db         # show what is stored in the database (npm run db -- users)

Environment variables (all optional): `PORT` (3000), `JWT_SECRET` (set this before real use), `DB_FILE` (internship.db), `UPLOAD_DIR` (uploads).
The only new package in this version is `pdfjs-dist` (reads PDF resumes). DOCX is read with Node's built-in zlib.

## Upgrading an existing installation
1. Stop the server and **copy `internship.db` somewhere safe**.
2. Replace the project files (keep `internship.db` and `uploads/`), run `npm install`, then `npm start`.
3. The database upgrades itself on start-up: new tables (departments, roles, student_skills, status_history), new columns,
   the old fixed role list is removed so custom roles are possible, department names are tidied (e.g. "Computer Science" -> CSE)
   and existing skills are copied into the new skills table. No data is deleted.
4. Existing HOD accounts keep their department. Create one HOD for each of EC, Mechanical, Robotics and EE from Admin > Users.
   A student whose department is blank or unknown is not visible to any HOD until the admin sets it (Admin > Users > Edit).

## First start and accounts
A fresh database contains **no sample data**: only one administrator account is created. Set `ADMIN_EMAIL` and `ADMIN_PASSWORD` before the first `npm start` (defaults: `admin@kletech.ac.in` / `ChangeMe@123` – change it straight away). `PASSOUT_YEAR` (default 2028) sets the batch year printed on the offer letter and certificate.

### Demo accounts – only with `SEED_DEMO=1` (used by `npm test`) – password `pass123`
admin@ · coord@ · placement@ · faculty@ · faculty2@ · s1@ s2@ s3@ (CSE) · hod@ (CSE) · hod.ec@ · hod.mech@ · hod.robotics@ · hod.ee@ · s4@ (EC) s5@ (Mech) s6@ (Robotics) s7@ (EE) — all `@college.edu`

## What changed in this version
1. **Skills** – resume upload (PDF/DOCX) automatically extracts skills; students can also add, edit and remove skills manually. Both sources are merged, de-duplicated and stored in `student_skills`; unreadable or fake files are rejected with a clear message.
2. **Admin status changes** – activating or deactivating a user needs a reason. Reason, previous/new status, admin and time are stored in `status_history`, shown in the user list and a History dialog, and written to the audit log. A deactivated user is signed out at once and sees the reason when trying to log in.
3. **Coordinator** – a reason is mandatory only for Rejected (max 300 characters) and is shown to the student; Shortlisted / Selected need none.
4. **HOD department control** – every HOD sees and decides only their own department. Enforced in the API (approvals, applications, students, dashboard, notifications) from the logged-in account's department; URL/body parameters are ignored and cross-department decisions return 403.
5. **Admin role management** – separate lists for Students, Coordinators, Placement Officers, Faculty Guides, HODs and Admins; create/edit users; create, edit and delete custom roles with read-only permissions (view students / applications / opportunities). Built-in roles are fixed and only an admin can create or assign roles.
6. **UI** – new SaaS-style layout, sidebar + top bar, status badges, toasts, loading and empty states, inline form validation, responsive on phone/tablet/desktop.

## Known limits
- Skill extraction recognises ~300 common technical skills/aliases (software, data, cloud, embedded, mechanical, robotics tools). Anything else can be added manually. Scanned (image-only) PDFs contain no text, so nothing is extracted.
- Custom roles are read-only; they cannot approve, reject or edit anything.
- HTTPS and a hosted database (PostgreSQL) are still to be added for a real deployment; the app uses a local SQLite file.

## Real data and documents
Student self-registration is removed. Run `npm start` once, stop it, then `npm run import` (loads data/real-data.json). Imported students and guides cannot sign in until an admin sets a password.
Coordinator: edits records and placement, approves documents (Certificates page), downloads certificate and offer letter. Placement Officer: view only, all departments.
**Company details:** Coordinator > Companies (or Certificates > add details) stores each company's contact person, designation, address, phone and email. The offer letter is addressed to them ("To, … Dear <contact>,") with a subject line; it cannot be generated until the company address is saved.
To change the offer letter, replace templates/offer-letter.docx (keep the same field labels).

## Where to find things
| Folder / file | What is in it |
|---|---|
| `server.js` | Starts the app and connects the routes |
| `config.js` | Secret, file locations, departments, roles, permissions |
| `engines/e1-access/` | Login, logout, session and role checks, admin user and role management |
| `engines/e2-logic/matching.js` | Skill parsing and match percentage |
| `engines/e3-data/` | SQLite connection, tables, shared queries, seed data |
| `engines/e4-web/routes/` | One file per screen area: profile, application, coordinator, placement, documents, HOD, progress, dashboard, common |
| `services/` | Audit log and notifications, student skills, company details |
| `middleware/`, `utils/` | Upload limits, error helpers, department rules |
| `lib/` | Resume reading and Word document generation |

Route files still contain their own SQL, so E3 is not yet the only layer that touches the database.
