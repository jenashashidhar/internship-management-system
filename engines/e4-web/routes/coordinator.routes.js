// Coordinator: applications, opportunities and guide assignment
const { db } = require('../../e3-data/connection');
const { userName, findStudent, APPQ } = require('../../e3-data/queries');
const { fail, wrap } = require('../../../utils/http');
const { hodDept, scopedDept, checkDept } = require('../../../utils/department');
const { log, note, noteHod } = require('../../../services/audit');
const { withM } = require('../../e2-logic/matching');
const { auth } = require('../../e1-access/auth');

module.exports = (app) => {
  const C = auth('coordinator');
  app.get(
    '/api/allapps',
    auth('coordinator', 'placement', 'hod', 'perm:view_applications'),
    wrap((req) => {
      const dept = scopedDept(req);
      const where = dept ? 'WHERE u.dept=? ' : '';
      const rows = db
        .prepare(APPQ + where + 'ORDER BY u.dept, a.id DESC')
        .all(...(dept ? [dept] : []));
      return withM(rows);
    }),
  );
  app.patch(
    '/api/apps/:id',
    C,
    wrap((req) => {
      const { status, reason } = req.body;
      if (!['Under Review', 'Shortlisted', 'Selected', 'Rejected'].includes(status))
        fail('Invalid status');
      const rsn = (reason || '').trim();
      if (status === 'Rejected' && !rsn) fail('Rejection reason is mandatory');
      if (rsn.length > 300) fail('Reason is too long (max 300 characters)'); // reason only needed when rejecting
      const a = db.prepare(APPQ + 'WHERE a.id=?').get(req.params.id);
      if (!a) fail('Not found', 404);
      checkDept(req, a.student_id);
      db.prepare('UPDATE apps SET status=?,reason=?,hod=? WHERE id=?').run(
        status,
        status === 'Rejected' ? rsn : null,
        'Pending',
        a.id,
      );
      note(
        a.student_id,
        a.company +
          ': ' +
          status +
          (status === 'Rejected' ? ' – ' + rsn + ' (you may submit another company)' : ''),
      );
      if (status === 'Selected')
        noteHod(a.dept, 'Final approval needed: ' + a.student + ' → ' + a.company);
      log(
        req.u,
        a.external ? 'Company verification' : 'Application',
        a.company + ' / ' + a.student,
        a.status,
        status,
      );
    }),
  );
  app.get(
    '/api/c/opps',
    auth('coordinator', 'placement', 'perm:view_opportunities'),
    wrap(() => db.prepare('SELECT * FROM opps WHERE external=0 ORDER BY id DESC').all()),
  );
  app.post(
    '/api/c/opps',
    C,
    wrap((req) => {
      const b = req.body;
      if (!b.company || !b.role || !b.deadline) fail('Company, role and deadline required');
      db.prepare(
        'INSERT INTO opps(company,role,description,skills,min_cgpa,duration,stipend,location,mode,positions,deadline) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
      ).run(
        b.company,
        b.role,
        b.description,
        b.skills,
        +b.min_cgpa || 0,
        b.duration,
        b.stipend,
        b.location,
        b.mode,
        +b.positions || 1,
        b.deadline,
      );
      log(req.u, 'Opportunity published', b.company, '', 'Open');
    }),
  );
  app.patch(
    '/api/c/opps/:id',
    C,
    wrap((req) => {
      const st = req.body.status === 'Closed' ? 'Closed' : 'Open';
      db.prepare('UPDATE opps SET status=? WHERE id=? AND external=0').run(st, req.params.id);
      log(req.u, 'Opportunity status', '#' + req.params.id, '', st);
    }),
  );
  app.get(
    '/api/faculty',
    C,
    wrap(() => db.prepare("SELECT id,name FROM users WHERE role='faculty' AND active=1").all()),
  );
  app.post(
    '/api/assign',
    C,
    wrap((req) => {
      checkDept(req, req.body.student_id);
      const s = findStudent(req.body.student_id);
      if (!s || s.stage !== 'Confirmed') fail('Internship not confirmed yet');
      db.prepare("UPDATE students SET guide_id=?,stage='Started' WHERE user_id=?").run(
        req.body.faculty_id,
        s.user_id,
      );
      note(
        s.user_id,
        'Faculty guide assigned: ' + userName(req.body.faculty_id) + '. Internship started.',
      );
      note(req.body.faculty_id, 'New student assigned: ' + userName(s.user_id));
      log(req.u, 'Guide assigned', userName(s.user_id), 'Confirmed', 'Started');
    }),
  );
};
