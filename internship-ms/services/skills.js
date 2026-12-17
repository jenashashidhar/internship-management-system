// Saving a student's skills
const { db } = require('../engines/e3-data/connection');

const syncSkills = (uid) =>
  db.prepare('UPDATE students SET skills=? WHERE user_id=?').run(
    db
      .prepare('SELECT name FROM student_skills WHERE student_id=? ORDER BY id')
      .all(uid)
      .map((x) => x.name)
      .join(','),
    uid,
  );
const addSkills = (uid, names, src) => {
  const added = [],
    duplicates = [];
  for (const nme of names) {
    try {
      db.prepare('INSERT INTO student_skills(student_id,name,source) VALUES(?,?,?)').run(
        uid,
        nme,
        src,
      );
      added.push(nme);
    } catch {
      duplicates.push(nme);
    }
  }
  syncSkills(uid);
  return { added, duplicates };
};

module.exports = { syncSkills, addSkills };
