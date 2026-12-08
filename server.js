// Consent form server. No packages: Node 22+ built-in SQLite. Run: node server.js
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');

const PORT = process.env.PORT || 3000;
// DATA_DIR: put the database on a persistent disk when hosted. ADMIN_PASSWORD: required for /data.
const DATA_DIR = process.env.DATA_DIR || __dirname;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'consent.db'));
// Two tables with NO link between them: research data (age, job) never sits next to a name.
// Random text ids + WITHOUT ROWID store rows in random order, so row order cannot pair them up either.
db.exec(`CREATE TABLE IF NOT EXISTS signatures (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  name TEXT NOT NULL,
  agree_interview INTEGER NOT NULL,
  agree_record INTEGER NOT NULL,
  agree_quote INTEGER NOT NULL,
  signature TEXT NOT NULL,
  agree_video INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID`);
try { db.exec('ALTER TABLE signatures ADD COLUMN agree_video INTEGER NOT NULL DEFAULT 0'); } catch {} // older consent.db
db.exec(`CREATE TABLE IF NOT EXISTS participants (
  id TEXT PRIMARY KEY,
  day TEXT NOT NULL,
  age_range TEXT NOT NULL,
  occupation TEXT NOT NULL
) WITHOUT ROWID`);
const insertSig = db.prepare(`INSERT INTO signatures
  (id, created_at, name, agree_interview, agree_record, agree_quote, signature, agree_video)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
const insertPerson = db.prepare(`INSERT INTO participants VALUES (?, ?, ?, ?)`);
// Calendar day in Thailand (the server may run in UTC elsewhere)
const thaiDay = d => d.toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' });
const AGES = ['18-24', '25-34', '35-44', '45-59', '60+'];

// Promise on the form: everything is destroyed within 1 month. Delete after 30 days, checked hourly.
function purge() {
  const cut = new Date(Date.now() - 30 * 864e5).toISOString();
  db.prepare('DELETE FROM signatures WHERE created_at < ?').run(cut);
  db.prepare('DELETE FROM participants WHERE day < ?').run(thaiDay(new Date(cut)));
}
purge(); setInterval(purge, 3600e3);

function send(res, code, body, type = 'application/json', headers = {}) {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', ...headers });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
}
const page = f => fs.readFileSync(path.join(__dirname, f), 'utf8');

// Viewer sessions: random tokens in memory, 8 h. A restart logs everyone out (fine for a small team).
const sessions = new Map();
const hash = s => crypto.createHash('sha256').update(String(s)).digest();
function loggedIn(req) {
  const t = /(?:^|;\s*)vsid=([a-f0-9]{64})/.exec(req.headers.cookie || '');
  const exp = t && sessions.get(t[1]);
  return !!exp && exp > Date.now();
}
function readBody(req, max, cb) {
  let raw = '';
  req.on('data', c => { raw += c; if (raw.length > max) req.destroy(); });
  req.on('end', () => { try { cb(JSON.parse(raw || '{}')); } catch { cb(null); } });
}

http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  if (req.method === 'GET' && (url === '/' || url === '/index.html')) {
    return send(res, 200, page('index.html'), 'text/html; charset=utf-8');
  }
  if (req.method === 'GET' && (url === '/data' || url === '/data.html')) {
    return send(res, 200, page('data.html'), 'text/html; charset=utf-8', { 'X-Robots-Tag': 'noindex' });
  }
  if (req.method === 'POST' && url === '/api/login') {
    return readBody(req, 2000, d => {
      if (!ADMIN_PASSWORD) return send(res, 503, { error: 'ยังไม่ได้ตั้งรหัสผ่าน (ADMIN_PASSWORD) บนเซิร์ฟเวอร์' });
      const ok = d && crypto.timingSafeEqual(hash(d.password || ''), hash(ADMIN_PASSWORD));
      if (!ok) return setTimeout(() => send(res, 401, { error: 'รหัสผ่านไม่ถูกต้อง' }), 800); // slows guessing
      const token = crypto.randomBytes(32).toString('hex');
      sessions.set(token, Date.now() + 8 * 3600e3);
      const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
      send(res, 200, { ok: true }, undefined, { 'Set-Cookie': `vsid=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800${secure}` });
    });
  }
  if (url.startsWith('/api/data')) {
    if (!loggedIn(req)) return send(res, 401, { error: 'login' });
    if (req.method === 'GET' && url === '/api/data') {
      purge();
      return send(res, 200, {
        now: new Date().toISOString(),
        participants: db.prepare('SELECT day, age_range, occupation FROM participants ORDER BY day DESC, id').all(),
        signatures: db.prepare(`SELECT created_at, name, agree_interview, agree_record, agree_video, agree_quote, signature
          FROM signatures ORDER BY created_at DESC`).all(),
      });
    }
    if (req.method === 'POST' && url === '/api/data/delete-all') {
      db.exec('DELETE FROM signatures; DELETE FROM participants;');
      return send(res, 200, { ok: true });
    }
  }
  if (req.method === 'POST' && url === '/api/consent') {
    let raw = '';
    req.on('data', c => {
      raw += c;
      if (raw.length > 1_000_000) req.destroy(); // a signature PNG is ~20-80 KB
    });
    req.on('end', () => {
      let d;
      try { d = JSON.parse(raw); } catch { return send(res, 400, { error: 'Bad JSON' }); }
      const name = String(d.name || '').trim().slice(0, 200);
      const age = String(d.age_range || '');
      const job = String(d.occupation || '').trim().slice(0, 100);
      const sig = String(d.signature || '');
      if (!AGES.includes(age)) return send(res, 400, { error: 'กรุณาเลือกช่วงอายุ' });
      if (!job) return send(res, 400, { error: 'กรุณากรอกอาชีพ' });
      if (d.agree_interview !== true) return send(res, 400, { error: 'ต้องยินยอมเข้าร่วมการสัมภาษณ์' });
      if (!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(sig)) return send(res, 400, { error: 'กรุณาลงลายมือชื่อ' });
      if (!name) return send(res, 400, { error: 'กรุณาเขียนชื่อใต้ลายเซ็น' });
      const now = new Date().toISOString();
      insertSig.run(crypto.randomUUID(), now, name, 1,
        d.agree_record === true ? 1 : 0, d.agree_quote === true ? 1 : 0, sig, d.agree_video === true ? 1 : 0);
      insertPerson.run(crypto.randomUUID(), thaiDay(new Date()), age, job);
      send(res, 200, { ok: true });
    });
    return;
  }
  send(res, 404, { error: 'Not found' });
}).listen(PORT, () => console.log(`Consent form: http://localhost:${PORT}`));
