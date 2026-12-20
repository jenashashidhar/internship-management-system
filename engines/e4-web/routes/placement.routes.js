// Student list and placement records
const { db } = require('../../e3-data/connection');
const { userName, findStudent, STUQ } = require('../../e3-data/queries');
const { fail, wrap } = require('../../../utils/http');
const { hodDept, scopedDept, checkDept } = require('../../../utils/department');
const { log, note, noteCoordinator } = require('../../../services/audit');
const { auth } = require('../../e1-access/auth');

module.exports = (app) => {
  const C = auth('coordinator');
  app.get(
    '/api/students',
    auth('placement', 'hod', 'coordinator', 'perm:view_students'),
    wrap((req) => {
      const dept = scopedDept(req);
      return dept
        ? db.prepare(STUQ + ' WHERE u.dept=? ORDER BY u.id').all(dept)
        : db.prepare(STUQ + ' ORDER BY u.dept, u.id').all();
    }),
  );
  app.put(
    '/api/students/:id',
    C,
    wrap((req) => {
      checkDept(req, req.params.id);
      const s = findStudent(req.params.id);
      if (!s) fail('No student', 404);
      const { placed, company } = req.body,
        g = req.body.gives === '' || req.body.gives == null ? null : +req.body.gives;
      db.prepare('UPDATE students SET placed=?,company=?,gives_internship=? WHERE user_id=?').run(
        placed ? 1 : 0,
        placed ? company : null,
        placed ? g : null,
        s.user_id,
      );
      if (placed && g === 1 && s.stage === 'Not Started') {
        db.prepare("UPDATE students SET stage='Confirmed' WHERE user_id=?").run(s.user_id);
        noteCoordinator(
          req.params.id,
          userName(s.user_id) + ' is placed with an internship – verify and assign a faculty guide',
        );
      }
      note(
        s.user_id,
        placed
          ? g === 1
            ? 'Placement recorded: ' + company + ' provides your internship'
            : 'Placement recorded: ' +
              company +
              ' does NOT provide an internship – please find another'
          : 'Placement status: Not placed',
      );
      log(
        req.u,
        'Placement recorded',
        userName(s.user_id),
        s.placed ? 'Placed' : 'Not placed',
        placed ? 'Placed – ' + company : 'Not placed',
      );
    }),
  );
};
