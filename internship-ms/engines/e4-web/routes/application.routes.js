// Student: opportunities, applying and confirming
const { db } = require('../../e3-data/connection');
const { findStudent, APPQ } = require('../../e3-data/queries');
const { fail, wrap } = require('../../../utils/http');
const { log, note, noteCoordinator } = require('../../../services/audit');
const { match } = require('../../e2-logic/matching');
const { auth } = require('../../e1-access/auth');
const { up } = require('../../../middleware/upload');

module.exports = (app) => {
  app.get(
    '/api/opps',
    auth('student'),
    wrap((req) => {
      const s = findStudent(req.u.id);
      return db
        .prepare("SELECT * FROM opps WHERE external=0 AND status='Open'")
        .all()
        .map((o) => ({
          ...o,
          ...match(s.skills, o.skills),
          eligible: s.cgpa >= o.min_cgpa,
          applied: !!db
            .prepare('SELECT 1 FROM apps WHERE student_id=? AND opp_id=?')
            .get(req.u.id, o.id),
        }))
        .sort((a, b) => b.pct - a.pct || String(a.deadline).localeCompare(String(b.deadline)));
    }),
  );
  app.post(
    '/api/apply',
    auth('student'),
    wrap((req) => {
      const s = findStudent(req.u.id),
        o = db.prepare('SELECT * FROM opps WHERE id=? AND external=0').get(req.body.opp_id);
      if (!o || o.status !== 'Open') fail('Opportunity is closed');
      if (o.deadline && o.deadline < new Date().toISOString().slice(0, 10))
        fail('Application deadline passed');
      if (s.cgpa < o.min_cgpa) fail('Not eligible: minimum CGPA is ' + o.min_cgpa);
      if (s.stage !== 'Not Started') fail('Internship already confirmed');
      try {
        db.prepare('INSERT INTO apps(student_id,opp_id) VALUES(?,?)').run(req.u.id, o.id);
      } catch {
        fail('Duplicate application');
      } // duplicate check (UNIQUE student+opportunity)
      note(req.u.id, 'Application submitted: ' + o.company);
      noteCoordinator(req.u.id, req.u.name + ' applied to ' + o.company);
      log(req.u, 'Applied', o.company, '', 'Applied');
    }),
  );
  app.post(
    '/api/external',
    auth('student'),
    up.single('doc'),
    wrap((req) => {
      const b = req.body;
      if (!b.company || !b.role) fail('Company name and role required');
      if (findStudent(req.u.id).stage !== 'Not Started') fail('Internship already confirmed');
      const id = db
        .prepare(
          'INSERT INTO opps(company,role,description,skills,duration,stipend,location,mode,website,contact,mentor,doc,external,submitted_by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,1,?)',
        )
        .run(
          b.company,
          b.role,
          b.description,
          b.skills,
          b.duration,
          b.stipend,
          b.location,
          b.mode,
          b.website,
          b.contact,
          b.mentor,
          req.file?.filename || null,
          req.u.id,
        ).lastInsertRowid;
      db.prepare('INSERT INTO apps(student_id,opp_id) VALUES(?,?)').run(req.u.id, id);
      note(req.u.id, 'Company submitted for verification: ' + b.company);
      noteCoordinator(req.u.id, req.u.name + ' submitted external company ' + b.company);
      log(req.u, 'Company submitted', b.company, '', 'Submitted');
    }),
  );
  app.get(
    '/api/apps',
    auth('student'),
    wrap((req) => db.prepare(APPQ + 'WHERE a.student_id=? ORDER BY a.id DESC').all(req.u.id)),
  );
  app.post(
    '/api/confirm/:id',
    auth('student'),
    wrap((req) => {
      const a = db
        .prepare('SELECT * FROM apps WHERE id=? AND student_id=?')
        .get(req.params.id, req.u.id);
      if (!a || a.status !== 'Selected' || a.hod !== 'Approved') fail('Not approved by HOD yet');
      if (findStudent(req.u.id).stage !== 'Not Started') fail('Already confirmed');
      db.exec('BEGIN');
      try {
        db.prepare("UPDATE apps SET status='Internship Confirmed' WHERE id=?").run(a.id);
        db.prepare(
          "UPDATE apps SET status='Not Chosen' WHERE student_id=? AND id!=? AND status IN('Applied','Under Review','Shortlisted','Selected')",
        ).run(req.u.id, a.id);
        db.prepare("UPDATE students SET stage='Confirmed' WHERE user_id=?").run(req.u.id);
        noteCoordinator(req.u.id, req.u.name + ' confirmed an internship – assign a faculty guide');
        log(req.u, 'Internship confirmed', req.u.name, 'Selected', 'Internship Confirmed');
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    }),
  );
};
