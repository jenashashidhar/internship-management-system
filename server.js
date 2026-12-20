const docs=require('./lib/docs');
const express=require('express'),{DatabaseSync}=require('node:sqlite'),bcrypt=require('bcryptjs'),jwt=require('jsonwebtoken'),multer=require('multer'),path=require('path'),fs=require('fs'),{readResume,extractSkills}=require('./lib/resume');
const SECRET=process.env.JWT_SECRET||'change-me-in-production',raw=new DatabaseSync(process.env.DB_FILE||'internship.db');
const nul=a=>a.map(x=>x===undefined?null:x);
const db={exec:q=>raw.exec(q),prepare:q=>{const st=raw.prepare(q);return{get:(...a)=>st.get(...nul(a)),all:(...a)=>st.all(...nul(a)),run:(...a)=>st.run(...nul(a))}}};
const UP=process.env.UPLOAD_DIR||'uploads';fs.mkdirSync(UP,{recursive:true});
const mk=(re,msg)=>multer({dest:UP+'/',limits:{fileSize:5e6},fileFilter:(q,f,cb)=>re.test(f.originalname)?cb(null,true):cb(new Error(msg))});
// the real content must match the file type (magic bytes), not just the extension
const sniff=b=>b.subarray(0,5).toString('latin1')==='%PDF-'?'pdf':(b[0]===0x50&&b[1]===0x4b)?'docx':(b[0]===0xd0&&b[1]===0xcf&&b[2]===0x11&&b[3]===0xe0)?'doc':(b[0]===0x89&&b.subarray(1,4).toString('latin1')==='PNG')?'png':(b[0]===0xff&&b[1]===0xd8&&b[2]===0xff)?'jpg':null;
const EXTKIND={pdf:'pdf',docx:'docx',doc:'doc',png:'png',jpg:'jpg',jpeg:'jpg'};
const checkUpload=(req,res,next)=>{const f=req.file;if(!f)return next();let k=null;
  try{const fd=fs.openSync(f.path,'r'),b=Buffer.alloc(8);fs.readSync(fd,b,0,8,0);fs.closeSync(fd);k=sniff(b)}catch{}
  if(k&&k===EXTKIND[path.extname(f.originalname).slice(1).toLowerCase()])return next();
  fs.unlink(f.path,()=>{});res.status(400).json({error:'The file content does not match its type. Upload a real PDF, DOC, DOCX, PNG or JPG file.'})};
const upRes=mk(/\.(pdf|docx)$/i,'Resume must be a PDF or DOCX file (max 5 MB)'),up=mk(/\.(pdf|docx?|png|jpe?g)$/i,'Unsupported file type (allowed: PDF, DOC, DOCX, PNG, JPG; max 5 MB)');
const helmet=require('helmet'),rateLimit=require('express-rate-limit');
const app=express();
app.use(helmet({contentSecurityPolicy:{useDefaults:true,directives:{scriptSrc:["'self'","'unsafe-inline'"],scriptSrcAttr:["'unsafe-inline'"],styleSrc:["'self'","'unsafe-inline'"],upgradeInsecureRequests:null}}})); // security headers (the page uses inline script/style)
app.use(express.json({limit:'100kb'}));app.use(express.static(path.join(__dirname,'public')));
// brute-force protection: LOGIN_MAX failed attempts per 15 minutes, counted per IP + email (successful logins are not counted)
const loginLimiter=rateLimit({windowMs:15*60*1000,limit:+process.env.LOGIN_MAX||10,skipSuccessfulRequests:true,standardHeaders:true,legacyHeaders:false,
  keyGenerator:(q)=>(q.ip||'')+'|'+String(q.body?.email||'').trim().toLowerCase(),validate:{keyGeneratorIpFallback:false},
  message:{error:'Too many failed login attempts. Please try again after 15 minutes.'}});
db.exec('PRAGMA foreign_keys=ON');
db.exec(`
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,name TEXT,email TEXT UNIQUE NOT NULL,hash TEXT NOT NULL,role TEXT NOT NULL,dept TEXT,active INTEGER DEFAULT 1,status_reason TEXT,status_changed_at TEXT,status_changed_by INTEGER);
CREATE TABLE IF NOT EXISTS students(user_id INTEGER PRIMARY KEY REFERENCES users(id),usn TEXT,cgpa REAL DEFAULT 0,skills TEXT DEFAULT '',resume TEXT,placed INTEGER DEFAULT 0,company TEXT,gives_internship INTEGER,guide_id INTEGER,stage TEXT DEFAULT 'Not Started',grade TEXT,evaluation TEXT);
CREATE TABLE IF NOT EXISTS opps(id INTEGER PRIMARY KEY,company TEXT,role TEXT,description TEXT,skills TEXT,min_cgpa REAL DEFAULT 0,duration TEXT,stipend TEXT,location TEXT,mode TEXT,positions INTEGER,deadline TEXT,status TEXT DEFAULT 'Open',external INTEGER DEFAULT 0,submitted_by INTEGER,website TEXT,contact TEXT,mentor TEXT,doc TEXT);
CREATE TABLE IF NOT EXISTS apps(id INTEGER PRIMARY KEY,student_id INTEGER REFERENCES users(id),opp_id INTEGER REFERENCES opps(id),status TEXT DEFAULT 'Applied',reason TEXT,hod TEXT DEFAULT 'Pending',hod_reason TEXT,UNIQUE(student_id,opp_id));
CREATE TABLE IF NOT EXISTS progress(id INTEGER PRIMARY KEY,student_id INTEGER,text TEXT,file TEXT,at TEXT DEFAULT CURRENT_TIMESTAMP,feedback TEXT,mentor TEXT);
CREATE TABLE IF NOT EXISTS notes(id INTEGER PRIMARY KEY,user_id INTEGER,msg TEXT,at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY,user TEXT,action TEXT,target TEXT,prev TEXT,new TEXT,at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS ix_apps_student ON apps(student_id);CREATE INDEX IF NOT EXISTS ix_apps_status ON apps(status);
CREATE TABLE IF NOT EXISTS sessions(id INTEGER PRIMARY KEY,user_id INTEGER REFERENCES users(id),login_time TEXT DEFAULT CURRENT_TIMESTAMP,expires_at TEXT,status TEXT DEFAULT 'active');
CREATE TABLE IF NOT EXISTS companies(id INTEGER PRIMARY KEY,name TEXT UNIQUE NOT NULL COLLATE NOCASE,address TEXT,city TEXT,state TEXT,pincode TEXT,contact_person TEXT,designation TEXT,email TEXT,phone TEXT,website TEXT,updated_at TEXT,updated_by INTEGER);
CREATE TABLE IF NOT EXISTS departments(id INTEGER PRIMARY KEY,name TEXT UNIQUE NOT NULL);
CREATE TABLE IF NOT EXISTS roles(id INTEGER PRIMARY KEY,name TEXT UNIQUE NOT NULL,label TEXT NOT NULL,description TEXT,permissions TEXT DEFAULT '',is_system INTEGER DEFAULT 0,created_by INTEGER,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS student_skills(id INTEGER PRIMARY KEY,student_id INTEGER NOT NULL REFERENCES users(id),name TEXT NOT NULL COLLATE NOCASE,source TEXT NOT NULL DEFAULT 'manual',created_at TEXT DEFAULT CURRENT_TIMESTAMP,UNIQUE(student_id,name));
CREATE TABLE IF NOT EXISTS status_history(id INTEGER PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id),prev_status TEXT,new_status TEXT,reason TEXT NOT NULL,admin_id INTEGER,at TEXT DEFAULT CURRENT_TIMESTAMP);`);
const addCol=(t,c,d)=>{try{db.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${d}`)}catch{}};
addCol('progress','rating','INTEGER');['batch','start_date','end_date','approved_on'].forEach(c=>addCol('students',c,'TEXT'));addCol('users','status_reason','TEXT');addCol('users','status_changed_at','TEXT');addCol('users','status_changed_by','INTEGER');addCol('audit','reason','TEXT');
const DEPTS=['CSE','EC','Mechanical','Robotics','EE'],SYS=[['admin','Administrator'],['student','Student'],['coordinator','Internship Coordinator'],['placement','Placement Officer'],['faculty','Faculty Guide'],['hod','Head of Department']];
const PERMS={view_students:'View student list',view_applications:'View all applications',view_opportunities:'View official opportunities'};
DEPTS.forEach(d=>db.prepare('INSERT OR IGNORE INTO departments(name) VALUES(?)').run(d));
SYS.forEach(([r,l])=>db.prepare('INSERT OR IGNORE INTO roles(name,label,is_system) VALUES(?,?,1)').run(r,l));
// databases created before custom roles existed have a fixed CHECK on users.role: rebuild the table once, keeping all rows and ids
if(/CHECK\s*\(\s*role\s+IN/i.test(db.prepare("SELECT sql FROM sqlite_master WHERE name='users'").get().sql)){db.exec('PRAGMA foreign_keys=OFF');db.exec('BEGIN');
  try{db.exec("CREATE TABLE users_new(id INTEGER PRIMARY KEY,name TEXT,email TEXT UNIQUE NOT NULL,hash TEXT NOT NULL,role TEXT NOT NULL,dept TEXT,active INTEGER DEFAULT 1,status_reason TEXT,status_changed_at TEXT,status_changed_by INTEGER)");
  db.exec("INSERT INTO users_new(id,name,email,hash,role,dept,active,status_reason,status_changed_at,status_changed_by) SELECT id,name,email,hash,role,dept,active,status_reason,status_changed_at,status_changed_by FROM users");
  db.exec('DROP TABLE users');db.exec('ALTER TABLE users_new RENAME TO users');db.exec('COMMIT')}catch(e){db.exec('ROLLBACK');throw e}db.exec('PRAGMA foreign_keys=ON')}

// ---------- helpers ----------
const bad=(m,c=400)=>{throw Object.assign(new Error(m),{code:c})};
const wrap=f=>async(q,s)=>{try{s.json(await f(q,s)??{ok:1})}catch(e){s.status(Number.isInteger(e.code)?e.code:400).json({error:e.message})}};
const n=(sql,...a)=>db.prepare(sql).get(...a).n;
const log=(u,action,target,prev,nw,reason)=>db.prepare('INSERT INTO audit(user,action,target,prev,new,reason) VALUES(?,?,?,?,?,?)').run(u.name+' ('+u.role+')',action,target,String(prev??''),String(nw??''),reason||null);
const note=(id,msg)=>db.prepare('INSERT INTO notes(user_id,msg) VALUES(?,?)').run(id,msg);
const noteRole=(role,msg)=>db.prepare('SELECT id FROM users WHERE role=? AND active=1').all(role).forEach(r=>note(r.id,msg));
const noteHod=(dept,msg)=>db.prepare("SELECT id FROM users WHERE role='hod' AND active=1 AND dept=?").all(dept).forEach(r=>note(r.id,msg));
const DALIAS={cse:'CSE','computer science':'CSE','computer science and engineering':'CSE',ec:'EC',ece:'EC',electronics:'EC','electronics and communication':'EC',mech:'Mechanical',mechanical:'Mechanical',robotics:'Robotics','robotics and automation':'Robotics',ee:'EE',eee:'EE',electrical:'EE','electrical and electronics':'EE'};
const normDept=d=>{const k=String(d??'').trim().toLowerCase();return DALIAS[k]||DEPTS.find(x=>x.toLowerCase()===k)||null};
const roleRow=r=>db.prepare('SELECT * FROM roles WHERE name=?').get(r),rolePerms=r=>(roleRow(r)?.permissions||'').split(',').filter(Boolean);
const needsDept=r=>r==='student'||r==='hod';
const hodDept=q=>{if(!q.u.dept){log(q.u,'Access denied','HOD without a department','','403');bad('No department is assigned to your account. Please contact the administrator.',403)}return q.u.dept}; // department always comes from the logged-in account, never from the request
const nm=id=>db.prepare('SELECT name FROM users WHERE id=?').get(id)?.name;
const stu=id=>db.prepare('SELECT * FROM students WHERE user_id=?').get(id);
const auth=(...roles)=>(q,s,next)=>{let u,t;try{t=jwt.verify((q.headers.authorization||'').slice(7)||q.query.t,SECRET);
  u=db.prepare('SELECT id,name,email,role,dept,active FROM users WHERE id=?').get(t.id);
  const se=t.sid&&db.prepare("SELECT 1 FROM sessions WHERE id=? AND user_id=? AND status='active' AND expires_at>datetime('now')").get(t.sid,t.id); // FR5 session validation
  if(!u||!u.active||!se)throw 0}catch{return s.status(401).json({error:'Please log in'})}
  if(roles.length&&!roles.includes(u.role)&&!roles.some(r=>r.startsWith('perm:')&&rolePerms(u.role).includes(r.slice(5)))){log(u,'Access denied',q.method+' '+q.path,'','403');return s.status(403).json({error:'Forbidden for your role'})} // FR7
  q.u=u;q.sid=t.sid;next()};
// skill matching (Gate 1): Match % = matched / required x 100, set intersection, deterministic
const set=x=>new Set((x||'').split(',').map(v=>v.trim().toLowerCase()).filter(Boolean));
const list=x=>[...new Map((x||'').split(',').map(v=>v.trim()).filter(Boolean).map(v=>[v.toLowerCase(),v])).values()];
const match=(sk,req)=>{const S=set(sk),R=list(req),has=x=>S.has(x.toLowerCase()),m=R.filter(has);return{matched:m,missing:R.filter(x=>!has(x)),pct:R.length?Math.round(m.length/R.length*100):0}};
const syncSkills=uid=>db.prepare('UPDATE students SET skills=? WHERE user_id=?').run(db.prepare('SELECT name FROM student_skills WHERE student_id=? ORDER BY id').all(uid).map(x=>x.name).join(','),uid);
const addSkills=(uid,names,src)=>{const added=[],duplicates=[];for(const nme of names){try{db.prepare('INSERT INTO student_skills(student_id,name,source) VALUES(?,?,?)').run(uid,nme,src);added.push(nme)}catch{duplicates.push(nme)}}syncSkills(uid);return{added,duplicates}};
const parseSkills=x=>{const out=[],rejected=[],seen=new Set();for(let k of Array.isArray(x)?x:String(x??'').split(/[,;\n]/)){k=String(k).trim().replace(/\s+/g,' ');if(!k)continue;if(k.length>40||!/^[A-Za-z0-9][A-Za-z0-9 +#.\-\/()&]*$/.test(k)){rejected.push(k);continue}if(!seen.has(k.toLowerCase())){seen.add(k.toLowerCase());out.push(k)}}return{list:out,rejected}};
const APPQ="SELECT a.*,o.company,o.role,o.external,o.skills req,u.name student,u.dept dept,s.skills sskills,s.usn,s.cgpa FROM apps a JOIN opps o ON o.id=a.opp_id JOIN students s ON s.user_id=a.student_id JOIN users u ON u.id=a.student_id ";
const withM=rows=>rows.map(x=>({...x,...match(x.sskills,x.req)}));

// ---------- E1: auth & users ----------
app.post('/api/login',loginLimiter,wrap(q=>{const em=(q.body.email||'').trim().toLowerCase(),u=db.prepare('SELECT * FROM users WHERE email=?').get(em);
  if(!u||!bcrypt.compareSync(q.body.password||'',u.hash)){log({name:em||'unknown',role:'-'},'Login failed',em,'','denied');bad('Invalid email or password',401)}
  if(!u.active){log(u,'Login blocked',u.email,'','inactive');bad('Your account is inactive.'+(u.status_reason?' Reason: '+u.status_reason+'.':'')+' Please contact the administrator.',403)}
  const rr=roleRow(u.role);if(!rr)bad('Your role is no longer available. Please contact the administrator.',403);
  const sid=db.prepare("INSERT INTO sessions(user_id,expires_at) VALUES(?,datetime('now','+2 hours'))").run(u.id).lastInsertRowid;log(u,'Login',u.email,'','Session created');
  return{token:jwt.sign({id:u.id,sid},SECRET,{expiresIn:'2h'}),user:{id:u.id,name:u.name,role:u.role,dept:u.dept,label:rr.label,perms:rolePerms(u.role)}}})); // role comes from the account, never from the login form
app.post('/api/logout',auth(),wrap(q=>{db.prepare("UPDATE sessions SET status='ended' WHERE id=?").run(q.sid);log(q.u,'Logout',q.u.email,'active','ended')}));
app.get('/api/departments',wrap(()=>db.prepare('SELECT name FROM departments ORDER BY id').all().map(d=>d.name)));

// ---------- admin: users, roles, status history ----------
const USERQ="SELECT u.id,u.name,u.email,u.role,u.dept,u.active,u.status_reason,u.status_changed_at,(SELECT a.name FROM users a WHERE a.id=u.status_changed_by) status_changed_by,s.usn FROM users u LEFT JOIN students s ON s.user_id=u.id ";
const PWMSG='Password must be at least 8 characters and include a letter and a number',pwOk=p=>typeof p==='string'&&p.length>=8&&p.length<=72&&/[A-Za-z]/.test(p)&&/\d/.test(p); // bcrypt only reads the first 72 bytes
const EMAILRE=/^\S+@\S+\.\S+$/;
app.get('/api/users',auth('admin'),wrap(()=>db.prepare(USERQ+'ORDER BY u.id').all()));
app.get('/api/users/:id',auth('admin'),wrap(q=>{const u=db.prepare(USERQ+'WHERE u.id=?').get(q.params.id);if(!u)bad('No user',404);
  return{...u,history:db.prepare('SELECT h.*,(SELECT a.name FROM users a WHERE a.id=h.admin_id) admin FROM status_history h WHERE h.user_id=? ORDER BY h.id DESC').all(u.id)}}));
app.post('/api/users',auth('admin'),wrap(q=>{const b=q.body,name=(b.name||'').trim(),email=(b.email||'').trim().toLowerCase(),role=b.role,usn=(b.usn||'').trim().toUpperCase(),dept=b.dept?normDept(b.dept):null;
  if(!name||!EMAILRE.test(email))bad('Name and a valid email are required');if(!pwOk(b.password))bad(PWMSG);
  if(!roleRow(role))bad('Unknown role');if(b.dept&&!dept)bad('Unknown department');if(needsDept(role)&&!dept)bad('Department is required for this role');
  if(role==='student'&&!usn)bad('USN is required for students');if(role==='student'&&db.prepare('SELECT 1 FROM students WHERE usn=?').get(usn))bad('This USN is already registered');
  if(db.prepare('SELECT 1 FROM users WHERE email=?').get(email))bad('This email is already registered');
  const id=db.prepare('INSERT INTO users(name,email,hash,role,dept) VALUES(?,?,?,?,?)').run(name,email,bcrypt.hashSync(b.password,10),role,dept).lastInsertRowid;
  if(role==='student')db.prepare('INSERT INTO students(user_id,usn) VALUES(?,?)').run(id,usn);log(q.u,'User created',email,'',role)}));
app.patch('/api/users/:id',auth('admin'),wrap(q=>{const o=db.prepare('SELECT * FROM users WHERE id=?').get(q.params.id);if(!o)bad('No user',404);const b=q.body;
  if(b.active!==undefined&&b.active!==null){const nv=b.active?1:0,reason=(b.reason||'').trim(); // status change needs a reason
    if(nv===o.active)bad('This user is already '+(nv?'active':'inactive'));if(!reason)bad('A reason is required to change the account status');if(reason.length>300)bad('Reason is too long (max 300 characters)');
    if(!nv&&o.id===q.u.id)bad('You cannot deactivate your own account');if(!nv&&o.role==='admin'&&n("SELECT COUNT(*) n FROM users WHERE role='admin' AND active=1")<=1)bad('The last active administrator cannot be deactivated');
    db.prepare('UPDATE users SET active=?,status_reason=?,status_changed_at=CURRENT_TIMESTAMP,status_changed_by=? WHERE id=?').run(nv,reason,q.u.id,o.id);
    db.prepare('INSERT INTO status_history(user_id,prev_status,new_status,reason,admin_id) VALUES(?,?,?,?,?)').run(o.id,o.active?'Active':'Inactive',nv?'Active':'Inactive',reason,q.u.id);
    if(!nv)db.prepare("UPDATE sessions SET status='ended' WHERE user_id=? AND status='active'").run(o.id);
    log(q.u,'Account status',o.email,o.active?'Active':'Inactive',nv?'Active':'Inactive',reason)}
  const edit=['name','email','role','dept','usn','password'].some(k=>b[k]!==undefined);if(!edit)return;
  let name=o.name,email=o.email,role=o.role,dept=o.dept;
  if(b.name!==undefined){name=String(b.name).trim();if(!name)bad('Name cannot be empty')}
  if(b.email!==undefined){email=String(b.email).trim().toLowerCase();if(!EMAILRE.test(email))bad('Enter a valid email');if(email!==o.email&&db.prepare('SELECT 1 FROM users WHERE email=?').get(email))bad('This email is already registered')}
  if(b.role!==undefined&&b.role!==o.role){if(!roleRow(b.role))bad('Unknown role');if(o.id===q.u.id)bad('You cannot change your own role');role=b.role}
  if(b.dept!==undefined){dept=b.dept?normDept(b.dept):null;if(b.dept&&!dept)bad('Unknown department')}
  if(needsDept(role)&&!dept)bad('Department is required for this role');if(b.password&&!pwOk(b.password))bad(PWMSG);
  if(role==='student'){const cur=stu(o.id),usn=b.usn!==undefined?String(b.usn).trim().toUpperCase():cur?.usn;if(!usn)bad('USN is required for students');
    if(db.prepare('SELECT 1 FROM students WHERE usn=? AND user_id<>?').get(usn,o.id))bad('This USN is already registered');
    if(cur)db.prepare('UPDATE students SET usn=? WHERE user_id=?').run(usn,o.id);else db.prepare('INSERT INTO students(user_id,usn) VALUES(?,?)').run(o.id,usn)}
  db.prepare('UPDATE users SET name=?,email=?,role=?,dept=? WHERE id=?').run(name,email,role,dept,o.id);if(b.password)db.prepare('UPDATE users SET hash=? WHERE id=?').run(bcrypt.hashSync(String(b.password),10),o.id);
  if(role!==o.role){log(q.u,'Role changed',o.email,o.role,role);db.prepare("UPDATE sessions SET status='ended' WHERE user_id=? AND status='active'").run(o.id)}
  if(dept!==o.dept)log(q.u,'Department changed',o.email,o.dept,dept);if(name!==o.name||email!==o.email||b.password)log(q.u,'User details edited',o.email,'','')}));
app.get('/api/roles',auth('admin'),wrap(()=>({roles:db.prepare('SELECT r.*,(SELECT COUNT(*) FROM users u WHERE u.role=r.name) users FROM roles r ORDER BY r.is_system DESC,r.id').all(),permissions:PERMS})));
const roleInput=b=>{const label=String(b.label||'').trim(),perms=[...new Set([].concat(b.permissions||[]))];if(label.length<3||label.length>40)bad('Role name must be 3 to 40 characters');
  if(perms.some(p=>!PERMS[p]))bad('Unknown permission');return{label,description:String(b.description||'').trim().slice(0,200),permissions:perms.join(',')}};
app.post('/api/roles',auth('admin'),wrap(q=>{const name=String(q.body.name||'').trim().toLowerCase();if(!/^[a-z][a-z0-9_]{2,29}$/.test(name))bad('Role key must be 3-30 characters: lowercase letters, numbers and underscore, starting with a letter');
  if(roleRow(name))bad('A role with this key already exists');const r=roleInput(q.body);
  db.prepare('INSERT INTO roles(name,label,description,permissions,is_system,created_by) VALUES(?,?,?,?,0,?)').run(name,r.label,r.description,r.permissions,q.u.id);log(q.u,'Role created',name,'',r.permissions||'no permissions')}));
app.patch('/api/roles/:id',auth('admin'),wrap(q=>{const o=db.prepare('SELECT * FROM roles WHERE id=?').get(q.params.id);if(!o)bad('No role',404);if(o.is_system)bad('Built-in roles cannot be modified');const r=roleInput(q.body);
  db.prepare('UPDATE roles SET label=?,description=?,permissions=? WHERE id=?').run(r.label,r.description,r.permissions,o.id);log(q.u,'Role updated',o.name,o.permissions,r.permissions)}));
app.delete('/api/roles/:id',auth('admin'),wrap(q=>{const o=db.prepare('SELECT * FROM roles WHERE id=?').get(q.params.id);if(!o)bad('No role',404);if(o.is_system)bad('Built-in roles cannot be deleted');
  if(n('SELECT COUNT(*) n FROM users WHERE role=?',o.name))bad('This role is assigned to users. Reassign them first.');db.prepare('DELETE FROM roles WHERE id=?').run(o.id);log(q.u,'Role deleted',o.name,'','')}));
app.get('/api/audit',auth('admin'),wrap(()=>db.prepare('SELECT * FROM audit ORDER BY id DESC LIMIT 100').all()));
app.get('/api/notes',auth(),wrap(q=>db.prepare('SELECT * FROM notes WHERE user_id=? ORDER BY id DESC LIMIT 30').all(q.u.id)));
// a file can only be opened by its owner, the owner's guide / HOD, or a coordinator / admin
const fileOwner=f=>{const r=db.prepare('SELECT user_id id FROM students WHERE resume=?').get(f)||db.prepare('SELECT student_id id FROM progress WHERE file=?').get(f)||db.prepare('SELECT submitted_by id FROM opps WHERE doc=?').get(f);return r?.id};
app.get('/api/file/:n',auth(),(q,s)=>{const f=path.basename(q.params.n),oid=fileOwner(f),u=q.u;let allow=false;
  if(oid){if(u.role==='admin'||u.role==='coordinator'||u.id===oid)allow=true;
    else if(u.role==='faculty')allow=!!db.prepare('SELECT 1 FROM students WHERE user_id=? AND guide_id=?').get(oid,u.id);
    else if(u.role==='hod')allow=!!u.dept&&!!db.prepare('SELECT 1 FROM users WHERE id=? AND dept=?').get(oid,u.dept)}
  if(!allow){log(u,'Access denied','File '+f,'','403');return s.status(403).json({error:'You do not have access to this file'})}
  const full=path.resolve(UP,f);if(!fs.existsSync(full))return s.status(404).json({error:'File not found'});s.sendFile(full)});

// ---------- dashboards ----------
app.get('/api/dash',auth(),wrap(q=>{const id=q.u.id,dp=q.u.role==='hod'?hodDept(q):null;
  const SC=(x='',...a)=>n('SELECT COUNT(*) n FROM students s JOIN users u ON u.id=s.user_id WHERE 1=1'+(dp?' AND u.dept=?':'')+x,...(dp?[dp]:[]),...a);
  const AC=(x='')=>n('SELECT COUNT(*) n FROM apps a JOIN opps o ON o.id=a.opp_id JOIN users u ON u.id=a.student_id WHERE 1=1'+(dp?' AND u.dept=?':'')+x,...(dp?[dp]:[]));
  const T=SC(),P=SC(' AND s.placed=1'),W=SC(" AND s.stage='Not Started'"),ext=s=>AC(' AND o.external=1 AND a.status IN('+s+')'),waiting=AC(" AND a.status='Selected' AND a.hod='Pending'");
  const D={student:()=>({}),
  admin:()=>({'Total users':n('SELECT COUNT(*) n FROM users'),Active:n('SELECT COUNT(*) n FROM users WHERE active=1'),Inactive:n('SELECT COUNT(*) n FROM users WHERE active=0'),...Object.fromEntries(db.prepare('SELECT role,COUNT(*) n FROM users GROUP BY role').all().map(x=>['Role: '+x.role,x.n]))}),
  coordinator:()=>({'Total students':T,'Without internship':W,'Pending company verifications':ext("'Applied','Under Review'"),'Pending applications':AC(" AND o.external=0 AND a.status IN('Applied','Under Review')"),'Approved companies':ext("'Selected','Internship Confirmed'"),'Rejected companies':ext("'Rejected'"),'Awaiting HOD':waiting,'Finalized internships':T-W}),
  placement:()=>({'Total students':T,Placed:P,'Not placed':T-P,'Companies providing internship':SC(' AND s.placed=1 AND s.gives_internship=1'),'Companies not providing':SC(' AND s.placed=1 AND s.gives_internship=0'),'Need another internship':SC(" AND s.placed=1 AND s.gives_internship=0 AND s.stage='Not Started'")}),
  hod:()=>({Department:dp,'Total students':T,Placed:P,'Without internship':W,'Pending HOD approvals':waiting,'Rejected cases':AC(" AND a.status='Rejected'"),'Completed internships':SC(" AND s.stage='Completed'"),'Pending company verification':ext("'Applied','Under Review'")}),
  faculty:()=>({'Assigned students':n('SELECT COUNT(*) n FROM students WHERE guide_id=?',id),'Pending reviews':n('SELECT COUNT(*) n FROM progress p JOIN students s ON s.user_id=p.student_id WHERE s.guide_id=? AND p.feedback IS NULL',id),'Completed':n("SELECT COUNT(*) n FROM students WHERE guide_id=? AND stage='Completed'",id)})};
  return(D[q.u.role]||(()=>({})))()}));

// ---------- E3: student (profile, matching, apply) ----------
app.get('/api/profile',auth('student'),wrap(q=>{const s=stu(q.u.id);return{...s,name:q.u.name,dept:q.u.dept,guide:s.guide_id?{name:nm(s.guide_id)}:null,skill_list:db.prepare('SELECT id,name,source FROM student_skills WHERE student_id=? ORDER BY id').all(q.u.id)}}));
app.put('/api/profile',auth('student'),upRes.single('resume'),wrap(async q=>{const s=stu(q.u.id),b=q.body;
  try{const cg=b.cgpa===undefined||b.cgpa===''?s.cgpa:+b.cgpa;if(!(cg>=0&&cg<=10))bad('CGPA must be a number between 0 and 10');
    let found=[];if(q.file){try{found=extractSkills((await readResume(path.join(UP,q.file.filename))).text)}catch(e){bad(e.message,422)}} // unreadable / fake files are rejected before anything is saved
    db.prepare('UPDATE students SET cgpa=? WHERE user_id=?').run(cg,q.u.id);
    if(b.skills!==undefined){db.prepare('DELETE FROM student_skills WHERE student_id=?').run(q.u.id);addSkills(q.u.id,parseSkills(b.skills).list,'manual')}
    let extraction=null;if(q.file){if(s.resume)fs.unlink(path.join(UP,path.basename(s.resume)),()=>{});db.prepare('UPDATE students SET resume=? WHERE user_id=?').run(q.file.filename,q.u.id);
      const r=addSkills(q.u.id,found,'resume');extraction={found,added:r.added,already_present:r.duplicates,warning:found.length?null:'No recognisable skills were found in this resume. You can add your skills manually.'}}
    syncSkills(q.u.id);log(q.u,'Profile updated',q.u.name,'','');return{ok:1,extraction}
  }catch(e){if(q.file)fs.unlink(path.join(UP,q.file.filename),()=>{});throw e}}));
const SK=auth('student');
app.get('/api/skills',SK,wrap(q=>({skills:db.prepare('SELECT id,name,source,created_at FROM student_skills WHERE student_id=? ORDER BY id').all(q.u.id),resume:stu(q.u.id).resume})));
app.post('/api/skills',SK,wrap(q=>{const p=parseSkills(q.body.skills);if(!p.list.length)bad(p.rejected.length?'Invalid skill "'+p.rejected[0]+'" (letters, numbers and + # . - / only, max 40 characters)':'Enter at least one skill');
  if(n('SELECT COUNT(*) n FROM student_skills WHERE student_id=?',q.u.id)+p.list.length>100)bad('You can have at most 100 skills');
  const r=addSkills(q.u.id,p.list,'manual');if(!r.added.length)bad('These skills are already in your profile');return{...r,rejected:p.rejected}}));
app.put('/api/skills/:id',SK,wrap(q=>{const p=parseSkills(q.body.name);if(p.list.length!==1)bad('Enter one valid skill name (letters, numbers and + # . - / only)');
  const r=db.prepare('SELECT * FROM student_skills WHERE id=? AND student_id=?').get(q.params.id,q.u.id);if(!r)bad('Skill not found',404);
  if(db.prepare('SELECT 1 FROM student_skills WHERE student_id=? AND name=? AND id<>?').get(q.u.id,p.list[0],r.id))bad('This skill is already in your profile');
  db.prepare("UPDATE student_skills SET name=?,source='manual' WHERE id=?").run(p.list[0],r.id);syncSkills(q.u.id)}));
app.delete('/api/skills/:id',SK,wrap(q=>{if(!db.prepare('DELETE FROM student_skills WHERE id=? AND student_id=?').run(q.params.id,q.u.id).changes)bad('Skill not found',404);syncSkills(q.u.id)}));
app.post('/api/skills/extract',SK,wrap(async q=>{const f=stu(q.u.id).resume;if(!f)bad('Upload a resume first');let found;
  try{found=extractSkills((await readResume(path.join(UP,path.basename(f)))).text)}catch(e){bad(e.message,422)}
  const r=addSkills(q.u.id,found,'resume');return{found,added:r.added,already_present:r.duplicates,warning:found.length?null:'No recognisable skills were found in this resume.'}}));
app.get('/api/opps',auth('student'),wrap(q=>{const s=stu(q.u.id);return db.prepare("SELECT * FROM opps WHERE external=0 AND status='Open'").all()
  .map(o=>({...o,...match(s.skills,o.skills),eligible:s.cgpa>=o.min_cgpa,applied:!!db.prepare('SELECT 1 FROM apps WHERE student_id=? AND opp_id=?').get(q.u.id,o.id)})).sort((a,b)=>b.pct-a.pct||String(a.deadline).localeCompare(String(b.deadline)))}));
app.post('/api/apply',auth('student'),wrap(q=>{const s=stu(q.u.id),o=db.prepare('SELECT * FROM opps WHERE id=? AND external=0').get(q.body.opp_id);
  if(!o||o.status!=='Open')bad('Opportunity is closed');if(o.deadline&&o.deadline<new Date().toISOString().slice(0,10))bad('Application deadline passed');
  if(s.cgpa<o.min_cgpa)bad('Not eligible: minimum CGPA is '+o.min_cgpa);if(s.stage!=='Not Started')bad('Internship already confirmed');
  try{db.prepare('INSERT INTO apps(student_id,opp_id) VALUES(?,?)').run(q.u.id,o.id)}catch{bad('Duplicate application')} // duplicate check (UNIQUE student+opportunity)
  note(q.u.id,'Application submitted: '+o.company);noteRole('coordinator',q.u.name+' applied to '+o.company);log(q.u,'Applied',o.company,'','Applied')}));
app.post('/api/external',auth('student'),up.single('doc'),checkUpload,wrap(q=>{const b=q.body;if(!b.company||!b.role)bad('Company name and role required');if(stu(q.u.id).stage!=='Not Started')bad('Internship already confirmed');
  const id=db.prepare('INSERT INTO opps(company,role,description,skills,duration,stipend,location,mode,website,contact,mentor,doc,external,submitted_by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,1,?)').run(b.company,b.role,b.description,b.skills,b.duration,b.stipend,b.location,b.mode,b.website,b.contact,b.mentor,q.file?.filename||null,q.u.id).lastInsertRowid;
  db.prepare('INSERT INTO apps(student_id,opp_id) VALUES(?,?)').run(q.u.id,id);note(q.u.id,'Company submitted for verification: '+b.company);noteRole('coordinator',q.u.name+' submitted external company '+b.company);log(q.u,'Company submitted',b.company,'','Submitted')}));
app.get('/api/apps',auth('student'),wrap(q=>db.prepare(APPQ+'WHERE a.student_id=? ORDER BY a.id DESC').all(q.u.id)));
app.post('/api/confirm/:id',auth('student'),wrap(q=>{const a=db.prepare('SELECT * FROM apps WHERE id=? AND student_id=?').get(q.params.id,q.u.id);
  if(!a||a.status!=='Selected'||a.hod!=='Approved')bad('Not approved by HOD yet');if(stu(q.u.id).stage!=='Not Started')bad('Already confirmed');
  db.exec('BEGIN');try{db.prepare("UPDATE apps SET status='Internship Confirmed' WHERE id=?").run(a.id);
    db.prepare("UPDATE apps SET status='Not Chosen' WHERE student_id=? AND id!=? AND status IN('Applied','Under Review','Shortlisted','Selected')").run(q.u.id,a.id);
    db.prepare("UPDATE students SET stage='Confirmed' WHERE user_id=?").run(q.u.id);noteRole('coordinator',q.u.name+' confirmed an internship – assign a faculty guide');log(q.u,'Internship confirmed',q.u.name,'Selected','Internship Confirmed');db.exec('COMMIT')}catch(e){db.exec('ROLLBACK');throw e}}));

// ---------- E2: coordinator ----------
const C=auth('coordinator');
app.get('/api/allapps',auth('coordinator','placement','hod','perm:view_applications'),wrap(q=>withM(q.u.role==='hod'?db.prepare(APPQ+'WHERE u.dept=? ORDER BY a.id DESC').all(hodDept(q)):db.prepare(APPQ+'ORDER BY a.id DESC').all())));
app.patch('/api/apps/:id',C,wrap(q=>{const{status,reason}=q.body;if(!['Under Review','Shortlisted','Selected','Rejected'].includes(status))bad('Invalid status');
  const rsn=(reason||'').trim();if(status==='Rejected'&&!rsn)bad('Rejection reason is mandatory');if(rsn.length>300)bad('Reason is too long (max 300 characters)'); // reason only needed when rejecting
  const a=db.prepare(APPQ+'WHERE a.id=?').get(q.params.id);if(!a)bad('Not found',404);
  db.prepare('UPDATE apps SET status=?,reason=?,hod=? WHERE id=?').run(status,status==='Rejected'?rsn:null,'Pending',a.id);
  note(a.student_id,a.company+': '+status+(status==='Rejected'?' – '+rsn+' (you may submit another company)':''));if(status==='Selected')noteHod(a.dept,'Final approval needed: '+a.student+' → '+a.company);
  log(q.u,a.external?'Company verification':'Application',a.company+' / '+a.student,a.status,status)}));
app.get('/api/c/opps',auth('coordinator','placement','perm:view_opportunities'),wrap(()=>db.prepare('SELECT * FROM opps WHERE external=0 ORDER BY id DESC').all()));
app.post('/api/c/opps',C,wrap(q=>{const b=q.body;if(!b.company||!b.role||!b.deadline)bad('Company, role and deadline required');
  db.prepare('INSERT INTO opps(company,role,description,skills,min_cgpa,duration,stipend,location,mode,positions,deadline) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(b.company,b.role,b.description,b.skills,+b.min_cgpa||0,b.duration,b.stipend,b.location,b.mode,+b.positions||1,b.deadline);log(q.u,'Opportunity published',b.company,'','Open')}));
app.patch('/api/c/opps/:id',C,wrap(q=>{const st=q.body.status==='Closed'?'Closed':'Open';db.prepare('UPDATE opps SET status=? WHERE id=? AND external=0').run(st,q.params.id);log(q.u,'Opportunity status','#'+q.params.id,'',st)}));
app.get('/api/faculty',C,wrap(()=>db.prepare("SELECT id,name FROM users WHERE role='faculty' AND active=1").all()));
app.post('/api/assign',C,wrap(q=>{const s=stu(q.body.student_id);if(!s||s.stage!=='Confirmed')bad('Internship not confirmed yet');
  db.prepare("UPDATE students SET guide_id=?,stage='Started' WHERE user_id=?").run(q.body.faculty_id,s.user_id);
  note(s.user_id,'Faculty guide assigned: '+nm(q.body.faculty_id)+'. Internship started.');note(q.body.faculty_id,'New student assigned: '+nm(s.user_id));log(q.u,'Guide assigned',nm(s.user_id),'Confirmed','Started')}));

// ---------- placement ----------
const STUQ='SELECT u.id,u.name,u.dept,u.active,s.usn,s.placed,s.company,s.gives_internship,s.stage,s.grade,s.batch,s.start_date,s.end_date,s.approved_on,u.email,(SELECT g.name FROM users g WHERE g.id=s.guide_id) guide FROM students s JOIN users u ON u.id=s.user_id';
app.get('/api/students',auth('placement','hod','coordinator','perm:view_students'),wrap(q=>q.u.role==='hod'?db.prepare(STUQ+' WHERE u.dept=? ORDER BY u.id').all(hodDept(q)):db.prepare(STUQ+' ORDER BY u.id').all()));
app.put('/api/students/:id',C,wrap(q=>{const s=stu(q.params.id);if(!s)bad('No student',404);const{placed,company}=q.body,g=q.body.gives===''||q.body.gives==null?null:+q.body.gives;
  db.prepare('UPDATE students SET placed=?,company=?,gives_internship=? WHERE user_id=?').run(placed?1:0,placed?company:null,placed?g:null,s.user_id);
  if(placed&&g===1&&s.stage==='Not Started'){db.prepare("UPDATE students SET stage='Confirmed' WHERE user_id=?").run(s.user_id);noteRole('coordinator',nm(s.user_id)+' is placed with an internship – verify and assign a faculty guide')}
  note(s.user_id,placed?(g===1?'Placement recorded: '+company+' provides your internship':'Placement recorded: '+company+' does NOT provide an internship – please find another'):'Placement status: Not placed');
  log(q.u,'Placement recorded',nm(s.user_id),s.placed?'Placed':'Not placed',placed?'Placed – '+company:'Not placed')}));

// ---------- coordinator: edit records, approve and download documents ----------
app.patch('/api/students/:id',C,wrap(q=>{const s=stu(q.params.id);if(!s)bad('No student',404);const b=q.body,name=String(b.name||'').trim(),usn=String(b.usn||'').trim().toUpperCase(),dept=normDept(b.dept);
  if(!name||!usn||!dept)bad('Name, USN and department are required');if(db.prepare('SELECT 1 FROM students WHERE usn=? AND user_id<>?').get(usn,s.user_id))bad('This USN is already registered');
  db.prepare('UPDATE users SET name=?,dept=? WHERE id=?').run(name,dept,s.user_id);
  db.prepare('UPDATE students SET usn=?,company=?,approved_on=NULL WHERE user_id=?').run(usn,String(b.company||'').trim()||null,s.user_id); // edited details need a fresh approval
  log(q.u,'Student record edited',name,s.usn,usn)}));
app.post('/api/students/:id/approve',C,wrap(q=>{const s=stu(q.params.id);if(!s)bad('No student',404);const{start_date:a,end_date:b}=q.body,ok=d=>/^\d{4}-\d\d-\d\d$/.test(d||'')&&!isNaN(Date.parse(d));
  if(!ok(a)||!ok(b)||b<=a)bad('Enter a valid start date and a later end date');
  db.prepare("UPDATE students SET start_date=?,end_date=?,approved_on=date('now') WHERE user_id=?").run(a,b,s.user_id);note(s.user_id,'Internship documents approved by the coordinator');log(q.u,'Documents approved',nm(s.user_id),'','Approved')}));
// ---------- company details (used to address the offer letter) ----------
const CF=['address','city','state','pincode','contact_person','designation','email','phone','website'];
const cleanCo=v=>String(v||'').replace(/\s+/g,' ').trim();
// details saved by the coordinator; anything missing is filled from what the student submitted for external companies
const coRow=name=>{name=cleanCo(name);if(!name)return null;const c=db.prepare('SELECT * FROM companies WHERE name=?').get(name)||{name};
  const o=db.prepare('SELECT website,contact FROM opps WHERE company=? AND external=1 ORDER BY id DESC').get(name)||{};
  if(!c.website&&o.website)c.website=o.website;if(!c.contact_person&&o.contact&&!/@|\d{6,}/.test(o.contact))c.contact_person=o.contact;if(!c.email&&/@/.test(o.contact||''))c.email=o.contact;return c};
app.get('/api/companies',auth('coordinator','placement'),wrap(q=>{
  const names=db.prepare("SELECT company name,COUNT(*) students FROM students WHERE company IS NOT NULL AND TRIM(company)<>'' GROUP BY company COLLATE NOCASE ORDER BY company COLLATE NOCASE").all();
  const known=new Set(names.map(x=>x.name.toLowerCase()));
  db.prepare('SELECT name FROM companies').all().forEach(c=>{if(!known.has(c.name.toLowerCase()))names.push({name:c.name,students:0})});
  return names.map(x=>({...coRow(x.name),students:x.students}))}));
app.put('/api/companies',C,wrap(q=>{const b=q.body,name=cleanCo(b.name);if(!name)bad('Company name is required');
  const v={};for(const k of CF)v[k]=cleanCo(b[k])||null;
  if(!v.address)bad('Company address is required for the offer letter');
  if(v.email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email))bad('Enter a valid email address');
  if(v.phone&&!/^[0-9+()\-\s]{7,20}$/.test(v.phone))bad('Enter a valid phone number');
  if(v.pincode&&!/^[0-9]{5,8}$/.test(v.pincode))bad('Pincode must be 5 to 8 digits');
  const had=db.prepare('SELECT 1 FROM companies WHERE name=?').get(name);
  db.prepare(`INSERT INTO companies(name,${CF.join(',')},updated_at,updated_by) VALUES(?,${CF.map(()=>'?').join(',')},datetime('now'),?) ON CONFLICT(name) DO UPDATE SET ${CF.map(k=>k+'=excluded.'+k).join(',')},updated_at=excluded.updated_at,updated_by=excluded.updated_by`).run(name,...CF.map(k=>v[k]),q.u.id);
  log(q.u,'Company details saved',name,had?'Updated':'New','Saved')}));
app.get('/api/students/:id/doc/:type',auth('coordinator','placement'),async(q,res)=>{try{
  const s=db.prepare(STUQ+' WHERE u.id=?').get(q.params.id),cert=q.params.type==='certificate';
  if(!s||!['certificate','offer'].includes(q.params.type))return res.status(404).json({error:'Not found'});
  if(!s.approved_on)return res.status(403).json({error:'Coordinator approval is required first'});
  if(!s.company)return res.status(400).json({error:'Add the company before generating '+(cert?'a certificate':'an offer letter')});
  const co=coRow(s.company);
  if(!cert&&!co.address)return res.status(400).json({error:'Add the address of '+s.company+' (Certificates > Company details) before generating the offer letter'});
  res.attachment(`${s.usn}-${cert?'certificate':'offer-letter'}.docx`).send(await (cert?docs.certificate(s):docs.offerLetter(s,co)))}catch(e){res.status(500).json({error:e.message})}});

// ---------- HOD final approval ----------
const H=auth('hod');
app.get('/api/pending',H,wrap(q=>withM(db.prepare(APPQ+"WHERE a.status='Selected' AND a.hod='Pending' AND u.dept=?").all(hodDept(q)))));
app.patch('/api/hod/:id',H,wrap(q=>{const{decision,reason}=q.body;if(!['Approved','Rejected'].includes(decision))bad('Invalid decision');if(decision==='Rejected'&&!reason?.trim())bad('Reason required');
  const a=db.prepare(APPQ+'WHERE a.id=?').get(q.params.id);if(!a)bad('Not found',404);
  if(a.dept!==hodDept(q)){log(q.u,'Access denied','HOD decision on another department ('+a.dept+')','','403');bad('This request belongs to another department',403)} // department check on the server
  if(a.status!=='Selected')bad('Only selected applications can be approved or rejected');
  db.prepare('UPDATE apps SET hod=?,hod_reason=?,status=?,reason=? WHERE id=?').run(decision,reason||null,decision==='Rejected'?'Rejected':a.status,decision==='Rejected'?reason:a.reason,a.id);
  note(a.student_id,a.company+': HOD '+decision+(decision==='Approved'?' – you can now confirm this internship':' – '+reason));log(q.u,'HOD decision',a.company+' / '+a.student,'Pending',decision)}));

// ---------- E4: progress, faculty ----------
app.post('/api/progress',auth('student'),up.single('file'),checkUpload,wrap(q=>{if(stu(q.u.id).stage!=='Started')bad('Internship has not started');if(!q.body.text?.trim())bad('Update text required');
  db.prepare('INSERT INTO progress(student_id,text,file) VALUES(?,?,?)').run(q.u.id,q.body.text,q.file?.filename||null);note(stu(q.u.id).guide_id,q.u.name+' submitted a progress update');log(q.u,'Progress submitted',q.u.name,'','Submitted')}));
app.get('/api/progress',auth('student'),wrap(q=>db.prepare('SELECT * FROM progress WHERE student_id=? ORDER BY id DESC').all(q.u.id)));
const F=auth('faculty'),own=(q,sid)=>{if(!db.prepare('SELECT 1 FROM students WHERE user_id=? AND guide_id=?').get(sid,q.u.id))bad('Not your assigned student',403)};
app.get('/api/f/students',F,wrap(q=>db.prepare("SELECT u.name,s.user_id id,s.usn,s.stage,s.grade,s.evaluation,(SELECT o.company||' – '||o.role FROM apps a JOIN opps o ON o.id=a.opp_id WHERE a.student_id=s.user_id AND a.status='Internship Confirmed') internship FROM students s JOIN users u ON u.id=s.user_id WHERE s.guide_id=?").all(q.u.id)));
app.get('/api/f/progress/:sid',F,wrap(q=>{own(q,q.params.sid);return db.prepare('SELECT * FROM progress WHERE student_id=? ORDER BY id DESC').all(q.params.sid)}));
app.patch('/api/f/progress/:pid',F,wrap(q=>{const p=db.prepare('SELECT * FROM progress WHERE id=?').get(q.params.pid);if(!p)bad('Not found',404);own(q,p.student_id);
  const rt=q.body.rating===''||q.body.rating==null?null:+q.body.rating;if(rt!==null&&!(rt>=1&&rt<=5))bad('Rating must be between 1 and 5');
  db.prepare('UPDATE progress SET feedback=COALESCE(?,feedback),mentor=COALESCE(?,mentor),rating=COALESCE(?,rating) WHERE id=?').run(q.body.feedback||null,q.body.mentor||null,rt,p.id);note(p.student_id,'New feedback on your progress update');log(q.u,'Feedback added',nm(p.student_id),'','Reviewed')}));
app.post('/api/f/evaluate',F,wrap(q=>{const{student_id,grade,evaluation}=q.body;own(q,student_id);if(!grade)bad('Grade required');if(stu(student_id).stage!=='Started')bad('Internship not in progress');
  db.prepare("UPDATE students SET grade=?,evaluation=?,stage='Completed' WHERE user_id=?").run(grade,evaluation,student_id);note(student_id,'Final evaluation completed. Grade: '+grade);log(q.u,'Final evaluation',nm(student_id),'Started','Completed')}));

// ---------- sample data ----------
if(!n('SELECT COUNT(*) n FROM users')&&process.env.SEED_DEMO!=='1'){ // real installation: one admin account, no sample records
  const em=(process.env.ADMIN_EMAIL||'admin@kletech.ac.in').toLowerCase(),pw=process.env.ADMIN_PASSWORD||'ChangeMe@123';
  db.prepare('INSERT INTO users(name,email,hash,role,dept) VALUES(?,?,?,?,?)').run('Administrator',em,bcrypt.hashSync(pw,10),'admin',null);
  console.log('First start: administrator account created ->',em,process.env.ADMIN_PASSWORD?'(password from ADMIN_PASSWORD)':'/ ChangeMe@123  (change it after signing in)')}
if(!n('SELECT COUNT(*) n FROM users')){const h=bcrypt.hashSync('pass123',10); // sample data: only with SEED_DEMO=1 (used by npm test)
  const U=(name,email,role,dept,usn,sk,cg)=>{const id=db.prepare('INSERT INTO users(name,email,hash,role,dept) VALUES(?,?,?,?,?)').run(name,email,h,role,dept).lastInsertRowid;if(usn)db.prepare('INSERT INTO students(user_id,usn,skills,cgpa) VALUES(?,?,?,?)').run(id,usn,sk,cg);return id};
  U('System Admin','admin@college.edu','admin',null);U('Internship Coordinator','coord@college.edu','coordinator',null);U('Placement Officer','placement@college.edu','placement',null);U('HOD CSE','hod@college.edu','hod','CSE');U('Prof. Rao','faculty@college.edu','faculty','CSE');U('Prof. Kulkarni','faculty2@college.edu','faculty','CSE');
  U('Asha (not placed)','s1@college.edu','student','CSE','01FE24BCS101','Python,SQL,Git',8.2);
  const s2=U('Ravi (placed, no internship)','s2@college.edu','student','CSE','01FE24BCS102','Java,SQL',7.6),s3=U('Meena (placed + internship)','s3@college.edu','student','CSE','01FE24BCS103','React,JavaScript',8.8);
  U('HOD EC','hod.ec@college.edu','hod','EC');U('HOD Mechanical','hod.mech@college.edu','hod','Mechanical');U('HOD Robotics','hod.robotics@college.edu','hod','Robotics');U('HOD EE','hod.ee@college.edu','hod','EE');
  U('Kiran (EC)','s4@college.edu','student','EC','01FE24BEC201','MATLAB,Embedded C,Arduino',8.0);U('Divya (Mechanical)','s5@college.edu','student','Mechanical','01FE24BME301','SolidWorks,AutoCAD',7.9);
  U('Rohan (Robotics)','s6@college.edu','student','Robotics','01FE24BRO401','ROS,Python',8.4);U('Sneha (EE)','s7@college.edu','student','EE','01FE24BEE501','MATLAB,PLC',8.1);
  db.prepare("UPDATE students SET placed=1,company='TCS',gives_internship=0 WHERE user_id=?").run(s2);db.prepare("UPDATE students SET placed=1,company='Infosys',gives_internship=1,stage='Confirmed' WHERE user_id=?").run(s3);
  const dd=k=>new Date(Date.now()+k*864e5).toISOString().slice(0,10),O=db.prepare('INSERT INTO opps(company,role,description,skills,min_cgpa,duration,stipend,location,mode,positions,deadline) VALUES(?,?,?,?,?,?,?,?,?,?,?)');
  O.run('Bosch','Backend Intern','Build REST services','Python,SQL,Git,Docker',7.5,'6 months','25000','Bengaluru','Hybrid',3,dd(60));
  O.run('Infosys','Web Developer Intern','Frontend work','React,JavaScript,Git',7,'6 months','20000','Hubballi','Onsite',5,dd(45));
  O.run('Siemens','Data Intern','Data pipelines','Python,SQL,Pandas',8,'4 months','30000','Pune','Remote',2,dd(90))}
// existing databases: tidy department names, and copy the old comma-separated skills into the new skills table
for(const u of db.prepare("SELECT id,dept FROM users WHERE dept IS NOT NULL").all()){const d=normDept(u.dept);if(d&&d!==u.dept)db.prepare('UPDATE users SET dept=? WHERE id=?').run(d,u.id)}
for(const x of db.prepare("SELECT user_id,skills FROM students WHERE skills IS NOT NULL AND skills<>''").all())if(!n('SELECT COUNT(*) n FROM student_skills WHERE student_id=?',x.user_id))addSkills(x.user_id,parseSkills(x.skills).list,'manual');
app.use((e,q,s,n)=>s.status(400).json({error:e.code==='LIMIT_FILE_SIZE'?'File too large (max 5 MB)':e.message}));
app.listen(process.env.PORT||3000,()=>console.log('Running on http://localhost:'+(process.env.PORT||3000)));
