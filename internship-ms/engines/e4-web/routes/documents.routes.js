// Record approval, company details and documents
const { db } = require('../../e3-data/connection');
const { userName, findStudent, STUQ } = require('../../e3-data/queries');
const { fail, wrap } = require('../../../utils/http');
const { normDept } = require('../../../utils/department');
const { log, note } = require('../../../services/audit');
const { CF, cleanCo, coRow } = require('../../../services/companies');
const { auth } = require('../../e1-access/auth');

const { scopedDept, checkDept } = require('../../../utils/department');

module.exports = (app) => {
  const docs = require('../../../lib/docs');
  const C = auth('coordinator');
  // ---------- coordinator: edit records, approve and download documents ----------
  app.patch(
    '/api/students/:id',
    C,
    wrap((req) => {
      checkDept(req, req.params.id);
      const s = findStudent(req.params.id);
      if (!s) fail('No student', 404);
      const b = req.body,
        name = String(b.name || '').trim(),
        usn = String(b.usn || '')
          .trim()
          .toUpperCase(),
        dept = scopedDept(req); // a coordinator cannot move a student elsewhere
      if (!name || !usn || !dept) fail('Name, USN and department are required');
      if (db.prepare('SELECT 1 FROM students WHERE usn=? AND user_id<>?').get(usn, s.user_id))
        fail('This USN is already registered');
      db.prepare('UPDATE users SET name=?,dept=? WHERE id=?').run(name, dept, s.user_id);
      db.prepare('UPDATE students SET usn=?,company=?,approved_on=NULL WHERE user_id=?').run(
        usn,
        String(b.company || '').trim() || null,
        s.user_id,
      ); // edited details need a fresh approval
      log(req.u, 'Student record edited', name, s.usn, usn);
    }),
  );
  app.post(
    '/api/students/:id/approve',
    C,
    wrap((req) => {
      checkDept(req, req.params.id);
      const s = findStudent(req.params.id);
      if (!s) fail('No student', 404);
      const { start_date: a, end_date: b } = req.body,
        ok = (d) => /^\d{4}-\d\d-\d\d$/.test(d || '') && !isNaN(Date.parse(d));
      if (!ok(a) || !ok(b) || b <= a) fail('Enter a valid start date and a later end date');
      db.prepare(
        "UPDATE students SET start_date=?,end_date=?,approved_on=date('now') WHERE user_id=?",
      ).run(a, b, s.user_id);
      note(s.user_id, 'Internship documents approved by the coordinator');
      log(req.u, 'Documents approved', userName(s.user_id), '', 'Approved');
    }),
  );
  // ---------- company details (used to address the offer letter) ----------
  app.get(
    '/api/companies',
    auth('coordinator', 'placement'),
    wrap((req) => {
      const dept = scopedDept(req);
      const names = db
        .prepare(
          "SELECT company name,COUNT(*) students FROM students WHERE company IS NOT NULL AND TRIM(company)<>''" +
            (dept ? " AND user_id IN (SELECT id FROM users WHERE dept='" + dept + "')" : '') +
            ' GROUP BY company COLLATE NOCASE ORDER BY company COLLATE NOCASE',
        )
        .all();
      const known = new Set(names.map((x) => x.name.toLowerCase()));
      db.prepare('SELECT name FROM companies')
        .all()
        .forEach((c) => {
          if (!known.has(c.name.toLowerCase())) names.push({ name: c.name, students: 0 });
        });
      return names.map((x) => ({ ...coRow(x.name), students: x.students }));
    }),
  );
  app.put(
    '/api/companies',
    C,
    wrap((req) => {
      const b = req.body,
        name = cleanCo(b.name);
      if (!name) fail('Company name is required');
      const v = {};
      for (const k of CF) v[k] = cleanCo(b[k]) || null;
      if (!v.address) fail('Company address is required for the offer letter');
      if (v.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email))
        fail('Enter a valid email address');
      if (v.phone && !/^[0-9+()\-\s]{7,20}$/.test(v.phone)) fail('Enter a valid phone number');
      if (v.pincode && !/^[0-9]{5,8}$/.test(v.pincode)) fail('Pincode must be 5 to 8 digits');
      const had = db.prepare('SELECT 1 FROM companies WHERE name=?').get(name);
      db.prepare(
        `INSERT INTO companies(name,${CF.join(',')},updated_at,updated_by) VALUES(?,${CF.map(() => '?').join(',')},datetime('now'),?) ON CONFLICT(name) DO UPDATE SET ${CF.map((k) => k + '=excluded.' + k).join(',')},updated_at=excluded.updated_at,updated_by=excluded.updated_by`,
      ).run(name, ...CF.map((k) => v[k]), req.u.id);
      log(req.u, 'Company details saved', name, had ? 'Updated' : 'New', 'Saved');
    }),
  );
  app.get('/api/students/:id/doc/:type', auth('coordinator', 'placement'), async (req, res) => {
    try {
      checkDept(req, req.params.id);
      const s = db.prepare(STUQ + ' WHERE u.id=?').get(req.params.id),
        cert = req.params.type === 'certificate';
      if (!s || !['certificate', 'offer'].includes(req.params.type))
        return res.status(404).json({ error: 'Not found' });
      if (!s.approved_on)
        return res.status(403).json({ error: 'Coordinator approval is required first' });
      if (!s.company)
        return res.status(400).json({
          error:
            'Add the company before generating ' + (cert ? 'a certificate' : 'an offer letter'),
        });
      const co = coRow(s.company);
      if (!cert && !co.address)
        return res.status(400).json({
          error:
            'Add the address of ' +
            s.company +
            ' (Certificates > Company details) before generating the offer letter',
        });
      res
        .attachment(`${s.usn}-${cert ? 'certificate' : 'offer-letter'}.docx`)
        .send(await (cert ? docs.certificate(s) : docs.offerLetter(s, co)));
    } catch (e) {
      res.status(e.code === 403 ? 403 : 500).json({ error: e.message });
    }
  });
};
