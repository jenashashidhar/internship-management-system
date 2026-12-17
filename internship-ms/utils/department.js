// Department rules
const { db } = require('../engines/e3-data/connection');
const { DEPTS } = require('../config');
const { fail } = require('./http');
const { log } = require('../services/audit');

const DALIAS = {
  cse: 'CSE',
  'computer science': 'CSE',
  'computer science and engineering': 'CSE',
  ec: 'EC',
  ece: 'EC',
  electronics: 'EC',
  'electronics and communication': 'EC',
  mech: 'Mechanical',
  mechanical: 'Mechanical',
  robotics: 'Robotics',
  'robotics and automation': 'Robotics',
  ee: 'EE',
  eee: 'EE',
  electrical: 'EE',
  'electrical and electronics': 'EE',
};
const normDept = (d) => {
  const k = String(d ?? '')
    .trim()
    .toLowerCase();
  return DALIAS[k] || DEPTS.find((x) => x.toLowerCase() === k) || null;
};
const needsDept = (r) => ['student', 'hod', 'coordinator'].includes(r);
const hodDept = (req) => {
  if (!req.u.dept) {
    log(req.u, 'Access denied', 'No department on account', '', '403');
    fail('No department is assigned to your account. Please contact the administrator.', 403);
  }
  return req.u.dept;
}; // department always comes from the logged-in account, never from the request

// HOD and coordinator are limited to their own department; other roles get null (all departments)
const scopedDept = (req) => (['hod', 'coordinator'].includes(req.u.role) ? hodDept(req) : null);
const checkDept = (req, studentId) => {
  const dept = scopedDept(req);
  const row = db.prepare('SELECT dept FROM users WHERE id=?').get(studentId);
  if (dept && row && row.dept !== dept) {
    log(req.u, 'Access denied', 'Student of another department', '', '403');
    fail('This student belongs to another department', 403);
  }
};

module.exports = { scopedDept, checkDept, normDept, needsDept, hodDept };
