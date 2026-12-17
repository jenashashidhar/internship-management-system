// Company details used on the offer letter
const { db } = require('../engines/e3-data/connection');

const CF = [
  'address',
  'city',
  'state',
  'pincode',
  'contact_person',
  'designation',
  'email',
  'phone',
  'website',
];
const cleanCo = (v) =>
  String(v || '')
    .replace(/\s+/g, ' ')
    .trim();
// details saved by the coordinator; anything missing is filled from what the student submitted for external companies
const coRow = (name) => {
  name = cleanCo(name);
  if (!name) return null;
  const c = db.prepare('SELECT * FROM companies WHERE name=?').get(name) || { name };
  const o =
    db
      .prepare('SELECT website,contact FROM opps WHERE company=? AND external=1 ORDER BY id DESC')
      .get(name) || {};
  if (!c.website && o.website) c.website = o.website;
  if (!c.contact_person && o.contact && !/@|\d{6,}/.test(o.contact)) c.contact_person = o.contact;
  if (!c.email && /@/.test(o.contact || '')) c.email = o.contact;
  return c;
};

module.exports = { CF, cleanCo, coRow };
