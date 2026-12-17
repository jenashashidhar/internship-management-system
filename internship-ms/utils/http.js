// Error and response helpers

const fail = (m, c = 400) => {
  throw Object.assign(new Error(m), { code: c });
};
const wrap = (f) => async (req, res) => {
  try {
    res.json((await f(req, res)) ?? { ok: 1 });
  } catch (e) {
    res.status(Number.isInteger(e.code) ? e.code : 400).json({ error: e.message });
  }
};

module.exports = { fail, wrap };
