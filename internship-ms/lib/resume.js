// Resume reading (PDF + DOCX) and automatic skill extraction.
const fs = require('fs'),
  zlib = require('zlib');

// ---------- text extraction ----------
const decode = (s) =>
  s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
function docxText(buf) {
  // a .docx is a zip archive; read word/document.xml with the built-in zlib
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) throw new Error('This DOCX file is corrupted or not a real Word document');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let i = 0; i < count && buf.readUInt32LE(p) === 0x02014b50; i++) {
    const method = buf.readUInt16LE(p + 10),
      csize = buf.readUInt32LE(p + 20),
      nl = buf.readUInt16LE(p + 28),
      el = buf.readUInt16LE(p + 30),
      cl = buf.readUInt16LE(p + 32),
      off = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nl);
    if (/^word\/(document|header\d*|footer\d*)\.xml$/.test(name) && name === 'word/document.xml') {
      const start = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28),
        raw = buf.subarray(start, start + csize);
      const xml = (method === 8 ? zlib.inflateRawSync(raw) : raw).toString('utf8');
      return decode(
        xml
          .replace(/<\/w:p>|<w:br\/>/g, '\n')
          .replace(/<w:tab\/>/g, ' ')
          .replace(/<[^>]+>/g, ''),
      );
    }
    p += 46 + nl + el + cl;
  }
  throw new Error('This DOCX file has no readable document text');
}
async function pdfText(buf) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs'),
    task = pdfjs.getDocument({
      data: new Uint8Array(buf),
      useSystemFonts: true,
      isEvalSupported: false,
      verbosity: 0,
    });
  let doc;
  try {
    doc = await task.promise;
  } catch (e) {
    task.destroy().catch(() => {});
    throw new Error(
      e && e.name === 'PasswordException'
        ? 'This PDF is password-protected'
        : 'This PDF could not be read (it may be corrupted)',
    );
  }
  try {
    let out = '';
    for (let i = 1; i <= Math.min(doc.numPages, 10); i++) {
      const pg = await doc.getPage(i),
        tc = await pg.getTextContent();
      for (const it of tc.items) out += it.str + (it.hasEOL ? '\n' : ' ');
      out += '\n';
    }
    return out;
  } catch {
    throw new Error('This PDF could not be read (it may be corrupted)');
  } finally {
    task.destroy().catch(() => {});
  }
}
// the real content is checked (not just the file extension)
async function readResume(file) {
  let buf;
  try {
    buf = fs.readFileSync(file);
  } catch {
    throw new Error('The resume file was not found. Please upload it again');
  }
  if (buf.subarray(0, 5).toString('latin1') === '%PDF-')
    return { kind: 'pdf', text: await pdfText(buf) };
  if (buf[0] === 0x50 && buf[1] === 0x4b) return { kind: 'docx', text: docxText(buf) };
  throw new Error('The file content is not a valid PDF or DOCX document');
}

// ---------- skill catalog ("Canonical|alias|alias"; a trailing ? marks a word that is also normal English) ----------
const CATALOG = `Python|python3;Java;JavaScript|js|ecmascript|es6;TypeScript;C++|cpp;C#|csharp;C?;PHP;Ruby?;Go?|golang;Rust?;Kotlin;Swift?;Scala;R?;MATLAB;Dart?;Perl;Bash|shell scripting;PowerShell;SQL;PL/SQL|plsql;HTML|html5;CSS|css3;Sass|scss;Assembly language|assembly;VHDL;Verilog;Objective-C;Lua;Haskell;Julia;
React|react.js|reactjs;Angular|angularjs;Vue.js|vuejs|vue;Next.js|nextjs;Nuxt.js;Svelte;Redux;jQuery;Bootstrap;Tailwind CSS|tailwind;Material UI;Webpack;Vite;Flutter;React Native;Ionic;
Node.js|nodejs|node js;Express.js|expressjs|Express?;Django;Flask;FastAPI;Spring Boot|springboot;Spring?;Hibernate;ASP.NET;.NET|dotnet;Laravel;Ruby on Rails;NestJS;GraphQL;REST API|REST APIs|RESTful|RESTful APIs;gRPC;Microservices;WebSocket|websockets;AJAX;
MySQL;PostgreSQL|postgres;SQLite;MongoDB;Oracle;SQL Server|mssql;Redis;Cassandra;DynamoDB;Firebase;Elasticsearch;MariaDB;Neo4j;Supabase;NoSQL;DBMS;
AWS|amazon web services;Azure;GCP|google cloud;Docker;Kubernetes|k8s;Jenkins;Git;GitHub;GitLab;Bitbucket;CI/CD|cicd;Terraform;Ansible;Linux;Unix;Nginx;Apache;Heroku;Vercel;Netlify;Prometheus;Grafana;Helm;
Machine Learning;Deep Learning;NLP|natural language processing;Computer Vision;TensorFlow;PyTorch;Keras;scikit-learn|sklearn|scikit learn;Pandas;NumPy;SciPy;Matplotlib;Seaborn;OpenCV;Hugging Face;LangChain;Data Analysis|data analytics;Data Visualization;Power BI|powerbi;Tableau;Excel?|ms excel|microsoft excel;Apache Spark|pyspark|Spark?;Hadoop;Hive;Kafka|apache kafka;Airflow;ETL;Big Data;Statistics;Jupyter;XGBoost;Generative AI|genai|llm|llms;Data Structures|dsa;Algorithms;
Android;iOS;Android Studio;Xcode;Selenium;JUnit;PyTest;Jest;Cypress;Postman;Swagger;JIRA;Agile;Scrum;Figma;Adobe XD;Photoshop;VS Code|vscode;IntelliJ;Eclipse;Maven;Gradle;npm;
OOP|oops|object oriented programming|object-oriented programming;Operating Systems;Computer Networks;System Design;Design Patterns;Multithreading;
Arduino;Raspberry Pi;Embedded C;Embedded Systems;IoT|internet of things;Microcontrollers|microcontroller;FPGA;PCB Design;Simulink;LabVIEW;PLC;SCADA;AutoCAD;SolidWorks;CATIA;ANSYS;Creo;Fusion 360;CAD;CAM?;CNC;3D Printing;Robotics;ROS|ros2;Gazebo;Control Systems;Signal Processing|dsp;VLSI;Cadence;Proteus;Multisim;Power Systems;RTOS;MQTT;CFD;FEA|finite element analysis;Six Sigma;Unity?;MS Office|microsoft office`;
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\\/]/g, '\\$&');
const ENT = [];
for (const e of CATALOG.replace(/\n/g, '').split(';').filter(Boolean)) {
  const [c, ...al] = e.split('|'),
    name = c.replace('?', ''),
    forms = [c, ...al];
  for (const amb of [false, true]) {
    const f = forms.filter((x) => x.endsWith('?') === amb).map((x) => esc(x.replace('?', '')));
    if (f.length)
      ENT.push({
        name,
        amb,
        re: new RegExp(
          `(?<![A-Za-z0-9_+#])(?<!\\w\\.)(?:${f.join('|')})(?![A-Za-z0-9_+#]|\\.[A-Za-z0-9])`,
          amb ? 'g' : 'gi',
        ),
      });
  }
}
const CTX =
  /skill|language|technolog|framework|tool|proficien|stack|expertise|familiar|database|librar|platform|cloud|devops|software/i;
function extractSkills(text) {
  const found = new Map();
  let base = 0;
  for (const line of String(text || '').split(/\r?\n/)) {
    const hits = [];
    for (const e of ENT) {
      if (e.amb) continue;
      e.re.lastIndex = 0;
      const m = e.re.exec(line);
      if (m) hits.push([e.name, base + m.index]);
    }
    if (hits.length || CTX.test(line))
      for (const e of ENT) {
        if (!e.amb) continue;
        e.re.lastIndex = 0;
        const m = e.re.exec(line);
        if (m) hits.push([e.name, base + m.index]);
      }
    for (const [n, i] of hits) if (!found.has(n)) found.set(n, i);
    base += line.length + 1;
  }
  return [...found].sort((a, b) => a[1] - b[1]).map((x) => x[0]);
}
module.exports = { readResume, extractSkills, docxText, pdfText };
