// Loads data/real-data.json. Safe to run again: existing USNs are skipped. Start the server once first.
const { DatabaseSync } = require('node:sqlite'),
  crypto = require('crypto'),
  bcrypt = require('bcryptjs'),
  path = require('path');
const db = new DatabaseSync(process.env.DB_FILE || path.join(__dirname, '..', 'internship.db'));
const rows = require('../data/real-data.json'),
  locked = () => bcrypt.hashSync(crypto.randomBytes(24).toString('hex'), 10); // no usable password until admin sets one
const addUser = (name, email, role) =>
  db
    .prepare('INSERT INTO users(name,email,hash,role,dept) VALUES(?,?,?,?,?)')
    .run(name, email, locked(), role, 'CSE').lastInsertRowid;
const guides = new Map();
let added = 0;
const guide = (n) => {
  if (!n) return null;
  const key = n.toLowerCase().replace(/[^a-z]/g, '');
  if (!guides.has(key)) {
    const email = key + '@guide.local',
      u = db.prepare('SELECT id FROM users WHERE email=?').get(email);
    guides.set(key, u ? u.id : addUser(n, email, 'faculty'));
  }
  return guides.get(key);
};
db.exec('BEGIN');
for (const r of rows) {
  if (db.prepare('SELECT 1 FROM students WHERE usn=?').get(r.usn)) continue;
  const id = addUser(r.name, r.usn.toLowerCase() + '@kletech.ac.in', 'student');
  db.prepare(
    'INSERT INTO students(user_id,usn,company,guide_id,stage,batch) VALUES(?,?,?,?,?,?)',
  ).run(
    id,
    r.usn,
    r.company || null,
    guide(r.guide),
    r.company ? 'Completed' : 'Not Started',
    r.year,
  );
  added++;
}
db.exec(
  "INSERT OR IGNORE INTO companies(name) SELECT DISTINCT TRIM(company) FROM students WHERE company IS NOT NULL AND TRIM(company)<>''",
);
db.exec('COMMIT');
console.log('Imported', added, 'students,', guides.size, 'guides');
