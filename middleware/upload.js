// File upload limits
const { UP } = require('../config');

const multer = require('multer');
const mk = (re, msg) =>
  multer({
    dest: UP + '/',
    limits: { fileSize: 5e6 },
    fileFilter: (req, f, cb) => (re.test(f.originalname) ? cb(null, true) : cb(new Error(msg))),
  });
const upRes = mk(/\.(pdf|docx)$/i, 'Resume must be a PDF or DOCX file (max 5 MB)'),
  up = mk(
    /\.(pdf|docx?|png|jpe?g)$/i,
    'Unsupported file type (allowed: PDF, DOC, DOCX, PNG, JPG; max 5 MB)',
  );

module.exports = { upRes, up };
