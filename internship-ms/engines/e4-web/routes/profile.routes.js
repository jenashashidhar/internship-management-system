// Student profile, resume and skills
const path = require('path');
const fs = require('fs');
const { UP } = require('../../../config');
const { db, count } = require('../../e3-data/connection');
const { userName, findStudent } = require('../../e3-data/queries');
const { fail, wrap } = require('../../../utils/http');
const { log } = require('../../../services/audit');
const { parseSkills } = require('../../e2-logic/matching');
const { syncSkills, addSkills } = require('../../../services/skills');
const { auth } = require('../../e1-access/auth');
const { upRes } = require('../../../middleware/upload');
const { readResume, extractSkills } = require('../../../lib/resume');

module.exports = (app) => {
  // ---------- E3: student (profile, matching, apply) ----------
  app.get(
    '/api/profile',
    auth('student'),
    wrap((req) => {
      const s = findStudent(req.u.id);
      return {
        ...s,
        name: req.u.name,
        dept: req.u.dept,
        guide: s.guide_id ? { name: userName(s.guide_id) } : null,
        skill_list: db
          .prepare('SELECT id,name,source FROM student_skills WHERE student_id=? ORDER BY id')
          .all(req.u.id),
      };
    }),
  );
  app.put(
    '/api/profile',
    auth('student'),
    upRes.single('resume'),
    wrap(async (req) => {
      const s = findStudent(req.u.id),
        b = req.body;
      try {
        const cg = b.cgpa === undefined || b.cgpa === '' ? s.cgpa : +b.cgpa;
        if (!(cg >= 0 && cg <= 10)) fail('CGPA must be a number between 0 and 10');
        let found = [];
        if (req.file) {
          try {
            found = extractSkills((await readResume(path.join(UP, req.file.filename))).text);
          } catch (e) {
            fail(e.message, 422);
          }
        } // unreadable / fake files are rejected before anything is saved
        db.prepare('UPDATE students SET cgpa=? WHERE user_id=?').run(cg, req.u.id);
        if (b.skills !== undefined) {
          db.prepare('DELETE FROM student_skills WHERE student_id=?').run(req.u.id);
          addSkills(req.u.id, parseSkills(b.skills).list, 'manual');
        }
        let extraction = null;
        if (req.file) {
          if (s.resume) fs.unlink(path.join(UP, path.basename(s.resume)), () => {});
          db.prepare('UPDATE students SET resume=? WHERE user_id=?').run(
            req.file.filename,
            req.u.id,
          );
          const r = addSkills(req.u.id, found, 'resume');
          extraction = {
            found,
            added: r.added,
            already_present: r.duplicates,
            warning: found.length
              ? null
              : 'No recognisable skills were found in this resume. You can add your skills manually.',
          };
        }
        syncSkills(req.u.id);
        log(req.u, 'Profile updated', req.u.name, '', '');
        return { ok: 1, extraction };
      } catch (e) {
        if (req.file) fs.unlink(path.join(UP, req.file.filename), () => {});
        throw e;
      }
    }),
  );
  const SK = auth('student');
  app.get(
    '/api/skills',
    SK,
    wrap((req) => ({
      skills: db
        .prepare(
          'SELECT id,name,source,created_at FROM student_skills WHERE student_id=? ORDER BY id',
        )
        .all(req.u.id),
      resume: findStudent(req.u.id).resume,
    })),
  );
  app.post(
    '/api/skills',
    SK,
    wrap((req) => {
      const p = parseSkills(req.body.skills);
      if (!p.list.length)
        fail(
          p.rejected.length
            ? 'Invalid skill "' +
                p.rejected[0] +
                '" (letters, numbers and + # . - / only, max 40 characters)'
            : 'Enter at least one skill',
        );
      if (
        count('SELECT COUNT(*) n FROM student_skills WHERE student_id=?', req.u.id) +
          p.list.length >
        100
      )
        fail('You can have at most 100 skills');
      const r = addSkills(req.u.id, p.list, 'manual');
      if (!r.added.length) fail('These skills are already in your profile');
      return { ...r, rejected: p.rejected };
    }),
  );
  app.put(
    '/api/skills/:id',
    SK,
    wrap((req) => {
      const p = parseSkills(req.body.name);
      if (p.list.length !== 1)
        fail('Enter one valid skill name (letters, numbers and + # . - / only)');
      const r = db
        .prepare('SELECT * FROM student_skills WHERE id=? AND student_id=?')
        .get(req.params.id, req.u.id);
      if (!r) fail('Skill not found', 404);
      if (
        db
          .prepare('SELECT 1 FROM student_skills WHERE student_id=? AND name=? AND id<>?')
          .get(req.u.id, p.list[0], r.id)
      )
        fail('This skill is already in your profile');
      db.prepare("UPDATE student_skills SET name=?,source='manual' WHERE id=?").run(
        p.list[0],
        r.id,
      );
      syncSkills(req.u.id);
    }),
  );
  app.delete(
    '/api/skills/:id',
    SK,
    wrap((req) => {
      if (
        !db
          .prepare('DELETE FROM student_skills WHERE id=? AND student_id=?')
          .run(req.params.id, req.u.id).changes
      )
        fail('Skill not found', 404);
      syncSkills(req.u.id);
    }),
  );
  app.post(
    '/api/skills/extract',
    SK,
    wrap(async (req) => {
      const f = findStudent(req.u.id).resume;
      if (!f) fail('Upload a resume first');
      let found;
      try {
        found = extractSkills((await readResume(path.join(UP, path.basename(f)))).text);
      } catch (e) {
        fail(e.message, 422);
      }
      const r = addSkills(req.u.id, found, 'resume');
      return {
        found,
        added: r.added,
        already_present: r.duplicates,
        warning: found.length ? null : 'No recognisable skills were found in this resume.',
      };
    }),
  );
};
