// Audit log and in-app notifications
const { db } = require('../engines/e3-data/connection');

const log = (u, action, target, prev, nw, reason) =>
  db
    .prepare('INSERT INTO audit(user,action,target,prev,new,reason) VALUES(?,?,?,?,?,?)')
    .run(
      u.name + ' (' + u.role + ')',
      action,
      target,
      String(prev ?? ''),
      String(nw ?? ''),
      reason || null,
    );
const note = (id, msg) => db.prepare('INSERT INTO notes(user_id,msg) VALUES(?,?)').run(id, msg);
const noteRole = (role, msg) =>
  db
    .prepare('SELECT id FROM users WHERE role=? AND active=1')
    .all(role)
    .forEach((r) => note(r.id, msg));
const noteHod = (dept, msg) =>
  db
    .prepare("SELECT id FROM users WHERE role='hod' AND active=1 AND dept=?")
    .all(dept)
    .forEach((r) => note(r.id, msg));

const noteCoordinator = (studentId, msg) =>
  db
    .prepare(
      "SELECT c.id FROM users c JOIN users s ON s.dept=c.dept WHERE c.role='coordinator' AND c.active=1 AND s.id=?",
    )
    .all(studentId)
    .forEach((r) => note(r.id, msg));

module.exports = { noteCoordinator, log, note, noteRole, noteHod };
