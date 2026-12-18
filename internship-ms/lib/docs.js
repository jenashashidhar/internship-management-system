// Auto-filled DOCX downloads: offer letter (from templates/offer-letter.docx) and completion certificate.
const JSZip = require('jszip'),
  fs = require('fs'), 
  path = require('path');
const PASS = +process.env.PASSOUT_YEAR || 2028; // passing-out batch year printed on the documents
const x = (s) =>
  String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
const day = (d) =>
  new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
// Paragraph helpers that copy the plain look of the template (default font, no extra spacing).
const para = (t, { b = false, after = 0 } = {}) =>
  `<w:p><w:pPr><w:spacing w:after="${after}" w:line="240" w:lineRule="auto"/></w:pPr>${t ? `<w:r>${b ? '<w:rPr><w:b/></w:rPr>' : ''}<w:t xml:space="preserve">${x(t)}</w:t></w:r>` : ''}</w:p>`;
const clean = (v) =>
  String(v ?? '')
    .replace(/\s+/g, ' ')
    .trim();
// The "To," block: contact person, designation, company, address, contact details.
function addressBlock(c) {
  const place =
    [clean(c.city), clean(c.state)].filter(Boolean).join(', ') +
    (clean(c.pincode) ? (clean(c.city) || clean(c.state) ? ' - ' : '') + clean(c.pincode) : '');
  const lines = [
    [clean(c.contact_person) || 'The Human Resources Manager', true],
    [clean(c.designation)],
    [clean(c.name), true],
    ...clean(c.address)
      .split(/\s*[\n;]\s*/)
      .filter(Boolean)
      .map((l) => [l]),
    [place],
    [
      [clean(c.email) && 'Email: ' + clean(c.email), clean(c.phone) && 'Phone: ' + clean(c.phone)]
        .filter(Boolean)
        .join('   '),
    ],
  ];
  return lines
    .filter((l) => l[0])
    .map((l) => para(l[0], { b: !!l[1] }))
    .join('');
}
async function offerLetter(s, c = {}) {
  const z = await JSZip.loadAsync(
    fs.readFileSync(path.join(__dirname, '..', 'templates', 'offer-letter.docx')),
  );
  const run = (v) =>
    `<w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve"> ${x(v)}</w:t></w:r></w:p>`;
  const co = { ...c, name: c.name || s.company },
    contact = clean(co.contact_person);
  let xml = await z.file('word/document.xml').async('string'),
    subjectDone = false,
    blanks = 0;
  xml = xml.replace(/<w:p[ >][\s\S]*?<\/w:p>/g, (p) => {
    const t = (p.match(/<w:t(?: [^>]*)?>[^<]*/g) || [])
      .map((m) => m.replace(/<[^>]*>/, ''))
      .join('');
    if (t.startsWith('KLE Tech Univ./'))
      return p
        .replace(
          /<w:t>([67])<\/w:t>/g,
          (m, n) => `<w:t>${n === '6' ? (PASS - 1) % 10 : PASS % 10}</w:t>`,
        )
        .replace('>CSE</w:t>', '>' + x(s.dept) + '</w:t>')
        .replace('</w:p>', run(day(s.approved_on)));
    if (t === '' && p.includes('beforeAutospacing') && !p.includes('<w:drawing') && blanks++ < 2)
      return '';
    if (t.includes('Rules and Timelines for BE') || t.startsWith('University Internship Exams'))
      return p
        .replace(/<w:t>7<\/w:t>/, `<w:t>${PASS % 10}</w:t>`)
        .replace(/>([^<]*)2027([^<]*)</g, '>$1' + PASS + '$2<');
    if (t.trim() === 'To,') return p + addressBlock(co) + para('');
    if (t.startsWith('Dear Sir'))
      return para((contact ? 'Dear ' + contact : 'Dear Sir/Madam') + ',', { after: 120 });
    if (t.startsWith('Greetings from') && !subjectDone) {
      subjectDone = true;
      return (
        para(`Subject: Request to permit internship – ${s.name} (USN: ${s.usn}) at ${co.name}`, {
          b: true,
          after: 120,
        }) + p
      );
    }
    if (t.startsWith('Name of the student:')) return p.replace('</w:p>', run(s.name));
    if (t.startsWith('University seat number')) return p.replace('</w:p>', run(s.usn));
    if (t.startsWith('Branch:')) return p.replace('>CSE</w:t>', '>' + x(s.dept) + '</w:t>');
    if (t.startsWith('Internship start date:'))
      return p.replace(
        /<w:r[ >][\s\S]*<\/w:r>/,
        `<w:r><w:t>Internship start date: ${day(s.start_date)}</w:t></w:r>`,
      );
    if (t.startsWith('Internship end date:'))
      return p.replace(
        /<w:r[ >][\s\S]*<\/w:r>/,
        `<w:r><w:t>Internship end date: ${day(s.end_date)}</w:t></w:r>`,
      );
    return p;
  });
  z.file('word/document.xml', xml);
  return z.generateAsync({ type: 'nodebuffer' });
}
async function certificate(s) {
  const P = (t, size = 24, bold = false, align = 'center', after = 240) =>
    `<w:p><w:pPr><w:jc w:val="${align}"/><w:spacing w:after="${after}"/></w:pPr><w:r><w:rPr><w:rFonts w:ascii="Georgia" w:hAnsi="Georgia"/>${bold ? '<w:b/>' : ''}<w:sz w:val="${size}"/></w:rPr><w:t xml:space="preserve">${x(t)}</w:t></w:r></w:p>`;
  const side = (n) => `<w:${n} w:val="double" w:sz="18" w:space="24" w:color="1E1B4B"/>`;
  const body =
    P('KLE TECHNOLOGICAL UNIVERSITY, HUBBALLI', 32, true) +
    P('Department of ' + s.dept, 24, false, 'center', 600) +
    P('CERTIFICATE OF INTERNSHIP COMPLETION', 36, true, 'center', 500) +
    P('This is to certify that') +
    P(s.name, 44, true) +
    P('USN: ' + s.usn) +
    P('BE ' + PASS + ' passing-out batch', 22) +
    P('has successfully completed the internship at') +
    P(s.company, 32, true) +
    P(`from ${day(s.start_date)} to ${day(s.end_date)}`) +
    (s.guide ? P('University Guide: ' + s.guide) : '') +
    P(
      `Certificate No: KLETECH/INT/${PASS}/${s.usn}     Date: ${day(s.approved_on)}`,
      20,
      false,
      'left',
      900,
    ) +
    P(
      'Internship Coordinator                                                        Head of Department',
      22,
      true,
      'left',
    );
  const z = new JSZip();
  z.file(
    '[Content_Types].xml',
    '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
  );
  z.file(
    '_rels/.rels',
    '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
  );
  z.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr><w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/><w:pgMar w:top="1000" w:right="1200" w:bottom="900" w:left="1200"/><w:pgBorders w:offsetFrom="page">${['top', 'left', 'bottom', 'right'].map(side).join('')}</w:pgBorders></w:sectPr></w:body></w:document>`,
  );
  return z.generateAsync({ type: 'nodebuffer' });
}
module.exports = { offerLetter, certificate };
