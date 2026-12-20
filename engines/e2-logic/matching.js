// E2 (logic): skill parsing and match percentage. No HTTP or database here

const set = (x) =>
  new Set(
    (x || '')
      .split(',')
      .map((v) => v.trim().toLowerCase())
      .filter(Boolean),
  );
const list = (x) => [
  ...new Map(
    (x || '')
      .split(',')
      .map((v) => v.trim())
      .filter(Boolean)
      .map((v) => [v.toLowerCase(), v]),
  ).values(),
];
const match = (sk, req) => {
  const S = set(sk),
    R = list(req),
    has = (x) => S.has(x.toLowerCase()),
    m = R.filter(has);
  return {
    matched: m,
    missing: R.filter((x) => !has(x)),
    pct: R.length ? Math.round((m.length / R.length) * 100) : 0,
  };
};
const parseSkills = (x) => {
  const out = [],
    rejected = [],
    seen = new Set();
  for (let k of Array.isArray(x) ? x : String(x ?? '').split(/[,;\n]/)) {
    k = String(k).trim().replace(/\s+/g, ' ');
    if (!k) continue;
    if (k.length > 40 || !/^[A-Za-z0-9][A-Za-z0-9 +#.\-\/()&]*$/.test(k)) {
      rejected.push(k);
      continue;
    }
    if (!seen.has(k.toLowerCase())) {
      seen.add(k.toLowerCase());
      out.push(k);
    }
  }
  return { list: out, rejected };
};
const withM = (rows) => rows.map((x) => ({ ...x, ...match(x.sskills, x.req) }));

module.exports = { match, parseSkills, withM };
