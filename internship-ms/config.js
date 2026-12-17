// Settings and fixed lists

const SECRET = process.env.JWT_SECRET || 'change-me-in-production';
const DB_FILE = process.env.DB_FILE || 'internship.db';
const UP = process.env.UPLOAD_DIR || 'uploads';
const DEPTS = ['CSE', 'EC', 'Mechanical', 'Robotics', 'EE'],
  SYS = [
    ['admin', 'Administrator'],
    ['student', 'Student'],
    ['coordinator', 'Internship Coordinator'],
    ['placement', 'Placement Officer'],
    ['faculty', 'Faculty Guide'],
    ['hod', 'Head of Department'],
  ];
const PERMS = {
  view_students: 'View student list',
  view_applications: 'View all applications',
  view_opportunities: 'View official opportunities',
};

module.exports = { SECRET, DB_FILE, UP, DEPTS, SYS, PERMS };
