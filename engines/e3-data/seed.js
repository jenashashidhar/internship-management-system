// E3 (data): first administrator, demo data and data tidy-up
const bcrypt = require('bcryptjs');
const { db, count } = require('./connection');
const { normDept } = require('../../utils/department');
const { parseSkills } = require('../e2-logic/matching');
const { addSkills } = require('../../services/skills');

// ---------- sample data ----------
if (!count('SELECT COUNT(*) n FROM users') && process.env.SEED_DEMO !== '1') {
  // real installation: one admin account, no sample records
  const em = (process.env.ADMIN_EMAIL || 'admin@kletech.ac.in').toLowerCase(),
    pw = process.env.ADMIN_PASSWORD || 'ChangeMe@123';
  db.prepare('INSERT INTO users(name,email,hash,role,dept) VALUES(?,?,?,?,?)').run(
    'Administrator',
    em,
    bcrypt.hashSync(pw, 10),
    'admin',
    null,
  );
  console.log(
    'First start: administrator account created ->',
    em,
    process.env.ADMIN_PASSWORD
      ? '(password from ADMIN_PASSWORD)'
      : '/ ChangeMe@123  (change it after signing in)',
  );
}
if (!count('SELECT COUNT(*) n FROM users')) {
  const h = bcrypt.hashSync('pass123', 10); // sample data: only with SEED_DEMO=1 (used by npm test)
  const U = (name, email, role, dept, usn, sk, cg) => {
    const id = db
      .prepare('INSERT INTO users(name,email,hash,role,dept) VALUES(?,?,?,?,?)')
      .run(name, email, h, role, dept).lastInsertRowid;
    if (usn)
      db.prepare('INSERT INTO students(user_id,usn,skills,cgpa) VALUES(?,?,?,?)').run(
        id,
        usn,
        sk,
        cg,
      );
    return id;
  };
  U('System Admin', 'admin@college.edu', 'admin', null);
  U('Internship Coordinator', 'coord@college.edu', 'coordinator', 'CSE');
  U('Placement Officer', 'placement@college.edu', 'placement', null);
  U('HOD CSE', 'hod@college.edu', 'hod', 'CSE');
  U('Prof. Rao', 'faculty@college.edu', 'faculty', 'CSE');
  U('Prof. Kulkarni', 'faculty2@college.edu', 'faculty', 'CSE');
  U('Asha (not placed)', 's1@college.edu', 'student', 'CSE', '01FE24BCS101', 'Python,SQL,Git', 8.2);
  const s2 = U(
      'Ravi (placed, no internship)',
      's2@college.edu',
      'student',
      'CSE',
      '01FE24BCS102',
      'Java,SQL',
      7.6,
    ),
    s3 = U(
      'Meena (placed + internship)',
      's3@college.edu',
      'student',
      'CSE',
      '01FE24BCS103',
      'React,JavaScript',
      8.8,
    );
  U('HOD EC', 'hod.ec@college.edu', 'hod', 'EC');
  U('HOD Mechanical', 'hod.mech@college.edu', 'hod', 'Mechanical');
  U('HOD Robotics', 'hod.robotics@college.edu', 'hod', 'Robotics');
  U('HOD EE', 'hod.ee@college.edu', 'hod', 'EE');
  U(
    'Kiran (EC)',
    's4@college.edu',
    'student',
    'EC',
    '01FE24BEC201',
    'MATLAB,Embedded C,Arduino',
    8.0,
  );
  U(
    'Divya (Mechanical)',
    's5@college.edu',
    'student',
    'Mechanical',
    '01FE24BME301',
    'SolidWorks,AutoCAD',
    7.9,
  );
  U('Rohan (Robotics)', 's6@college.edu', 'student', 'Robotics', '01FE24BRO401', 'ROS,Python', 8.4);
  U('Sneha (EE)', 's7@college.edu', 'student', 'EE', '01FE24BEE501', 'MATLAB,PLC', 8.1);
  db.prepare("UPDATE students SET placed=1,company='TCS',gives_internship=0 WHERE user_id=?").run(
    s2,
  );
  db.prepare(
    "UPDATE students SET placed=1,company='Infosys',gives_internship=1,stage='Confirmed' WHERE user_id=?",
  ).run(s3);
  const dd = (k) => new Date(Date.now() + k * 864e5).toISOString().slice(0, 10),
    O = db.prepare(
      'INSERT INTO opps(company,role,description,skills,min_cgpa,duration,stipend,location,mode,positions,deadline) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
    );
  O.run(
    'Bosch',
    'Backend Intern',
    'Build REST services',
    'Python,SQL,Git,Docker',
    7.5,
    '6 months',
    '25000',
    'Bengaluru',
    'Hybrid',
    3,
    dd(60),
  );
  O.run(
    'Infosys',
    'Web Developer Intern',
    'Frontend work',
    'React,JavaScript,Git',
    7,
    '6 months',
    '20000',
    'Hubballi',
    'Onsite',
    5,
    dd(45),
  );
  O.run(
    'Siemens',
    'Data Intern',
    'Data pipelines',
    'Python,SQL,Pandas',
    8,
    '4 months',
    '30000',
    'Pune',
    'Remote',
    2,
    dd(90),
  );
}
// existing databases: tidy department names, and copy the old comma-separated skills into the new skills table
for (const u of db.prepare('SELECT id,dept FROM users WHERE dept IS NOT NULL').all()) {
  const d = normDept(u.dept);
  if (d && d !== u.dept) db.prepare('UPDATE users SET dept=? WHERE id=?').run(d, u.id);
}
for (const x of db
  .prepare("SELECT user_id,skills FROM students WHERE skills IS NOT NULL AND skills<>''")
  .all())
  if (!count('SELECT COUNT(*) n FROM student_skills WHERE student_id=?', x.user_id))
    addSkills(x.user_id, parseSkills(x.skills).list, 'manual');
