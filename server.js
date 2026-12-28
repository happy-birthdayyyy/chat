const express = require('express');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const multer = require('multer');
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Server } = require('socket.io');

const DATA = path.join(__dirname, 'data');
const UPLOADS = path.join(DATA, 'uploads');
const DB = path.join(DATA, 'db.json');
fs.mkdirSync(UPLOADS, { recursive: true });
const db = fs.existsSync(DB) ? JSON.parse(fs.readFileSync(DB)) : { users: [], messages: [] };
function save() {
  fs.writeFileSync(DB + '.tmp', JSON.stringify(db));
  fs.renameSync(DB + '.tmp', DB);
}
const secretFile = path.join(DATA, 'secret');
if (!fs.existsSync(secretFile)) fs.writeFileSync(secretFile, crypto.randomBytes(32).toString('hex'));

const app = express();
const server = http.createServer(app);
const sessions = session({
  secret: fs.readFileSync(secretFile, 'utf8'),
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'strict', secure: process.env.HTTPS === '1', maxAge: 7 * 864e5 }
});
if (process.env.HTTPS === '1') app.set('trust proxy', 1);
app.use(sessions, express.json({ limit: '20kb' }), express.static(path.join(__dirname, 'public')));

const io = new Server(server, {
  allowRequest: (req, cb) => {
    const o = req.headers.origin;
    cb(null, !o || new URL(o).host === req.headers.host);
  }
});
io.engine.use(sessions);
io.on('connection', s => {
  const me = s.request.session.user;
  if (!me) return s.disconnect(true);
  s.join('u:' + me);
});

const find = name => db.users.find(u => u.name === name);
const auth = (req, res, next) => req.session.user ? next() : res.status(401).json({ error: 'Please log in' });

const tries = new Map();
function limit(req, res, next) {
  const now = Date.now();
  const t = tries.get(req.ip);
  if (!t || now - t.start > 15 * 60e3) tries.set(req.ip, { start: now, n: 1 });
  else if (++t.n > 30) return res.status(429).json({ error: 'Too many attempts. Try again in 15 minutes.' });
  next();
}
function signIn(req, res, name) {
  req.session.regenerate(() => { req.session.user = name; res.json({ name }); });
}

app.post('/api/register', limit, async (req, res) => {
  const name = String(req.body.username || '').trim().toLowerCase();
  const pass = String(req.body.password || '');
  if (!/^[a-z0-9_]{3,20}$/.test(name)) return res.status(400).json({ error: 'Username: 3-20 letters, numbers or _' });
  if (pass.length < 8 || pass.length > 72) return res.status(400).json({ error: 'Password: 8 to 72 characters' });
  const hash = await bcrypt.hash(pass, 10);
  if (find(name)) return res.status(409).json({ error: 'That username is taken' });
  db.users.push({ name, hash });
  save();
  io.emit('users');
  signIn(req, res, name);
});
app.post('/api/login', limit, async (req, res) => {
  const u = find(String(req.body.username || '').trim().toLowerCase());
  if (!u || !(await bcrypt.compare(String(req.body.password || ''), u.hash)))
    return res.status(401).json({ error: 'Wrong username or password' });
  signIn(req, res, u.name);
});
app.post('/api/logout', (req, res) => {
  io.in('u:' + req.session.user).disconnectSockets();
  req.session.destroy(() => res.json({}));
});
app.get('/api/me', auth, (req, res) => res.json({ name: req.session.user }));
app.get('/api/users', auth, (req, res) =>
  res.json(db.users.map(u => u.name).filter(n => n !== req.session.user).sort()));
app.get('/api/messages/:peer', auth, (req, res) => {
  const me = req.session.user, p = req.params.peer;
  res.json(db.messages.filter(m => (m.from === me && m.to === p) || (m.from === p && m.to === me)).slice(-200));
});

const TYPES = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/gif': '.gif', 'image/webp': '.webp',
  'video/mp4': '.mp4', 'video/webm': '.webm', 'video/quicktime': '.mov' };
const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOADS,
    filename: (req, f, cb) => cb(null, crypto.randomUUID() + TYPES[f.mimetype])
  }),
  limits: { fileSize: 50 * 1024 * 1024, files: 1 },
  fileFilter: (req, f, cb) => TYPES[f.mimetype] ? cb(null, true) : cb(new Error('Only photos and videos can be sent'))
}).single('file');

app.post('/api/messages/:peer', auth, (req, res) => upload(req, res, err => {
  if (err) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'File must be under 50 MB' : err.message });
  const to = req.params.peer, from = req.session.user;
  const text = String((req.body && req.body.text) || '').trim().slice(0, 4000);
  if (!find(to) || (!text && !req.file)) {
    if (req.file) fs.unlinkSync(req.file.path);
    return res.status(400).json({ error: 'Nothing to send, or unknown user' });
  }
  const msg = { id: crypto.randomUUID(), from, to, text, time: Date.now() };
  if (req.file) {
    msg.file = req.file.filename;
    msg.kind = req.file.mimetype.startsWith('image/') ? 'image' : 'video';
  }
  db.messages.push(msg);
  save();
  io.to(['u:' + from, 'u:' + to]).emit('message', msg);
  res.json(msg);
}));

// Only the sender and receiver can open a shared file
app.get('/media/:file', auth, (req, res) => {
  const me = req.session.user;
  const m = db.messages.find(x => x.file === req.params.file && (x.from === me || x.to === me));
  if (!m) return res.sendStatus(404);
  res.set('X-Content-Type-Options', 'nosniff');
  res.sendFile(path.join(UPLOADS, m.file));
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log('Chat running on http://localhost:' + PORT));
