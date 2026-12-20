// E3 (data): tables and upgrades of older databases
const { DEPTS, SYS } = require('../../config');
const { db } = require('./connection');

db.exec('PRAGMA foreign_keys=ON');
db.exec(`
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,name TEXT,email TEXT UNIQUE NOT NULL,hash TEXT NOT NULL,role TEXT NOT NULL,dept TEXT,active INTEGER DEFAULT 1,status_reason TEXT,status_changed_at TEXT,status_changed_by INTEGER);
CREATE TABLE IF NOT EXISTS students(user_id INTEGER PRIMARY KEY REFERENCES users(id),usn TEXT,cgpa REAL DEFAULT 0,skills TEXT DEFAULT '',resume TEXT,placed INTEGER DEFAULT 0,company TEXT,gives_internship INTEGER,guide_id INTEGER,stage TEXT DEFAULT 'Not Started',grade TEXT,evaluation TEXT);
CREATE TABLE IF NOT EXISTS opps(id INTEGER PRIMARY KEY,company TEXT,role TEXT,description TEXT,skills TEXT,min_cgpa REAL DEFAULT 0,duration TEXT,stipend TEXT,location TEXT,mode TEXT,positions INTEGER,deadline TEXT,status TEXT DEFAULT 'Open',external INTEGER DEFAULT 0,submitted_by INTEGER,website TEXT,contact TEXT,mentor TEXT,doc TEXT);
CREATE TABLE IF NOT EXISTS apps(id INTEGER PRIMARY KEY,student_id INTEGER REFERENCES users(id),opp_id INTEGER REFERENCES opps(id),status TEXT DEFAULT 'Applied',reason TEXT,hod TEXT DEFAULT 'Pending',hod_reason TEXT,UNIQUE(student_id,opp_id));
CREATE TABLE IF NOT EXISTS progress(id INTEGER PRIMARY KEY,student_id INTEGER,text TEXT,file TEXT,at TEXT DEFAULT CURRENT_TIMESTAMP,feedback TEXT,mentor TEXT);
CREATE TABLE IF NOT EXISTS notes(id INTEGER PRIMARY KEY,user_id INTEGER,msg TEXT,at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY,user TEXT,action TEXT,target TEXT,prev TEXT,new TEXT,at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS ix_apps_student ON apps(student_id);CREATE INDEX IF NOT EXISTS ix_apps_status ON apps(status);
CREATE TABLE IF NOT EXISTS sessions(id INTEGER PRIMARY KEY,user_id INTEGER REFERENCES users(id),login_time TEXT DEFAULT CURRENT_TIMESTAMP,expires_at TEXT,status TEXT DEFAULT 'active');
CREATE TABLE IF NOT EXISTS companies(id INTEGER PRIMARY KEY,name TEXT UNIQUE NOT NULL COLLATE NOCASE,address TEXT,city TEXT,state TEXT,pincode TEXT,contact_person TEXT,designation TEXT,email TEXT,phone TEXT,website TEXT,updated_at TEXT,updated_by INTEGER);
CREATE TABLE IF NOT EXISTS departments(id INTEGER PRIMARY KEY,name TEXT UNIQUE NOT NULL);
CREATE TABLE IF NOT EXISTS roles(id INTEGER PRIMARY KEY,name TEXT UNIQUE NOT NULL,label TEXT NOT NULL,description TEXT,permissions TEXT DEFAULT '',is_system INTEGER DEFAULT 0,created_by INTEGER,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS student_skills(id INTEGER PRIMARY KEY,student_id INTEGER NOT NULL REFERENCES users(id),name TEXT NOT NULL COLLATE NOCASE,source TEXT NOT NULL DEFAULT 'manual',created_at TEXT DEFAULT CURRENT_TIMESTAMP,UNIQUE(student_id,name));
CREATE TABLE IF NOT EXISTS status_history(id INTEGER PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id),prev_status TEXT,new_status TEXT,reason TEXT NOT NULL,admin_id INTEGER,at TEXT DEFAULT CURRENT_TIMESTAMP);`);
const addCol = (t, c, d) => {
  try {
    db.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${d}`);
  } catch {}
};
addCol('progress', 'rating', 'INTEGER');
['batch', 'start_date', 'end_date', 'approved_on'].forEach((c) => addCol('students', c, 'TEXT'));
addCol('users', 'status_reason', 'TEXT');
addCol('users', 'status_changed_at', 'TEXT');
addCol('users', 'status_changed_by', 'INTEGER');
addCol('audit', 'reason', 'TEXT');
DEPTS.forEach((d) => db.prepare('INSERT OR IGNORE INTO departments(name) VALUES(?)').run(d));
SYS.forEach(([r, l]) =>
  db.prepare('INSERT OR IGNORE INTO roles(name,label,is_system) VALUES(?,?,1)').run(r, l),
);
// databases created before custom roles existed have a fixed CHECK on users.role: rebuild the table once, keeping all rows and ids
if (
  /CHECK\s*\(\s*role\s+IN/i.test(
    db.prepare("SELECT sql FROM sqlite_master WHERE name='users'").get().sql,
  )
) {
  db.exec('PRAGMA foreign_keys=OFF');
  db.exec('BEGIN');
  try {
    db.exec(
      'CREATE TABLE users_new(id INTEGER PRIMARY KEY,name TEXT,email TEXT UNIQUE NOT NULL,hash TEXT NOT NULL,role TEXT NOT NULL,dept TEXT,active INTEGER DEFAULT 1,status_reason TEXT,status_changed_at TEXT,status_changed_by INTEGER)',
    );
    db.exec(
      'INSERT INTO users_new(id,name,email,hash,role,dept,active,status_reason,status_changed_at,status_changed_by) SELECT id,name,email,hash,role,dept,active,status_reason,status_changed_at,status_changed_by FROM users',
    );
    db.exec('DROP TABLE users');
    db.exec('ALTER TABLE users_new RENAME TO users');
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  db.exec('PRAGMA foreign_keys=ON');
}
