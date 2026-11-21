"""Create demo accounts and sample data:  python seed.py"""
from app import create_app
from db import get_db
from modules import database as dbm
from modules.auth import create_user

app = create_app()
with app.app_context():
    db = get_db()
    if db.users.count_documents({}):
        print("Database already has data - nothing seeded.")
        raise SystemExit
    create_user(db, "admin", "Admin@123", "System Admin", "admin")
    create_user(db, "hod", "Hod@123", "Dr. Suresh Kulkarni", "hod", department="CSE")
    create_user(db, "coordinator", "Coord@123", "Dr. Anita Rao", "coordinator", department="CSE")
    create_user(db, "placement", "Place@123", "Mr. Ravi Naik", "placement", department="Training & Placement")
    create_user(db, "faculty1", "Faculty@123", "Prof. Vijay", "faculty", department="CSE")
    student = dict(branch="CSE", placement_status="unrecorded", placement_company="", resume_text="", resume_file="")
    create_user(db, "student1", "Student@123", "Jena U S", "student", usn="01FE24BCS195",
                cgpa=8.2, skills=["Java", "Python", "SQL"], **student)
    create_user(db, "student2", "Student@123", "Swapna C", "student", usn="01FE24BCS143",
                cgpa=7.4, skills=["HTML", "CSS", "JavaScript"], **student)

    def approved(name, industry, city, site):
        cid = dbm.create_company(db, name, industry, city, site)
        db.companies.update_one({"company_id": cid}, {"$set": {
            "decision": "Approved", "final": "Approved", "verified": True,
            "verified_note": "Verified by placement office"}})
        return cid

    infosys = approved("Infosys", "IT Services", "Bengaluru", "https://www.infosys.com")
    bosch = approved("Bosch", "Engineering", "Hubballi", "https://www.bosch.in")
    zoho = approved("Zoho", "Software Products", "Chennai", "https://www.zoho.com")
    dbm.create_internship(db, infosys, "Backend Developer Intern", "Build REST services.", "Java, SQL, HTML", 7.0, 8, 15000, 3)
    dbm.create_internship(db, bosch, "Data Analyst Intern", "Dashboards and reports.", "Python, SQL, Excel", 7.5, 12, 12000, 2)
    dbm.create_internship(db, zoho, "Frontend Developer Intern", "Build web interfaces.", "HTML, CSS, JavaScript, React", 7.0, 8, 18000, 2)
    dbm.create_internship(db, infosys, "Python Automation Intern", "Scripting and testing.", "Python, Git", 6.5, 6, 10000, 4)

    # One company waiting for the coordinator, so the approval flow can be demonstrated
    pending = dbm.create_company(db, "Nimbus Labs", "Cloud", "Pune", "https://nimbus.example", verified=False)
    dbm.create_internship(db, pending, "Cloud Support Intern", "Monitor cloud workloads.", "Python, Linux, SQL", 6.5, 8, 9000, 2)
    print("Seeded. Logins (username / password):\n"
          "  admin / Admin@123      hod / Hod@123           coordinator / Coord@123\n"
          "  placement / Place@123  faculty1 / Faculty@123  student1 / Student@123")
