// Lead domain logic: validation, permissions, change log, quotation intake
const path = require('path');
const fs = require('fs');
const { q, DATA_DIR, getSetting } = require('./db');
const { today, randomToken } = require('./util');

const STAGES = ['New', 'Contacted', 'Quoted', 'Follow-up', 'Negotiation', 'Won', 'Lost'];
const OPEN_STAGES = STAGES.filter(s => s !== 'Won' && s !== 'Lost');
const LISTS = {
  stages: STAGES,
  priorities: ['Hot', 'Warm', 'Cold'],
  locations: ['Dubai', 'Abu Dhabi', 'Al Ain', 'Sharjah', 'Ajman', 'Ras Al Khaimah', 'Umm Al Quwain', 'Fujairah', 'Qatar', 'Saudi', 'Oman', 'Other'],
  inquiryTypes: ['Landline Call', 'WhatsApp (Marketing)', 'Email', 'Quotation Email (Auto)', 'Walk-in', 'Website', 'Referral', 'Social Media', 'Other'],
  divisions: ['Sanitary', 'Kitchen', 'Tiles', 'Flooring', 'Ironmongery', 'Mixed'],
  lostReasons: ['Price', 'No response', 'Chose competitor', 'Product not available', 'Delivery time', 'Project cancelled', 'Duplicate', 'Other'],
};

// field -> label (for change log); order = form order
const FIELDS = {
  received_date: 'Received date', client_name: 'Client name', company_name: 'Company', project_location: 'Project location',
  inquiry_type: 'Inquiry type', division: 'Division', product: 'Product', contact_person: 'Contact person',
  contact_number: 'Contact number', contact_email: 'Contact email', directed_to: 'Directed to', owner_id: 'Sales owner',
  stage: 'Stage', priority: 'Priority', quotation_no: 'Quotation no', quotation_date: 'Quotation date',
  quotation_value: 'Quotation value (AED)', next_follow_up: 'Next follow-up', lost_reason: 'Lost reason',
};

const isDate = v => /^\d{4}-\d{2}-\d{2}$/.test(v);

function clean(input) {
  const out = {};
  for (const k of Object.keys(FIELDS)) {
    if (!(k in input)) continue;
    let v = input[k];
    if (v === undefined) continue;
    if (typeof v === 'string') v = v.trim();
    if (v === '') v = null;
    if (k === 'owner_id') v = v === null ? null : Number(v) || null;
    if (k === 'quotation_value') v = v === null ? null : Number(String(v).replace(/[^\d.]/g, '')) || null;
    if (['received_date', 'quotation_date', 'next_follow_up'].includes(k) && v !== null && !isDate(v)) throw httpErr(400, `${FIELDS[k]} must be a date`);
    if (k === 'stage' && v !== null && !STAGES.includes(v)) throw httpErr(400, 'Unknown stage');
    if (k === 'contact_email' && v) v = v.toLowerCase();
    if (typeof v === 'string' && v.length > 2000) v = v.slice(0, 2000);
    out[k] = v;
  }
  return out;
}

function httpErr(status, message) { const e = new Error(message); e.status = status; return e; }

const salesSeeAll = () => getSetting('sales_see_all', '0') === '1';

function canView(user, lead) {
  if (user.role !== 'sales' || salesSeeAll()) return true;
  return lead.owner_id === user.id || lead.owner_id === null || lead.created_by === user.id;
}
function canEdit(user, lead) {
  if (user.role !== 'sales') return true;
  return lead.owner_id === user.id || lead.owner_id === null || lead.created_by === user.id;
}
// SQL fragment limiting what a sales user may see
function visibilitySql(user) {
  if (user.role !== 'sales' || salesSeeAll()) return { sql: '1=1', params: [] };
  return { sql: '(l.owner_id = ? OR l.owner_id IS NULL OR l.created_by = ?)', params: [user.id, user.id] };
}

const userName = id => (id ? (q.get('SELECT name FROM users WHERE id=?', id)?.name || `#${id}`) : '—');
const fmt = (k, v) => (v === null || v === undefined || v === '' ? '—' : k === 'owner_id' ? userName(v) : String(v));

function logActivity(leadId, userId, type, body) {
  q.run('INSERT INTO activities(lead_id,user_id,type,body) VALUES(?,?,?,?)', leadId, userId || null, type, body);
}

// Business rules applied on every create/update
function applyRules(next, prev = {}) {
  const t = today();
  const wasClosed = ['Won', 'Lost'].includes(prev.stage);
  const isClosed = ['Won', 'Lost'].includes(next.stage);
  if (isClosed && !wasClosed) { next.closed_date = t; next.next_follow_up = null; }
  if (!isClosed && wasClosed) next.closed_date = null;
  if (next.stage === 'Lost' && !next.lost_reason) throw httpErr(400, 'Please choose a Lost reason');
  if (next.stage !== 'Lost') next.lost_reason = null;
  if (next.stage === 'Quoted' && prev.stage !== 'Quoted') {
    if (!next.quotation_date) next.quotation_date = t;
    if (!next.quote_count) next.quote_count = 1;
    if (!next.next_follow_up) next.next_follow_up = today(3);
  }
  next.last_activity = t;
  return next;
}

function createLead(data, user, { source = 'Manual', note = null } = {}) {
  const d = clean(data);
  if (!d.client_name) throw httpErr(400, 'Client name is required');
  d.stage = d.stage || 'New';
  d.priority = d.priority || 'Warm';
  d.received_date = d.received_date || today();
  if (user && user.role === 'sales' && !('owner_id' in d)) d.owner_id = user.id;
  applyRules(d);
  const cols = Object.keys(d).concat(['source', 'created_by', 'quote_count', 'closed_date', 'last_activity'].filter(c => !(c in d)));
  const row = { ...d, source, created_by: user ? user.id : null, quote_count: d.quote_count || 0 };
  const uniq = [...new Set(cols)];
  const r = q.run(`INSERT INTO leads(${uniq.join(',')}) VALUES(${uniq.map(() => '?').join(',')})`, ...uniq.map(c => row[c] ?? null));
  const id = Number(r.lastInsertRowid);
  q.run('UPDATE leads SET lead_code=? WHERE id=?', 'CM-L-' + String(id).padStart(5, '0'), id);
  logActivity(id, user?.id, 'system', `Lead created (${source})`);
  if (note) logActivity(id, user?.id, 'note', note);
  return getLead(id);
}

function updateLead(id, data, user) {
  const prev = getLead(id);
  if (!prev) throw httpErr(404, 'Lead not found');
  if (!canEdit(user, prev)) throw httpErr(403, 'You can only edit your own leads');
  const d = clean(data);
  const next = { ...prev, ...d };
  if (!next.client_name) throw httpErr(400, 'Client name is required');
  applyRules(next, prev);
  const changed = Object.keys(FIELDS).concat(['closed_date', 'quotation_date', 'quote_count', 'next_follow_up', 'lost_reason'])
    .filter((k, i, a) => a.indexOf(k) === i)
    .filter(k => (prev[k] ?? null) !== (next[k] ?? null));
  if (changed.length) {
    q.run(`UPDATE leads SET ${changed.map(k => `${k}=?`).join(',')}, last_activity=?, updated_at=datetime('now') WHERE id=?`,
      ...changed.map(k => next[k] ?? null), next.last_activity, id);
    const lines = changed.filter(k => FIELDS[k]).map(k => `${FIELDS[k]}: ${fmt(k, prev[k])} → ${fmt(k, next[k])}`);
    if (lines.length) logActivity(id, user.id, 'change', lines.join('\n'));
  }
  return getLead(id);
}

function getLead(id) {
  return q.get(`SELECT l.*, u.name AS owner_name, c.name AS created_by_name FROM leads l
    LEFT JOIN users u ON u.id=l.owner_id LEFT JOIN users c ON c.id=l.created_by WHERE l.id=?`, id) || null;
}

// ---------------------------------------------------------------- attachments
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const ALLOWED_EXT = ['.pdf', '.jpg', '.jpeg', '.png', '.webp', '.gif', '.heic', '.doc', '.docx', '.xls', '.xlsx', '.xlsm', '.csv', '.txt', '.ppt', '.pptx', '.dwg', '.dxf', '.zip', '.msg', '.eml'];

function saveAttachment(leadId, userId, originalName, buffer, mime) {
  const ext = path.extname(originalName).toLowerCase();
  if (!ALLOWED_EXT.includes(ext)) throw httpErr(400, `File type ${ext || '(none)'} is not allowed`);
  const stored = randomToken(16) + ext;
  fs.writeFileSync(path.join(UPLOAD_DIR, stored), buffer);
  const safeName = path.basename(originalName).replace(/[^\w.\- ()&]+/g, '_').slice(0, 180);
  const r = q.run('INSERT INTO attachments(lead_id,user_id,filename,stored_name,mime,size) VALUES(?,?,?,?,?,?)',
    leadId, userId || null, safeName, stored, mime || 'application/octet-stream', buffer.length);
  logActivity(leadId, userId, 'file', `Uploaded ${safeName}`);
  q.run("UPDATE leads SET last_activity=?, updated_at=datetime('now') WHERE id=?", today(), leadId);
  return Number(r.lastInsertRowid);
}

// ---------------------------------------------------------------- quotation email intake
const internalDomains = () => (process.env.INTERNAL_DOMAINS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
const isInternal = email => internalDomains().some(d => email.toLowerCase().endsWith('@' + d) || email.toLowerCase().endsWith('.' + d));

function extractQuoteNo(subject) {
  if (subject.includes('|')) { const p = subject.split('|').map(s => s.trim()); if (p[1]) return p[1].slice(0, 60); }
  const m = subject.match(/\b(?:QTN|QUO|QT|CMQ|SQ|Q)[\s\-#:/]*\d{3,}[\w\-/]*/i);
  return m ? m[0].trim() : null;
}

/**
 * msg = { messageId, from, to:[], cc:[], subject, sentAt, webLink, conversationId, attachments:[{name, contentType, buffer}] }
 */
function processQuotationEmail(msg) {
  const id = msg.messageId || `${msg.from}|${msg.subject}|${msg.sentAt}`;
  if (q.get('SELECT 1 FROM intake_log WHERE message_id=?', id)) return { skipped: 'duplicate' };
  const subject = (msg.subject || '').trim();
  const keywords = (getSetting('intake_keywords', 'quotation,qtn,quote') || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  const pdfs = (msg.attachments || []).filter(a => /\.pdf$/i.test(a.name || ''));
  const requirePdf = getSetting('intake_require_pdf', '1') === '1';
  const done = (result, leadId = null) => { q.run('INSERT OR IGNORE INTO intake_log(message_id,lead_id,result) VALUES(?,?,?)', id, leadId, result); return { result, leadId }; };

  if (!keywords.some(k => subject.toLowerCase().includes(k))) return done('ignored: no keyword');
  if (requirePdf && !pdfs.length) return done('ignored: no PDF');

  const recipients = [...(msg.to || []), ...(msg.cc || [])].map(s => String(s).trim().toLowerCase()).filter(s => s.includes('@'));
  const client = recipients.find(e => !isInternal(e));
  if (!client) return done('ignored: no external recipient');

  const sender = q.get('SELECT * FROM users WHERE email=? AND active=1', String(msg.from || '').toLowerCase());
  const quoteNo = extractQuoteNo(subject) || subject.slice(0, 60);
  const t = today();

  return q.tx(() => {
    let lead = q.get(`SELECT * FROM leads WHERE contact_email=? AND stage NOT IN ('Won','Lost') ORDER BY id DESC LIMIT 1`, client);
    let created = false;
    if (lead) {
      const prevStage = lead.stage;
      q.run(`UPDATE leads SET stage=CASE WHEN stage IN ('Negotiation') THEN stage ELSE 'Quoted' END, quotation_no=?, quotation_date=?, quote_count=quote_count+1,
             next_follow_up=?, last_activity=?, owner_id=COALESCE(owner_id, ?), updated_at=datetime('now') WHERE id=?`,
        quoteNo, t, today(3), t, sender?.id ?? null, lead.id);
      if (prevStage !== 'Quoted' && prevStage !== 'Negotiation') logActivity(lead.id, sender?.id, 'change', `Stage: ${prevStage} → Quoted`);
    } else {
      const [local, domain = ''] = client.split('@');
      const freeMail = /^(gmail|yahoo|hotmail|outlook|live|icloud|aol|proton)/i.test(domain);
      lead = createLead({
        client_name: local.replace(/[._\-]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase()),
        company_name: freeMail ? null : domain.split('.')[0].toUpperCase(),
        contact_email: client, inquiry_type: 'Quotation Email (Auto)', stage: 'Quoted',
        quotation_no: quoteNo, owner_id: sender?.id ?? null,
      }, sender ? { ...sender } : null, { source: 'Email (Auto)' });
      created = true;
    }
    const body = [`Quotation ${quoteNo} emailed to ${client} by ${sender ? sender.name : msg.from}`,
      `Subject: ${subject}`, msg.webLink ? `Email: ${msg.webLink}` : null].filter(Boolean).join('\n');
    logActivity(lead.id, sender?.id, 'email', body);
    if (msg.conversationId) q.run('UPDATE leads SET email_conversation_id=COALESCE(email_conversation_id,?) WHERE id=?', msg.conversationId, lead.id);
    for (const a of pdfs) saveAttachment(lead.id, sender?.id, a.name, a.buffer, a.contentType || 'application/pdf');
    done(created ? 'created' : 'updated', lead.id);
    return { result: created ? 'created' : 'updated', leadId: lead.id };
  });
}

module.exports = {
  STAGES, OPEN_STAGES, LISTS, FIELDS, httpErr, canView, canEdit, visibilitySql, createLead, updateLead, getLead,
  logActivity, saveAttachment, UPLOAD_DIR, ALLOWED_EXT, processQuotationEmail, salesSeeAll,
};
