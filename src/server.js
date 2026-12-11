// Casa Milano Lead Desk — web server
const path = require('path');
try { process.loadEnvFile(path.join(__dirname, '..', '.env')); } catch (e) { /* no .env file: use real environment variables */ }
const fs = require('fs');
const express = require('express');
const multer = require('multer');
const bcrypt = require('bcryptjs');
const { q, getSetting, setSetting } = require('./db');
const { today, randomToken, tempPassword, parseCSV, toCSV } = require('./util');
const L = require('./leads');
const { bootstrap, importLeadRows } = require('./seed');
const graph = require('./graph');

const PORT = Number(process.env.PORT || 3000);
const SECURE_COOKIE = process.env.COOKIE_SECURE === '1';
const SESSION_DAYS = Number(process.env.SESSION_DAYS || 7);
const APP_NAME = process.env.APP_NAME || 'Casa Milano Lead Desk';

bootstrap();

const app = express();
app.disable('x-powered-by');
if (process.env.TRUST_PROXY === '1') app.set('trust proxy', 1);
const smallJson = express.json({ limit: '2mb' });
app.use((req, res, next) => (req.path === '/api/intake/quotation' ? next() : smallJson(req, res, next)));
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
    'Referrer-Policy': 'same-origin',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; frame-src 'self'; object-src 'none'; base-uri 'self'",
  });
  next();
});
app.use(express.static(path.join(__dirname, '..', 'public'), { index: 'index.html', maxAge: '1h' }));

// ---------------------------------------------------------------- sessions
const cookies = req => Object.fromEntries((req.headers.cookie || '').split(';').map(c => c.trim().split('=')).filter(p => p[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));
function setSessionCookie(res, token, maxAgeSec) {
  res.setHeader('Set-Cookie', `cmsid=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${SECURE_COOKIE ? '; Secure' : ''}`);
}
function currentUser(req) {
  const t = cookies(req).cmsid;
  if (!t) return null;
  const s = q.get('SELECT * FROM sessions WHERE token=?', t);
  if (!s || s.expires < Date.now()) { if (s) q.run('DELETE FROM sessions WHERE token=?', t); return null; }
  const u = q.get('SELECT id,username,name,email,role,active,must_change FROM users WHERE id=?', s.user_id);
  if (!u || !u.active) return null;
  u.token = t;
  return u;
}
const wrap = fn => (req, res, next) => { try { const r = fn(req, res, next); if (r && r.catch) r.catch(next); } catch (e) { next(e); } };

function auth(req, res, next) {
  const u = currentUser(req);
  if (!u) return res.status(401).json({ error: 'Please log in' });
  // simple CSRF guard: state-changing calls must come from our own JS
  if (req.method !== 'GET' && req.get('X-Requested-With') !== 'cm') return res.status(403).json({ error: 'Bad request origin' });
  if (u.must_change && !['/api/me', '/api/me/password', '/api/logout'].includes(req.path)) return res.status(428).json({ error: 'Please change your password first' });
  req.user = u;
  next();
}
const role = (...roles) => (req, res, next) => roles.includes(req.user.role) ? next() : res.status(403).json({ error: 'Not allowed for your role' });

// ---------------------------------------------------------------- login
const fails = new Map(); // key -> {n, until}
app.post('/api/login', wrap((req, res) => {
  const { username = '', password = '' } = req.body || {};
  const key = `${req.ip}|${String(username).toLowerCase()}`;
  const f = fails.get(key);
  if (f && f.until > Date.now()) return res.status(429).json({ error: 'Too many attempts. Try again in 15 minutes.' });
  const u = q.get('SELECT * FROM users WHERE username=?', String(username).trim());
  if (!u || !u.active || !bcrypt.compareSync(String(password), u.password_hash)) {
    const n = (f?.n || 0) + 1;
    fails.set(key, { n, until: n >= 8 ? Date.now() + 15 * 60000 : 0 });
    return res.status(401).json({ error: 'Wrong username or password' });
  }
  fails.delete(key);
  const token = randomToken();
  q.run('INSERT INTO sessions(token,user_id,expires) VALUES(?,?,?)', token, u.id, Date.now() + SESSION_DAYS * 86400000);
  q.run("UPDATE users SET last_login=datetime('now') WHERE id=?", u.id);
  q.run('DELETE FROM sessions WHERE expires < ?', Date.now());
  setSessionCookie(res, token, SESSION_DAYS * 86400);
  res.json({ ok: true, mustChange: !!u.must_change });
}));
app.post('/api/logout', auth, (req, res) => { q.run('DELETE FROM sessions WHERE token=?', req.user.token); setSessionCookie(res, '', 0); res.json({ ok: true }); });

app.get('/api/me', auth, (req, res) => {
  const { token, ...u } = req.user;
  res.json({ user: u, appName: APP_NAME, lists: L.LISTS, today: today(), settings: { salesSeeAll: L.salesSeeAll() } });
});
app.post('/api/me/password', auth, wrap((req, res) => {
  const { current = '', next = '' } = req.body || {};
  const u = q.get('SELECT * FROM users WHERE id=?', req.user.id);
  if (!bcrypt.compareSync(String(current), u.password_hash)) return res.status(400).json({ error: 'Current password is wrong' });
  if (String(next).length < 8 || !/\d/.test(next) || !/[a-zA-Z]/.test(next)) return res.status(400).json({ error: 'New password needs 8+ characters with letters and numbers' });
  q.run('UPDATE users SET password_hash=?, must_change=0 WHERE id=?', bcrypt.hashSync(String(next), 10), u.id);
  q.run('DELETE FROM sessions WHERE user_id=? AND token<>?', u.id, req.user.token);
  res.json({ ok: true });
}));

// ---------------------------------------------------------------- users
app.get('/api/users', auth, (req, res) => {
  if (req.user.role === 'admin') return res.json(q.all('SELECT id,username,name,email,role,active,must_change,created_at,last_login FROM users ORDER BY active DESC, name'));
  res.json(q.all('SELECT id,name,role,active FROM users WHERE active=1 ORDER BY name'));
});
function validUser(b, isNew) {
  const out = {};
  if (isNew || 'username' in b) { out.username = String(b.username || '').trim().toLowerCase(); if (!/^[a-z0-9._-]{3,40}$/.test(out.username)) throw L.httpErr(400, 'Username: 3-40 letters, numbers, . _ -'); }
  if (isNew || 'name' in b) { out.name = String(b.name || '').trim(); if (!out.name) throw L.httpErr(400, 'Name is required'); }
  if ('email' in b) { out.email = String(b.email || '').trim().toLowerCase() || null; if (out.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(out.email)) throw L.httpErr(400, 'Email looks wrong'); }
  if (isNew || 'role' in b) { out.role = b.role || 'sales'; if (!['admin', 'manager', 'sales'].includes(out.role)) throw L.httpErr(400, 'Bad role'); }
  if ('active' in b) out.active = b.active ? 1 : 0;
  return out;
}
app.post('/api/users', auth, role('admin'), wrap((req, res) => {
  const u = validUser(req.body || {}, true);
  if (q.get('SELECT 1 FROM users WHERE username=?', u.username)) return res.status(400).json({ error: 'Username already exists' });
  const pw = req.body.password && String(req.body.password).length >= 8 ? String(req.body.password) : tempPassword();
  const r = q.run('INSERT INTO users(username,name,email,role,password_hash,must_change) VALUES(?,?,?,?,?,1)', u.username, u.name, u.email || null, u.role, bcrypt.hashSync(pw, 10));
  res.json({ id: Number(r.lastInsertRowid), username: u.username, tempPassword: pw });
}));
app.put('/api/users/:id', auth, role('admin'), wrap((req, res) => {
  const id = Number(req.params.id);
  const u = validUser(req.body || {}, false);
  if (id === req.user.id && (u.active === 0 || (u.role && u.role !== 'admin'))) return res.status(400).json({ error: "You can't deactivate or demote yourself" });
  if (u.username && q.get('SELECT 1 FROM users WHERE username=? AND id<>?', u.username, id)) return res.status(400).json({ error: 'Username already exists' });
  const keys = Object.keys(u);
  if (keys.length) q.run(`UPDATE users SET ${keys.map(k => `${k}=?`).join(',')} WHERE id=?`, ...keys.map(k => u[k]), id);
  if (u.active === 0) q.run('DELETE FROM sessions WHERE user_id=?', id);
  res.json({ ok: true });
}));
app.post('/api/users/:id/reset-password', auth, role('admin'), wrap((req, res) => {
  const pw = tempPassword();
  q.run('UPDATE users SET password_hash=?, must_change=1 WHERE id=?', bcrypt.hashSync(pw, 10), Number(req.params.id));
  q.run('DELETE FROM sessions WHERE user_id=?', Number(req.params.id));
  res.json({ tempPassword: pw });
}));

// ---------------------------------------------------------------- leads
const SORTS = { received: 'l.received_date DESC, l.id DESC', followup: "COALESCE(l.next_follow_up,'9999') ASC", updated: 'l.updated_at DESC', value: 'COALESCE(l.quotation_value,0) DESC', client: 'l.client_name COLLATE NOCASE ASC' };

function leadFilters(req) {
  const v = L.visibilitySql(req.user);
  const where = [v.sql]; const params = [...v.params];
  const { view = 'open', stage, owner, source, division, q: search, from, to } = req.query;
  const t = today();
  if (view === 'open') where.push("l.stage NOT IN ('Won','Lost')");
  if (view === 'mine') { where.push("l.owner_id=? AND l.stage NOT IN ('Won','Lost')"); params.push(req.user.id); }
  if (view === 'due') { where.push("l.stage NOT IN ('Won','Lost') AND ((l.next_follow_up IS NOT NULL AND l.next_follow_up<=?) OR (l.stage='Quoted' AND l.next_follow_up IS NULL AND l.quotation_date<=?))"); params.push(t, today(-3)); }
  if (view === 'unassigned') where.push("l.owner_id IS NULL AND l.stage NOT IN ('Won','Lost')");
  if (view === 'won') where.push("l.stage='Won'");
  if (view === 'lost') where.push("l.stage='Lost'");
  if (view === 'auto') where.push("l.source='Email (Auto)'");
  if (stage) { where.push('l.stage=?'); params.push(stage); }
  if (owner) { if (owner === 'none') where.push('l.owner_id IS NULL'); else { where.push('l.owner_id=?'); params.push(Number(owner)); } }
  if (source) { where.push('l.inquiry_type=?'); params.push(source); }
  if (division) { where.push('l.division=?'); params.push(division); }
  if (from) { where.push('l.received_date>=?'); params.push(from); }
  if (to) { where.push('l.received_date<=?'); params.push(to); }
  if (req.query.closed_from) { where.push('l.closed_date>=?'); params.push(req.query.closed_from); }
  if (search) {
    const s = `%${String(search).trim()}%`;
    where.push('(l.client_name LIKE ? OR l.company_name LIKE ? OR l.contact_number LIKE ? OR l.contact_email LIKE ? OR l.product LIKE ? OR l.lead_code LIKE ? OR l.quotation_no LIKE ? OR l.contact_person LIKE ?)');
    params.push(s, s, s, s, s, s, s, s);
  }
  return { where: where.join(' AND '), params };
}

app.get('/api/leads', auth, (req, res) => {
  const { where, params } = leadFilters(req);
  const limit = Math.min(Number(req.query.limit) || 50, 500);
  const page = Math.max(Number(req.query.page) || 1, 1);
  const order = SORTS[req.query.sort] || SORTS.received;
  const total = q.get(`SELECT COUNT(*) n FROM leads l WHERE ${where}`, ...params).n;
  const rows = q.all(`SELECT l.id,l.lead_code,l.received_date,l.client_name,l.company_name,l.product,l.division,l.contact_number,l.inquiry_type,
      l.stage,l.priority,l.quotation_no,l.quotation_value,l.next_follow_up,l.owner_id,u.name owner_name,l.source,l.last_activity,
      (SELECT COUNT(*) FROM attachments a WHERE a.lead_id=l.id) files
    FROM leads l LEFT JOIN users u ON u.id=l.owner_id WHERE ${where} ORDER BY ${order} LIMIT ? OFFSET ?`, ...params, limit, (page - 1) * limit);
  res.json({ total, page, limit, rows });
});

app.get('/api/leads.csv', auth, (req, res) => {
  const { where, params } = leadFilters(req);
  const rows = q.all(`SELECT l.*, u.name owner_name FROM leads l LEFT JOIN users u ON u.id=l.owner_id WHERE ${where} ORDER BY l.received_date DESC`, ...params);
  const cols = [['lead_code', 'Lead ID'], ['received_date', 'Received Date'], ['client_name', 'Client Name'], ['company_name', 'Company Name'], ['project_location', 'Project Location'],
    ['inquiry_type', 'Inquiry Type'], ['division', 'Division'], ['product', 'Product'], ['contact_person', 'Contact Person'], ['contact_number', 'Contact Number'], ['contact_email', 'Contact Email'],
    ['directed_to', 'Directed To'], ['owner_name', 'Sales'], ['stage', 'Stage'], ['priority', 'Priority'], ['quotation_no', 'Quotation No'], ['quotation_date', 'Quotation Date'],
    ['quotation_value', 'Quotation Value (AED)'], ['next_follow_up', 'Next Follow-up'], ['lost_reason', 'Lost Reason'], ['closed_date', 'Closed Date'], ['source', 'Created Via'], ['last_activity', 'Last Activity']]
    .map(([key, label]) => ({ key, label }));
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="leads-${today()}.csv"` });
  res.send(toCSV(rows, cols));
});

function loadVisibleLead(req) {
  const lead = L.getLead(Number(req.params.id));
  if (!lead || !L.canView(req.user, lead)) throw L.httpErr(404, 'Lead not found');
  return lead;
}
app.get('/api/leads/:id', auth, wrap((req, res) => {
  const lead = loadVisibleLead(req);
  const activities = q.all('SELECT a.*, u.name user_name FROM activities a LEFT JOIN users u ON u.id=a.user_id WHERE lead_id=? ORDER BY a.id DESC', lead.id);
  const files = q.all('SELECT f.id,f.filename,f.mime,f.size,f.created_at,u.name user_name FROM attachments f LEFT JOIN users u ON u.id=f.user_id WHERE lead_id=? ORDER BY f.id DESC', lead.id);
  res.json({ lead, activities, files, canEdit: L.canEdit(req.user, lead), canDelete: req.user.role === 'admin' });
}));
app.post('/api/leads', auth, wrap((req, res) => {
  const { note, ...data } = req.body || {};
  res.json(L.createLead(data, req.user, { source: 'Manual', note: note ? String(note).slice(0, 5000) : null }));
}));
app.put('/api/leads/:id', auth, wrap((req, res) => res.json(L.updateLead(Number(req.params.id), req.body || {}, req.user))));
app.delete('/api/leads/:id', auth, role('admin'), wrap((req, res) => {
  const id = Number(req.params.id);
  for (const f of q.all('SELECT stored_name FROM attachments WHERE lead_id=?', id)) fs.rmSync(path.join(L.UPLOAD_DIR, f.stored_name), { force: true });
  q.run('DELETE FROM leads WHERE id=?', id);
  res.json({ ok: true });
}));
app.post('/api/leads/:id/notes', auth, wrap((req, res) => {
  const lead = loadVisibleLead(req);
  const body = String(req.body?.body || '').trim();
  if (!body) return res.status(400).json({ error: 'Write something first' });
  L.logActivity(lead.id, req.user.id, 'note', body.slice(0, 5000));
  const fu = req.body?.next_follow_up;
  if (fu && L.canEdit(req.user, lead)) L.updateLead(lead.id, { next_follow_up: fu }, req.user);
  else q.run("UPDATE leads SET last_activity=?, updated_at=datetime('now') WHERE id=?", today(), lead.id);
  res.json({ ok: true });
}));

// bulk update (board drag & drop, mass reassign)
app.post('/api/leads/bulk', auth, wrap((req, res) => {
  const { ids = [], changes = {} } = req.body || {};
  const allowed = {};
  for (const k of ['stage', 'owner_id', 'priority', 'next_follow_up', 'lost_reason']) if (k in changes) allowed[k] = changes[k];
  let ok = 0; const errors = [];
  for (const id of ids.slice(0, 500)) {
    try { L.updateLead(Number(id), allowed, req.user); ok++; } catch (e) { errors.push({ id, error: e.message }); }
  }
  res.json({ ok, errors });
}));

// ---------------------------------------------------------------- files
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024, files: 10 } });
app.post('/api/leads/:id/files', auth, upload.array('files', 10), wrap((req, res) => {
  const lead = loadVisibleLead(req);
  if (!req.files?.length) return res.status(400).json({ error: 'No file received' });
  const ids = req.files.map(f => L.saveAttachment(lead.id, req.user.id, Buffer.from(f.originalname, 'latin1').toString('utf8'), f.buffer, f.mimetype));
  res.json({ ids });
}));
app.get('/api/files/:id', auth, wrap((req, res) => {
  const f = q.get('SELECT * FROM attachments WHERE id=?', Number(req.params.id));
  if (!f) return res.status(404).end();
  const lead = L.getLead(f.lead_id);
  if (!lead || !L.canView(req.user, lead)) return res.status(404).end();
  const inline = req.query.view === '1' && /^(application\/pdf|image\/(png|jpe?g|gif|webp))$/.test(f.mime);
  res.set('Content-Type', inline ? f.mime : 'application/octet-stream');
  res.set('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.filename)}`);
  res.sendFile(path.join(L.UPLOAD_DIR, f.stored_name));
}));
app.delete('/api/files/:id', auth, wrap((req, res) => {
  const f = q.get('SELECT * FROM attachments WHERE id=?', Number(req.params.id));
  if (!f) return res.status(404).json({ error: 'Not found' });
  if (req.user.role === 'sales' && f.user_id !== req.user.id) return res.status(403).json({ error: 'Only the uploader or a manager can delete this file' });
  fs.rmSync(path.join(L.UPLOAD_DIR, f.stored_name), { force: true });
  q.run('DELETE FROM attachments WHERE id=?', f.id);
  L.logActivity(f.lead_id, req.user.id, 'file', `Deleted ${f.filename}`);
  res.json({ ok: true });
}));

// ---------------------------------------------------------------- dashboard
app.get('/api/dashboard', auth, (req, res) => {
  const v = L.visibilitySql(req.user);
  const where = [v.sql]; const params = [...v.params];
  if (req.query.from) { where.push('l.received_date>=?'); params.push(req.query.from); }
  if (req.query.to) { where.push('l.received_date<=?'); params.push(req.query.to); }
  if (req.query.owner) { where.push('l.owner_id=?'); params.push(Number(req.query.owner)); }
  const W = where.join(' AND ');
  const t = today();
  const agg = `COUNT(*) total, SUM(stage='Won') won, SUM(stage='Lost') lost, SUM(stage NOT IN ('Won','Lost')) open,
    SUM(stage NOT IN ('Won','Lost') AND next_follow_up IS NOT NULL AND next_follow_up < '${t}') overdue,
    SUM(quote_count>0 OR stage IN ('Quoted','Negotiation','Won')) quoted,
    ROUND(SUM(CASE WHEN stage NOT IN ('Won','Lost') THEN COALESCE(quotation_value,0) END)) pipeline,
    ROUND(SUM(CASE WHEN stage='Won' THEN COALESCE(quotation_value,0) END)) won_value`;
  res.json({
    totals: q.get(`SELECT ${agg}, ROUND(AVG(CASE WHEN closed_date IS NOT NULL THEN julianday(closed_date)-julianday(received_date) END),1) avg_days_close FROM leads l WHERE ${W}`, ...params),
    byStage: q.all(`SELECT stage k, COUNT(*) n FROM leads l WHERE ${W} GROUP BY stage`, ...params),
    byOwner: q.all(`SELECT COALESCE(u.name,'Unassigned') k, ${agg.replace(/\b(stage|next_follow_up|quote_count|quotation_value)\b/g, 'l.$1')} FROM leads l LEFT JOIN users u ON u.id=l.owner_id WHERE ${W} GROUP BY k ORDER BY total DESC`, ...params),
    bySource: q.all(`SELECT COALESCE(inquiry_type,'(not set)') k, ${agg} FROM leads l WHERE ${W} GROUP BY k ORDER BY total DESC`, ...params),
    byDivision: q.all(`SELECT COALESCE(division,'(not set)') k, ${agg} FROM leads l WHERE ${W} GROUP BY k ORDER BY total DESC`, ...params),
    byMonth: q.all(`SELECT substr(received_date,1,7) k, COUNT(*) total, SUM(stage='Won') won, SUM(stage='Lost') lost FROM leads l WHERE ${W} GROUP BY k ORDER BY k DESC LIMIT 12`, ...params).reverse(),
    lostReasons: q.all(`SELECT COALESCE(lost_reason,'(not given)') k, COUNT(*) n FROM leads l WHERE ${W} AND stage='Lost' GROUP BY k ORDER BY n DESC`, ...params),
    myDue: q.get(`SELECT COUNT(*) n FROM leads WHERE owner_id=? AND stage NOT IN ('Won','Lost') AND next_follow_up<=?`, req.user.id, t).n,
  });
});

// ---------------------------------------------------------------- admin: settings & import
app.get('/api/settings', auth, role('admin'), (req, res) => {
  res.json({
    sales_see_all: getSetting('sales_see_all', '0'), intake_keywords: getSetting('intake_keywords', 'quotation,qtn,quote'),
    intake_require_pdf: getSetting('intake_require_pdf', '1'), intake_api_key: getSetting('intake_api_key'),
    graph: graph.status(), internal_domains: process.env.INTERNAL_DOMAINS || '',
    recentIntake: q.all('SELECT i.*, l.lead_code FROM intake_log i LEFT JOIN leads l ON l.id=i.lead_id ORDER BY i.created_at DESC LIMIT 20'),
  });
});
app.put('/api/settings', auth, role('admin'), (req, res) => {
  const b = req.body || {};
  if ('sales_see_all' in b) setSetting('sales_see_all', b.sales_see_all ? '1' : '0');
  if ('intake_keywords' in b) setSetting('intake_keywords', String(b.intake_keywords).toLowerCase());
  if ('intake_require_pdf' in b) setSetting('intake_require_pdf', b.intake_require_pdf ? '1' : '0');
  if (b.regenerate_api_key) setSetting('intake_api_key', randomToken(24));
  res.json({ ok: true });
});
app.post('/api/import', auth, role('admin'), upload.single('file'), wrap((req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Choose a CSV file' });
  const rows = parseCSV(req.file.buffer.toString('utf8'));
  res.json(importLeadRows(rows, req.user));
}));
app.post('/api/graph/poll', auth, role('admin'), wrap(async (req, res) => res.json(await graph.pollNow())));

// ---------------------------------------------------------------- quotation intake webhook (Power Automate / scripts)
// POST /api/intake/quotation  header: X-Api-Key: <key from Settings>
// JSON: { messageId, from, to:[..], cc:[..], subject, sentAt, webLink, conversationId, attachments:[{name, contentType, contentBase64}] }
app.post('/api/intake/quotation', express.json({ limit: '40mb' }), wrap((req, res) => {
  const key = getSetting('intake_api_key');
  if (!key || req.get('X-Api-Key') !== key) return res.status(401).json({ error: 'Bad API key' });
  const b = req.body || {};
  const toList = v => Array.isArray(v) ? v : String(v || '').split(/[;,]/);
  const msg = {
    messageId: b.messageId, from: b.from, to: toList(b.to), cc: toList(b.cc), subject: b.subject, sentAt: b.sentAt,
    webLink: b.webLink, conversationId: b.conversationId,
    attachments: (b.attachments || []).map(a => ({ name: a.name, contentType: a.contentType, buffer: Buffer.from(a.contentBase64 || a.contentBytes || '', 'base64') })),
  };
  res.json(L.processQuotationEmail(msg));
}));

// ---------------------------------------------------------------- errors
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'File is larger than 25 MB' : err.message });
  if (!err.status) console.error(err);
  res.status(err.status || 500).json({ error: err.status ? err.message : 'Something went wrong' });
});

app.listen(PORT, () => {
  console.log(`${APP_NAME} running on http://localhost:${PORT}`);
  graph.start();
});
