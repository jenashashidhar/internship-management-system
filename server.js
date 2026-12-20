// Entry point: sets up the database, then connects each route file
const fs = require('fs');
const express = require('express');
const { UP } = require('./config');

fs.mkdirSync(UP, { recursive: true });
require('./engines/e3-data/schema');

const app = express();
app.use(express.json());
app.use(express.static('public'));

require('./engines/e1-access/login.routes')(app);
require('./engines/e1-access/admin.routes')(app);
require('./engines/e4-web/routes/common.routes')(app);
require('./engines/e4-web/routes/dashboard.routes')(app);
require('./engines/e4-web/routes/profile.routes')(app);
require('./engines/e4-web/routes/application.routes')(app);
require('./engines/e4-web/routes/coordinator.routes')(app);
require('./engines/e4-web/routes/placement.routes')(app);
require('./engines/e4-web/routes/documents.routes')(app);
require('./engines/e4-web/routes/hod.routes')(app);
require('./engines/e4-web/routes/progress.routes')(app);

require('./engines/e3-data/seed');

app.use((err, req, res, next) => {
  const message = err.code === 'LIMIT_FILE_SIZE' ? 'File too large (max 5 MB)' : err.message;
  res.status(400).json({ error: message });
});

const port = process.env.PORT || 3000;
app.listen(port, () => console.log('Running on http://localhost:' + port));
