// E1 (access): checks the token, the session and the role
const jwt = require('jsonwebtoken');
const { SECRET } = require('../../config');
const { db } = require('../e3-data/connection');
const { rolePerms } = require('../e3-data/queries');
const { log } = require('../../services/audit');

const auth =
  (...roles) =>
  (req, res, next) => {
    let u, t;
    try {
      t = jwt.verify((req.headers.authorization || '').slice(7) || req.query.t, SECRET);
      u = db.prepare('SELECT id,name,email,role,dept,active FROM users WHERE id=?').get(t.id);
      const se =
        t.sid &&
        db
          .prepare(
            "SELECT 1 FROM sessions WHERE id=? AND user_id=? AND status='active' AND expires_at>datetime('now')",
          )
          .get(t.sid, t.id); // FR5 session validation
      if (!u || !u.active || !se) throw 0;
    } catch {
      return res.status(401).json({ error: 'Please log in' });
    }
    if (
      roles.length &&
      !roles.includes(u.role) &&
      !roles.some((r) => r.startsWith('perm:') && rolePerms(u.role).includes(r.slice(5)))
    ) {
      log(u, 'Access denied', req.method + ' ' + req.path, '', '403');
      return res.status(403).json({ error: 'Forbidden for your role' });
    } // FR7
    req.u = u;
    req.sid = t.sid;
    next();
  };

module.exports = { auth };
