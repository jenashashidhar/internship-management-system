// E1: user and role management (admin)
const bcrypt = require('bcryptjs');
const { PERMS } = require('../../config');
const { db, count } = require('../e3-data/connection');
const { roleRow, findStudent } = require('../e3-data/queries');
const { fail, wrap } = require('../../utils/http');
const { normDept, needsDept } = require('../../utils/department');
const { log } = require('../../services/audit');
const { auth } = require('./auth');

module.exports = (app) => {
  // ---------- admin: users, roles, status history -----------
  const USERQ =
    'SELECT u.id,u.name,u.email,u.role,u.dept,u.active,u.status_reason,u.status_changed_at,(SELECT a.name FROM users a WHERE a.id=u.status_changed_by) status_changed_by,s.usn FROM users u LEFT JOIN students s ON s.user_id=u.id ';
  const EMAILRE = /^\S+@\S+\.\S+$/;
  app.get(
    '/api/users',
    auth('admin'),
    wrap(() => db.prepare(USERQ + 'ORDER BY u.id').all()),
  );
  app.get(
    '/api/users/:id',
    auth('admin'),
    wrap((req) => {
      const u = db.prepare(USERQ + 'WHERE u.id=?').get(req.params.id);
      if (!u) fail('No user', 404);
      return {
        ...u,
        history: db
          .prepare(
            'SELECT h.*,(SELECT a.name FROM users a WHERE a.id=h.admin_id) admin FROM status_history h WHERE h.user_id=? ORDER BY h.id DESC',
          )
          .all(u.id),
      };
    }),
  );
  app.post(
    '/api/users',
    auth('admin'),
    wrap((req) => {
      const b = req.body,
        name = (b.name || '').trim(),
        email = (b.email || '').trim().toLowerCase(),
        role = b.role,
        usn = (b.usn || '').trim().toUpperCase(),
        dept = b.dept && !['placement', 'admin'].includes(role) ? normDept(b.dept) : null;
      if (!name || !EMAILRE.test(email)) fail('Name and a valid email are required');
      if ((b.password || '').length < 6) fail('Password must be at least 6 characters');
      if (!roleRow(role)) fail('Unknown role');
      if (b.dept && !dept && !['placement', 'admin'].includes(role)) fail('Unknown department');
      if (needsDept(role) && !dept) fail('Department is required for this role');
      if (role === 'student' && !usn) fail('USN is required for students');
      if (role === 'student' && db.prepare('SELECT 1 FROM students WHERE usn=?').get(usn))
        fail('This USN is already registered');
      if (db.prepare('SELECT 1 FROM users WHERE email=?').get(email))
        fail('This email is already registered');
      const id = db
        .prepare('INSERT INTO users(name,email,hash,role,dept) VALUES(?,?,?,?,?)')
        .run(name, email, bcrypt.hashSync(b.password, 10), role, dept).lastInsertRowid;
      if (role === 'student')
        db.prepare('INSERT INTO students(user_id,usn) VALUES(?,?)').run(id, usn);
      log(req.u, 'User created', email, '', role);
    }),
  );
  app.patch(
    '/api/users/:id',
    auth('admin'),
    wrap((req) => {
      const o = db.prepare('SELECT * FROM users WHERE id=?').get(req.params.id);
      if (!o) fail('No user', 404);
      const b = req.body;
      if (b.active !== undefined && b.active !== null) {
        const nv = b.active ? 1 : 0,
          reason = (b.reason || '').trim(); // status change needs a reason
        if (nv === o.active) fail('This user is already ' + (nv ? 'active' : 'inactive'));
        if (!reason) fail('A reason is required to change the account status');
        if (reason.length > 300) fail('Reason is too long (max 300 characters)');
        if (!nv && o.id === req.u.id) fail('You cannot deactivate your own account');
        if (
          !nv &&
          o.role === 'admin' &&
          count("SELECT COUNT(*) n FROM users WHERE role='admin' AND active=1") <= 1
        )
          fail('The last active administrator cannot be deactivated');
        db.prepare(
          'UPDATE users SET active=?,status_reason=?,status_changed_at=CURRENT_TIMESTAMP,status_changed_by=? WHERE id=?',
        ).run(nv, reason, req.u.id, o.id);
        db.prepare(
          'INSERT INTO status_history(user_id,prev_status,new_status,reason,admin_id) VALUES(?,?,?,?,?)',
        ).run(o.id, o.active ? 'Active' : 'Inactive', nv ? 'Active' : 'Inactive', reason, req.u.id);
        if (!nv)
          db.prepare("UPDATE sessions SET status='ended' WHERE user_id=? AND status='active'").run(
            o.id,
          );
        log(
          req.u,
          'Account status',
          o.email,
          o.active ? 'Active' : 'Inactive',
          nv ? 'Active' : 'Inactive',
          reason,
        );
      }
      const edit = ['name', 'email', 'role', 'dept', 'usn', 'password'].some(
        (k) => b[k] !== undefined,
      );
      if (!edit) return;
      let name = o.name,
        email = o.email,
        role = o.role,
        dept = o.dept;
      if (b.name !== undefined) {
        name = String(b.name).trim();
        if (!name) fail('Name cannot be empty');
      }
      if (b.email !== undefined) {
        email = String(b.email).trim().toLowerCase();
        if (!EMAILRE.test(email)) fail('Enter a valid email');
        if (email !== o.email && db.prepare('SELECT 1 FROM users WHERE email=?').get(email))
          fail('This email is already registered');
      }
      if (b.role !== undefined && b.role !== o.role) {
        if (!roleRow(b.role)) fail('Unknown role');
        if (o.id === req.u.id) fail('You cannot change your own role');
        role = b.role;
      }
      if (b.dept !== undefined) {
        dept = b.dept ? normDept(b.dept) : null;
        if (b.dept && !dept) fail('Unknown department');
      }
      if (needsDept(role) && !dept) fail('Department is required for this role');
      if (b.password && String(b.password).length < 6)
        fail('Password must be at least 6 characters');
      if (role === 'student') {
        const cur = findStudent(o.id),
          usn = b.usn !== undefined ? String(b.usn).trim().toUpperCase() : cur?.usn;
        if (!usn) fail('USN is required for students');
        if (db.prepare('SELECT 1 FROM students WHERE usn=? AND user_id<>?').get(usn, o.id))
          fail('This USN is already registered');
        if (cur) db.prepare('UPDATE students SET usn=? WHERE user_id=?').run(usn, o.id);
        else db.prepare('INSERT INTO students(user_id,usn) VALUES(?,?)').run(o.id, usn);
      }
      if (['placement', 'admin'].includes(role)) dept = null;
      db.prepare('UPDATE users SET name=?,email=?,role=?,dept=? WHERE id=?').run(
        name,
        email,
        role,
        dept,
        o.id,
      );
      if (b.password)
        db.prepare('UPDATE users SET hash=? WHERE id=?').run(
          bcrypt.hashSync(String(b.password), 10),
          o.id,
        );
      if (role !== o.role) {
        log(req.u, 'Role changed', o.email, o.role, role);
        db.prepare("UPDATE sessions SET status='ended' WHERE user_id=? AND status='active'").run(
          o.id,
        );
      }
      if (dept !== o.dept) log(req.u, 'Department changed', o.email, o.dept, dept);
      if (name !== o.name || email !== o.email || b.password)
        log(req.u, 'User details edited', o.email, '', '');
    }),
  );
  app.get(
    '/api/roles',
    auth('admin'),
    wrap(() => ({
      roles: db
        .prepare(
          'SELECT r.*,(SELECT COUNT(*) FROM users u WHERE u.role=r.name) users FROM roles r ORDER BY r.is_system DESC,r.id',
        )
        .all(),
      permissions: PERMS,
    })),
  );
  const roleInput = (b) => {
    const label = String(b.label || '').trim(),
      perms = [...new Set([].concat(b.permissions || []))];
    if (label.length < 3 || label.length > 40) fail('Role name must be 3 to 40 characters');
    if (perms.some((p) => !PERMS[p])) fail('Unknown permission');
    return {
      label,
      description: String(b.description || '')
        .trim()
        .slice(0, 200),
      permissions: perms.join(','),
    };
  };
  app.post(
    '/api/roles',
    auth('admin'),
    wrap((req) => {
      const name = String(req.body.name || '')
        .trim()
        .toLowerCase();
      if (!/^[a-z][a-z0-9_]{2,29}$/.test(name))
        fail(
          'Role key must be 3-30 characters: lowercase letters, numbers and underscore, starting with a letter',
        );
      if (roleRow(name)) fail('A role with this key already exists');
      const r = roleInput(req.body);
      db.prepare(
        'INSERT INTO roles(name,label,description,permissions,is_system,created_by) VALUES(?,?,?,?,0,?)',
      ).run(name, r.label, r.description, r.permissions, req.u.id);
      log(req.u, 'Role created', name, '', r.permissions || 'no permissions');
    }),
  );
  app.patch(
    '/api/roles/:id',
    auth('admin'),
    wrap((req) => {
      const o = db.prepare('SELECT * FROM roles WHERE id=?').get(req.params.id);
      if (!o) fail('No role', 404);
      if (o.is_system) fail('Built-in roles cannot be modified');
      const r = roleInput(req.body);
      db.prepare('UPDATE roles SET label=?,description=?,permissions=? WHERE id=?').run(
        r.label,
        r.description,
        r.permissions,
        o.id,
      );
      log(req.u, 'Role updated', o.name, o.permissions, r.permissions);
    }),
  );
  app.delete(
    '/api/roles/:id',
    auth('admin'),
    wrap((req) => {
      const o = db.prepare('SELECT * FROM roles WHERE id=?').get(req.params.id);
      if (!o) fail('No role', 404);
      if (o.is_system) fail('Built-in roles cannot be deleted');
      if (count('SELECT COUNT(*) n FROM users WHERE role=?', o.name))
        fail('This role is assigned to users. Reassign them first.');
      db.prepare('DELETE FROM roles WHERE id=?').run(o.id);
      log(req.u, 'Role deleted', o.name, '', '');
    }),
  );
};
