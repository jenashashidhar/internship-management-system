// E3 (data): shared lookups and SELECT statements
const { db } = require('./connection');

const roleRow = (r) => db.prepare('SELECT * FROM roles WHERE name=?').get(r),
  rolePerms = (r) => (roleRow(r)?.permissions || '').split(',').filter(Boolean);
const userName = (id) => db.prepare('SELECT name FROM users WHERE id=?').get(id)?.name;
const findStudent = (id) => db.prepare('SELECT * FROM students WHERE user_id=?').get(id);
const APPQ =
  'SELECT a.*,o.company,o.role,o.external,o.skills req,u.name student,u.dept dept,s.skills sskills,s.usn,s.cgpa FROM apps a JOIN opps o ON o.id=a.opp_id JOIN students s ON s.user_id=a.student_id JOIN users u ON u.id=a.student_id ';
const STUQ =
  'SELECT u.id,u.name,u.dept,u.active,s.usn,s.placed,s.company,s.gives_internship,s.stage,s.grade,s.batch,s.start_date,s.end_date,s.approved_on,u.email,(SELECT g.name FROM users g WHERE g.id=s.guide_id) guide FROM students s JOIN users u ON u.id=s.user_id';

module.exports = { roleRow, rolePerms, userName, findStudent, APPQ, STUQ };
