// SQLite database (Node's built-in node:sqlite — no native modules to compile)
const path = require('path');
const fs = require('fs');
process.removeAllListeners('warning'); // hide the "experimental" notice
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'storage');
fs.mkdirSync(path.join(DATA_DIR, 'uploads'), { recursive: true });

const db = new DatabaseSync(path.join(DATA_DIR, 'leads.db'));
db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL,
  email TEXT COLLATE NOCASE,
  role TEXT NOT NULL DEFAULT 'sales' CHECK (role IN ('admin','manager','sales')),
  password_hash TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  must_change INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_login TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS leads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_code TEXT UNIQUE,
  received_date TEXT NOT NULL DEFAULT (date('now')),
  client_name TEXT NOT NULL,
  company_name TEXT,
  project_location TEXT,
  inquiry_type TEXT,
  division TEXT,
  product TEXT,
  contact_person TEXT,
  contact_number TEXT,
  contact_email TEXT COLLATE NOCASE,
  directed_to TEXT,
  owner_id INTEGER REFERENCES users(id),
  stage TEXT NOT NULL DEFAULT 'New',
  priority TEXT DEFAULT 'Warm',
  quotation_no TEXT,
  quotation_date TEXT,
  quotation_value REAL,
  quote_count INTEGER NOT NULL DEFAULT 0,
  next_follow_up TEXT,
  last_activity TEXT,
  lost_reason TEXT,
  closed_date TEXT,
  source TEXT NOT NULL DEFAULT 'Manual',
  email_conversation_id TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ix_leads_stage ON leads(stage);
CREATE INDEX IF NOT EXISTS ix_leads_owner ON leads(owner_id);
CREATE INDEX IF NOT EXISTS ix_leads_follow ON leads(next_follow_up);
CREATE INDEX IF NOT EXISTS ix_leads_email ON leads(contact_email);

CREATE TABLE IF NOT EXISTS activities (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id),
  type TEXT NOT NULL,           -- note | change | email | file | system
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ix_act_lead ON activities(lead_id);

CREATE TABLE IF NOT EXISTS attachments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id),
  filename TEXT NOT NULL,
  stored_name TEXT NOT NULL,
  mime TEXT,
  size INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);

CREATE TABLE IF NOT EXISTS intake_log (
  message_id TEXT PRIMARY KEY,
  lead_id INTEGER,
  result TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);

// Small helpers so the rest of the code stays readable
const q = {
  get: (sql, ...p) => db.prepare(sql).get(...p),
  all: (sql, ...p) => db.prepare(sql).all(...p),
  run: (sql, ...p) => db.prepare(sql).run(...p),
  tx(fn) {
    db.exec('BEGIN');
    try { const r = fn(); db.exec('COMMIT'); return r; }
    catch (e) { db.exec('ROLLBACK'); throw e; }
  },
};
const getSetting = (k, d = null) => { const r = q.get('SELECT value FROM settings WHERE key=?', k); return r ? r.value : d; };
const setSetting = (k, v) => q.run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', k, String(v));

module.exports = { db, q, DATA_DIR, getSetting, setSetting };
