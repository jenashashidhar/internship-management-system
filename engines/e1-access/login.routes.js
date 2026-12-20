// E1: login and logout
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { SECRET } = require('../../config');
const { db } = require('../e3-data/connection');
const { roleRow, rolePerms } = require('../e3-data/queries');
const { fail, wrap } = require('../../utils/http');
const { log } = require('../../services/audit');
const { auth } = require('./auth');

module.exports = (app) => {
  // ---------- E1: auth & users ----------
  app.post(
    '/api/login',
    wrap((req) => {
      const em = (req.body.email || '').trim().toLowerCase(),
        u = db.prepare('SELECT * FROM users WHERE email=?').get(em);
      if (!u || !bcrypt.compareSync(req.body.password || '', u.hash)) {
        log({ name: em || 'unknown', role: '-' }, 'Login failed', em, '', 'denied');
        fail('Invalid email or password', 401);
      }
      if (!u.active) {
        log(u, 'Login blocked', u.email, '', 'inactive');
        fail(
          'Your account is inactive.' +
            (u.status_reason ? ' Reason: ' + u.status_reason + '.' : '') +
            ' Please contact the administrator.',
          403,
        );
      }
      const rr = roleRow(u.role);
      if (!rr) fail('Your role is no longer available. Please contact the administrator.', 403);
      const sid = db
        .prepare("INSERT INTO sessions(user_id,expires_at) VALUES(?,datetime('now','+2 hours'))")
        .run(u.id).lastInsertRowid;
      log(u, 'Login', u.email, '', 'Session created');
      return {
        token: jwt.sign({ id: u.id, sid }, SECRET, { expiresIn: '2h' }),
        user: {
          id: u.id,
          name: u.name,
          role: u.role,
          dept: u.dept,
          label: rr.label,
          perms: rolePerms(u.role),
        },
      };
    }),
  ); // role comes from the account, never from the login form
  app.post(
    '/api/logout',
    auth(),
    wrap((req) => {
      db.prepare("UPDATE sessions SET status='ended' WHERE id=?").run(req.sid);
      log(req.u, 'Logout', req.u.email, 'active', 'ended');
    }),
  );
  app.get(
    '/api/departments',
    wrap(() =>
      db
        .prepare('SELECT name FROM departments ORDER BY id')
        .all()
        .map((d) => d.name),
    ),
  );
};
