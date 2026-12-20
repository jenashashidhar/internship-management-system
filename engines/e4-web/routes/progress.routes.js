// Progress updates, faculty feedback and grading
const { db } = require('../../e3-data/connection');
const { userName, findStudent } = require('../../e3-data/queries');
const { fail, wrap } = require('../../../utils/http');
const { log, note } = require('../../../services/audit');
const { auth } = require('../../e1-access/auth');
const { up } = require('../../../middleware/upload');

module.exports = (app) => {
  // ---------- E4: progress, faculty ----------
  app.post(
    '/api/progress',
    auth('student'),
    up.single('file'),
    wrap((req) => {
      if (findStudent(req.u.id).stage !== 'Started') fail('Internship has not started');
      if (!req.body.text?.trim()) fail('Update text required');
      db.prepare('INSERT INTO progress(student_id,text,file) VALUES(?,?,?)').run(
        req.u.id,
        req.body.text,
        req.file?.filename || null,
      );
      note(findStudent(req.u.id).guide_id, req.u.name + ' submitted a progress update');
      log(req.u, 'Progress submitted', req.u.name, '', 'Submitted');
    }),
  );
  app.get(
    '/api/progress',
    auth('student'),
    wrap((req) =>
      db.prepare('SELECT * FROM progress WHERE student_id=? ORDER BY id DESC').all(req.u.id),
    ),
  );
  const F = auth('faculty'),
    own = (req, sid) => {
      if (!db.prepare('SELECT 1 FROM students WHERE user_id=? AND guide_id=?').get(sid, req.u.id))
        fail('Not your assigned student', 403);
    };
  app.get(
    '/api/f/students',
    F,
    wrap((req) =>
      db
        .prepare(
          "SELECT u.name,s.user_id id,s.usn,s.stage,s.grade,s.evaluation,(SELECT o.company||' – '||o.role FROM apps a JOIN opps o ON o.id=a.opp_id WHERE a.student_id=s.user_id AND a.status='Internship Confirmed') internship FROM students s JOIN users u ON u.id=s.user_id WHERE s.guide_id=?",
        )
        .all(req.u.id),
    ),
  );
  app.get(
    '/api/f/progress/:sid',
    F,
    wrap((req) => {
      own(req, req.params.sid);
      return db
        .prepare('SELECT * FROM progress WHERE student_id=? ORDER BY id DESC')
        .all(req.params.sid);
    }),
  );
  app.patch(
    '/api/f/progress/:pid',
    F,
    wrap((req) => {
      const p = db.prepare('SELECT * FROM progress WHERE id=?').get(req.params.pid);
      if (!p) fail('Not found', 404);
      own(req, p.student_id);
      const rt = req.body.rating === '' || req.body.rating == null ? null : +req.body.rating;
      if (rt !== null && !(rt >= 1 && rt <= 5)) fail('Rating must be between 1 and 5');
      db.prepare(
        'UPDATE progress SET feedback=COALESCE(?,feedback),mentor=COALESCE(?,mentor),rating=COALESCE(?,rating) WHERE id=?',
      ).run(req.body.feedback || null, req.body.mentor || null, rt, p.id);
      note(p.student_id, 'New feedback on your progress update');
      log(req.u, 'Feedback added', userName(p.student_id), '', 'Reviewed');
    }),
  );
  app.post(
    '/api/f/evaluate',
    F,
    wrap((req) => {
      const { student_id, grade, evaluation } = req.body;
      own(req, student_id);
      if (!grade) fail('Grade required');
      if (findStudent(student_id).stage !== 'Started') fail('Internship not in progress');
      db.prepare("UPDATE students SET grade=?,evaluation=?,stage='Completed' WHERE user_id=?").run(
        grade,
        evaluation,
        student_id,
      );
      note(student_id, 'Final evaluation completed. Grade: ' + grade);
      log(req.u, 'Final evaluation', userName(student_id), 'Started', 'Completed');
    }),
  );
};
