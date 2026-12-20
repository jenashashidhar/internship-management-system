// Dashboard numbers for each role
const { db, count } = require('../../e3-data/connection');
const { wrap } = require('../../../utils/http');
const { hodDept, scopedDept, checkDept } = require('../../../utils/department');
const { auth } = require('../../e1-access/auth');

module.exports = (app) => {
  // ---------- dashboards ----------
  app.get(
    '/api/dash',
    auth(),
    wrap((req) => {
      const id = req.u.id,
        dp = scopedDept(req);
      const SC = (x = '', ...a) =>
        count(
          'SELECT COUNT(*) n FROM students s JOIN users u ON u.id=s.user_id WHERE 1=1' +
            (dp ? ' AND u.dept=?' : '') +
            x,
          ...(dp ? [dp] : []),
          ...a,
        );
      const AC = (x = '') =>
        count(
          'SELECT COUNT(*) n FROM apps a JOIN opps o ON o.id=a.opp_id JOIN users u ON u.id=a.student_id WHERE 1=1' +
            (dp ? ' AND u.dept=?' : '') +
            x,
          ...(dp ? [dp] : []),
        );
      const T = SC(),
        P = SC(' AND s.placed=1'),
        W = SC(" AND s.stage='Not Started'"),
        ext = (s) => AC(' AND o.external=1 AND a.status IN(' + s + ')'),
        waiting = AC(" AND a.status='Selected' AND a.hod='Pending'");
      const D = {
        student: () => ({}),
        admin: () => ({
          'Total users': count('SELECT COUNT(*) n FROM users'),
          Active: count('SELECT COUNT(*) n FROM users WHERE active=1'),
          Inactive: count('SELECT COUNT(*) n FROM users WHERE active=0'),
          ...Object.fromEntries(
            db
              .prepare('SELECT role,COUNT(*) n FROM users GROUP BY role')
              .all()
              .map((x) => ['Role: ' + x.role, x.n]),
          ),
        }),
        coordinator: () => ({
          'Total students': T,
          'Without internship': W,
          'Pending company verifications': ext("'Applied','Under Review'"),
          'Pending applications': AC(" AND o.external=0 AND a.status IN('Applied','Under Review')"),
          'Approved companies': ext("'Selected','Internship Confirmed'"),
          'Rejected companies': ext("'Rejected'"),
          'Awaiting HOD': waiting,
          'Finalized internships': T - W,
        }),
        placement: () => ({
          'Total students': T,
          Placed: P,
          'Not placed': T - P,
          'Companies providing internship': SC(' AND s.placed=1 AND s.gives_internship=1'),
          'Companies not providing': SC(' AND s.placed=1 AND s.gives_internship=0'),
          'Need another internship': SC(
            " AND s.placed=1 AND s.gives_internship=0 AND s.stage='Not Started'",
          ),
        }),
        hod: () => ({
          Department: dp,
          'Total students': T,
          Placed: P,
          'Without internship': W,
          'Pending HOD approvals': waiting,
          'Rejected cases': AC(" AND a.status='Rejected'"),
          'Completed internships': SC(" AND s.stage='Completed'"),
          'Pending company verification': ext("'Applied','Under Review'"),
        }),
        faculty: () => ({
          'Assigned students': count('SELECT COUNT(*) n FROM students WHERE guide_id=?', id),
          'Pending reviews': count(
            'SELECT COUNT(*) n FROM progress p JOIN students s ON s.user_id=p.student_id WHERE s.guide_id=? AND p.feedback IS NULL',
            id,
          ),
          Completed: count(
            "SELECT COUNT(*) n FROM students WHERE guide_id=? AND stage='Completed'",
            id,
          ),
        }),
      };
      return (D[req.u.role] || (() => ({})))();
    }),
  );
};
