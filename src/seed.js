// First-run setup: admin account, staff accounts, existing leads
const path = require('path');
const fs = require('fs');
const bcrypt = require('bcryptjs');
const { q, DATA_DIR, getSetting, setSetting } = require('./db');
const { tempPassword, parseCSV, toCSV, randomToken } = require('./util');
const L = require('./leads');

const SEED_DIR = path.join(__dirname, '..', 'seed');

function userByName(name) {
  if (!name) return null;
  return q.get('SELECT id FROM users WHERE lower(name)=lower(?)', name.trim())?.id ?? null;
}

// rows: objects with headers like data/leads.csv OR the app's own CSV export
function importLeadRows(rows, actor = null) {
  const pick = (r, ...keys) => { for (const k of keys) if (r[k] !== undefined && r[k] !== '') return r[k]; return null; };
  const normDate = v => {
    if (!v) return null;
    if (/^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0, 10);
    const m = v.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/); // dd/mm/yyyy
    if (m) return `${m[3].length === 2 ? '20' + m[3] : m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    return null;
  };
  let created = 0; const errors = [];
  q.tx(() => {
    rows.forEach((r, i) => {
      try {
        const client = pick(r, 'ClientName', 'Client Name');
        if (!client) return;
        const stage = pick(r, 'Stage') || 'Contacted';
        const salesName = pick(r, 'SalesName', 'Sales');
        const received = normDate(pick(r, 'ReceivedDate', 'Received Date'));
        const data = {
          received_date: received, client_name: client, company_name: pick(r, 'CompanyName', 'Company Name'),
          project_location: pick(r, 'ProjectLocation', 'Project Location'), inquiry_type: pick(r, 'InquiryType', 'Inquiry Type'),
          division: pick(r, 'Division'), product: pick(r, 'Product'), contact_person: pick(r, 'ContactPerson', 'Contact Person'),
          contact_number: pick(r, 'ContactNumber', 'Contact Number'), contact_email: pick(r, 'ContactEmail', 'Contact Email'),
          directed_to: pick(r, 'DirectedTo', 'Directed To'), owner_id: userByName(salesName),
          stage: L.STAGES.includes(stage) ? stage : 'Contacted', priority: pick(r, 'Priority'),
          quotation_no: pick(r, 'QuotationNo', 'Quotation No'), quotation_value: pick(r, 'QuotationValue', 'Quotation Value (AED)'),
          next_follow_up: normDate(pick(r, 'Next Follow-up')), lost_reason: pick(r, 'LostReason', 'Lost Reason'),
        };
        if (data.stage === 'Lost' && !data.lost_reason) data.lost_reason = /no\s*resp|not\s*respond/i.test(pick(r, 'Remarks') || '') ? 'No response' : 'Other';
        const lead = L.createLead(data, actor, { source: 'Excel import' });
        // imported history keeps its original dates
        q.run('UPDATE leads SET created_by=NULL, last_activity=?, closed_date=CASE WHEN stage IN (\'Won\',\'Lost\') THEN ? ELSE NULL END, next_follow_up=? WHERE id=?',
          received || lead.received_date, received || lead.received_date, data.next_follow_up, lead.id);
        const remarks = pick(r, 'Remarks');
        if (remarks) L.logActivity(lead.id, null, 'note', `[From Excel tracker] ${remarks}`);
        created++;
      } catch (e) { errors.push({ row: i + 2, error: e.message }); }
    });
  });
  return { created, errors };
}

function bootstrap() {
  if (!getSetting('intake_api_key')) setSetting('intake_api_key', randomToken(24));
  if (q.get('SELECT COUNT(*) n FROM users').n > 0) return;

  const logins = [];
  const adminUser = (process.env.ADMIN_USERNAME || 'admin').toLowerCase();
  const adminPw = process.env.ADMIN_PASSWORD || tempPassword();
  q.run('INSERT INTO users(username,name,email,role,password_hash,must_change) VALUES(?,?,?,?,?,1)',
    adminUser, process.env.ADMIN_NAME || 'Administrator', (process.env.ADMIN_EMAIL || '').toLowerCase() || null, 'admin', bcrypt.hashSync(adminPw, 10));
  logins.push({ name: process.env.ADMIN_NAME || 'Administrator', username: adminUser, password: adminPw, role: 'admin' });

  const staffFile = path.join(SEED_DIR, 'staff.csv');
  if (fs.existsSync(staffFile)) {
    const taken = new Set([adminUser]);
    for (const s of parseCSV(fs.readFileSync(staffFile, 'utf8'))) {
      if (!s.Name) continue;
      let un = s.Username || s.Name.toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.|\.$/g, '');
      while (taken.has(un)) un += '1';
      taken.add(un);
      const pw = tempPassword();
      const roleName = ['admin', 'manager', 'sales'].includes((s.Role || '').toLowerCase()) ? s.Role.toLowerCase() : 'sales';
      q.run('INSERT INTO users(username,name,email,role,password_hash,must_change) VALUES(?,?,?,?,?,1)',
        un, s.Name.trim(), (s.Email || '').trim().toLowerCase() || null, roleName, bcrypt.hashSync(pw, 10));
      logins.push({ name: s.Name.trim(), username: un, password: pw, role: roleName });
    }
  }

  const leadsFile = path.join(SEED_DIR, 'leads.csv');
  let imported = 0;
  if (fs.existsSync(leadsFile) && q.get('SELECT COUNT(*) n FROM leads').n === 0) {
    const r = importLeadRows(parseCSV(fs.readFileSync(leadsFile, 'utf8')));
    imported = r.created;
    if (r.errors.length) console.warn('Import errors:', r.errors.slice(0, 10));
  }

  const out = path.join(DATA_DIR, 'initial-logins.csv');
  fs.writeFileSync(out, toCSV(logins, [{ key: 'name', label: 'Name' }, { key: 'username', label: 'Username' }, { key: 'password', label: 'Temporary password' }, { key: 'role', label: 'Role' }]));
  console.log('\n=== FIRST RUN ===');
  console.log(`Created ${logins.length} user accounts and imported ${imported} leads.`);
  console.log(`Admin login -> username: ${adminUser}  password: ${adminPw}`);
  console.log(`All temporary logins saved to: ${out}`);
  console.log('Everyone must set a new password at first login. Delete that file after handing out the logins.\n');
}

module.exports = { bootstrap, importLeadRows };
