// HOD final approval
const { db } = require('../../e3-data/connection');
const { APPQ } = require('../../e3-data/queries');
const { fail, wrap } = require('../../../utils/http');
const { hodDept } = require('../../../utils/department');
const { log, note } = require('../../../services/audit');
const { withM } = require('../../e2-logic/matching');
const { auth } = require('../../e1-access/auth');

module.exports = (app) => {
  // ---------- HOD final approval ----------
  const H = auth('hod');
  app.get(
    '/api/pending',
    H,
    wrap((req) =>
      withM(
        db
          .prepare(APPQ + "WHERE a.status='Selected' AND a.hod='Pending' AND u.dept=?")
          .all(hodDept(req)),
      ),
    ),
  );
  app.patch(
    '/api/hod/:id',
    H,
    wrap((req) => {
      const { decision, reason } = req.body;
      if (!['Approved', 'Rejected'].includes(decision)) fail('Invalid decision');
      if (decision === 'Rejected' && !reason?.trim()) fail('Reason required');
      const a = db.prepare(APPQ + 'WHERE a.id=?').get(req.params.id);
      if (!a) fail('Not found', 404);
      if (a.dept !== hodDept(req)) {
        log(
          req.u,
          'Access denied',
          'HOD decision on another department (' + a.dept + ')',
          '',
          '403',
        );
        fail('This request belongs to another department', 403);
      } // department check on the server
      if (a.status !== 'Selected') fail('Only selected applications can be approved or rejected');
      db.prepare('UPDATE apps SET hod=?,hod_reason=?,status=?,reason=? WHERE id=?').run(
        decision,
        reason || null,
        decision === 'Rejected' ? 'Rejected' : a.status,
        decision === 'Rejected' ? reason : a.reason,
        a.id,
      );
      note(
        a.student_id,
        a.company +
          ': HOD ' +
          decision +
          (decision === 'Approved' ? ' – you can now confirm this internship' : ' – ' + reason),
      );
      log(req.u, 'HOD decision', a.company + ' / ' + a.student, 'Pending', decision);
    }),
  );
};
