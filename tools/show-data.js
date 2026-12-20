// Shows what is stored in the database.   npm run db            -> list of tables with row counts
//                                          npm run db -- users   -> rows of one table (first 25)
const { DatabaseSync } = require('node:sqlite'),
  fs = require('fs'),
  path = require('path');
const file = path.resolve(process.env.DB_FILE || 'internship.db');
if (!fs.existsSync(file)) {
  console.log(
    'Database file not found: ' + file + '\nStart the app once (npm start) to create it.',
  );
  process.exit(1);
}
const db = new DatabaseSync(file),
  tables = db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    )
    .all()
    .map((t) => t.name),
  want = process.argv[2];
console.log(
  '\nDatabase file : ' + file + '  (' + Math.round(fs.statSync(file).size / 1024) + ' KB)',
);
if (!want) {
  console.log('Uploaded files: ' + path.resolve(process.env.UPLOAD_DIR || 'uploads') + '\n');
  console.table(
    tables.map((t) => ({ table: t, rows: db.prepare(`SELECT COUNT(*) n FROM "${t}"`).get().n })),
  );
  console.log('Show one table:  npm run db -- <table>   e.g.  npm run db -- student_skills\n');
} else if (!tables.includes(want)) console.log('No such table. Tables: ' + tables.join(', '));
else {
  const rows = db
    .prepare(`SELECT * FROM "${want}" ORDER BY 1 DESC LIMIT 25`)
    .all()
    .map((r) => {
      r = { ...r };
      delete r.hash;
      return r;
    }); // password hashes are never shown
  console.log('Table: ' + want + ' (latest 25 rows)\n');
  console.table(rows);
}
