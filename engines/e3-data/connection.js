// E3 (data): the only place that opens SQLite
const { DB_FILE } = require('../../config');

const { DatabaseSync } = require('node:sqlite');
const raw = new DatabaseSync(DB_FILE);
const nul = (a) => a.map((x) => (x === undefined ? null : x));
const db = {
  exec: (sql) => raw.exec(sql),
  prepare: (sql) => {
    const st = raw.prepare(sql);
    return {
      get: (...a) => st.get(...nul(a)),
      all: (...a) => st.all(...nul(a)),
      run: (...a) => st.run(...nul(a)),
    };
  },
};
const count = (sql, ...a) => db.prepare(sql).get(...a).n;

module.exports = { db, count };
