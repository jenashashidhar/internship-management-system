// Audit log, notifications and file download
const path = require('path');
const { UP } = require('../../../config');
const { db } = require('../../e3-data/connection');
const { wrap } = require('../../../utils/http');
const { auth } = require('../../e1-access/auth');

module.exports = (app) => {
  app.get(
    '/api/audit',
    auth('admin'),
    wrap(() => db.prepare('SELECT * FROM audit ORDER BY id DESC LIMIT 100').all()),
  );
  app.get(
    '/api/notes',
    auth(),
    wrap((req) =>
      db.prepare('SELECT * FROM notes WHERE user_id=? ORDER BY id DESC LIMIT 30').all(req.u.id),
    ),
  );
  app.get('/api/file/:n', auth(), (req, res) =>
    res.sendFile(path.resolve(UP, path.basename(req.params.n))),
  );
};
