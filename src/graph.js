// Microsoft 365 (Outlook) integration via Microsoft Graph — optional.
// 1) Polls mailboxes for quotation emails and turns them into leads.
// 2) Sends each salesperson a daily follow-up digest by email.
// Needs an Entra ID app with APPLICATION permissions Mail.Read (+ Mail.Send for digests), admin-consented.
// IT should restrict it to the right mailboxes with an Exchange application access policy.
const { q, getSetting, setSetting } = require('./db');
const { today, nowLocal } = require('./util');
const L = require('./leads');

const cfg = {
  tenant: process.env.GRAPH_TENANT_ID,
  clientId: process.env.GRAPH_CLIENT_ID,
  secret: process.env.GRAPH_CLIENT_SECRET,
  // comma list of mailboxes to watch. Intake mailbox (Bcc'd by an Exchange rule) -> folder "inbox";
  // or each salesperson's own mailbox -> folder "sentitems"
  mailboxes: (process.env.GRAPH_MAILBOXES || '').split(',').map(s => s.trim()).filter(Boolean),
  folder: process.env.GRAPH_FOLDER || 'inbox',
  pollMinutes: Number(process.env.GRAPH_POLL_MINUTES || 5),
  digestFrom: process.env.DIGEST_FROM_MAILBOX || '',
  digestTime: process.env.DIGEST_TIME || '08:30',
  appUrl: process.env.APP_URL || '',
};
const enabled = () => !!(cfg.tenant && cfg.clientId && cfg.secret);
let lastRun = null; let lastError = null; let token = null; let tokenExp = 0;

async function getToken() {
  if (token && Date.now() < tokenExp - 60000) return token;
  const r = await fetch(`https://login.microsoftonline.com/${cfg.tenant}/oauth2/v2.0/token`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.secret, scope: 'https://graph.microsoft.com/.default', grant_type: 'client_credentials' }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(`Token error: ${j.error_description || j.error || r.status}`);
  token = j.access_token; tokenExp = Date.now() + j.expires_in * 1000;
  return token;
}
async function g(pathOrUrl, opts = {}) {
  const url = pathOrUrl.startsWith('http') ? pathOrUrl : `https://graph.microsoft.com/v1.0${pathOrUrl}`;
  const r = await fetch(url, { ...opts, headers: { Authorization: `Bearer ${await getToken()}`, 'Content-Type': 'application/json', ...(opts.headers || {}) } });
  if (r.status === 202 || r.status === 204) return {};
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Graph ${r.status}: ${j.error?.message || url}`);
  return j;
}

async function pollMailbox(mbx) {
  const key = `graph_last_${mbx.toLowerCase()}`;
  const since = getSetting(key) || new Date(Date.now() - 24 * 3600000).toISOString();
  const dateField = cfg.folder === 'sentitems' ? 'sentDateTime' : 'receivedDateTime';
  let url = `/users/${encodeURIComponent(mbx)}/mailFolders/${cfg.folder}/messages?$filter=${dateField} gt ${since} and hasAttachments eq true` +
    `&$orderby=${dateField} asc&$top=25&$select=id,internetMessageId,subject,from,sender,toRecipients,ccRecipients,sentDateTime,receivedDateTime,webLink,conversationId`;
  const results = []; let newest = since;
  while (url) {
    const page = await g(url);
    for (const m of page.value || []) {
      const atts = await g(`/users/${encodeURIComponent(mbx)}/messages/${m.id}/attachments`);
      const files = (atts.value || []).filter(a => a['@odata.type'] === '#microsoft.graph.fileAttachment')
        .map(a => ({ name: a.name, contentType: a.contentType, buffer: Buffer.from(a.contentBytes || '', 'base64') }));
      const msg = {
        messageId: m.internetMessageId || m.id,
        from: (m.from || m.sender)?.emailAddress?.address || mbx,
        to: (m.toRecipients || []).map(r => r.emailAddress.address),
        cc: (m.ccRecipients || []).map(r => r.emailAddress.address),
        subject: m.subject, sentAt: m.sentDateTime, webLink: m.webLink, conversationId: m.conversationId, attachments: files,
      };
      try { results.push({ subject: m.subject, ...L.processQuotationEmail(msg) }); }
      catch (e) { results.push({ subject: m.subject, error: e.message }); }
      if (m[dateField] > newest) newest = m[dateField];
    }
    url = page['@odata.nextLink'] || null;
  }
  setSetting(key, newest);
  return results;
}

async function pollNow() {
  if (!enabled() || !cfg.mailboxes.length) return { enabled: false, message: 'Graph not configured (see README)' };
  const out = {};
  for (const m of cfg.mailboxes) {
    try { out[m] = await pollMailbox(m); } catch (e) { out[m] = { error: e.message }; lastError = `${new Date().toISOString()} ${m}: ${e.message}`; }
  }
  lastRun = new Date().toISOString();
  return out;
}

// ---------------------------------------------------------------- daily digest
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
async function sendDigests() {
  const t = today();
  const users = q.all("SELECT * FROM users WHERE active=1 AND email IS NOT NULL AND email<>''");
  let sent = 0;
  for (const u of users) {
    const rows = q.all(`SELECT lead_code, client_name, product, stage, next_follow_up, contact_number FROM leads
      WHERE owner_id=? AND stage NOT IN ('Won','Lost') AND ((next_follow_up IS NOT NULL AND next_follow_up<=?) OR (stage='Quoted' AND next_follow_up IS NULL AND quotation_date<=?))
      ORDER BY next_follow_up`, u.id, t, today(-3));
    if (!rows.length) continue;
    const table = `<table cellpadding="6" style="border-collapse:collapse;font-family:Segoe UI,Arial;font-size:13px">
      <tr style="background:#1f2937;color:#fff"><th>Lead</th><th>Client</th><th>Product</th><th>Stage</th><th>Due</th><th>Phone</th></tr>
      ${rows.map(r => `<tr style="border-bottom:1px solid #ddd"><td>${esc(r.lead_code)}</td><td>${esc(r.client_name)}</td><td>${esc(r.product)}</td><td>${esc(r.stage)}</td><td${r.next_follow_up && r.next_follow_up < t ? ' style="color:#b91c1c;font-weight:600"' : ''}>${esc(r.next_follow_up || 'set a date')}</td><td>${esc(r.contact_number)}</td></tr>`).join('')}</table>`;
    await g(`/users/${encodeURIComponent(cfg.digestFrom)}/sendMail`, {
      method: 'POST',
      body: JSON.stringify({ message: {
        subject: `Lead Desk: ${rows.length} follow-up${rows.length > 1 ? 's' : ''} due today`,
        body: { contentType: 'HTML', content: `<p>Good morning ${esc(u.name)},</p><p>These leads need a follow-up today:</p>${table}${cfg.appUrl ? `<p><a href="${esc(cfg.appUrl)}/#/leads?view=due">Open Lead Desk</a></p>` : ''}` },
        toRecipients: [{ emailAddress: { address: u.email } }],
      }, saveToSentItems: false }),
    });
    sent++;
  }
  return sent;
}

function start() {
  if (!enabled()) { console.log('Outlook integration: off (set GRAPH_* in .env to enable)'); return; }
  console.log(`Outlook integration: watching ${cfg.mailboxes.join(', ') || '(no mailboxes)'} every ${cfg.pollMinutes} min`);
  const poll = () => pollNow().catch(e => { lastError = e.message; });
  setTimeout(poll, 5000);
  setInterval(poll, cfg.pollMinutes * 60000);
  if (cfg.digestFrom) {
    setInterval(async () => {
      const { hhmm, weekday } = nowLocal();
      if (hhmm !== cfg.digestTime || weekday === 'Sun' || getSetting('digest_last') === today()) return;
      setSetting('digest_last', today());
      try { console.log('Digest emails sent:', await sendDigests()); } catch (e) { lastError = e.message; }
    }, 30000);
  }
}

const status = () => ({ enabled: enabled(), mailboxes: cfg.mailboxes, folder: cfg.folder, digest: cfg.digestFrom ? `${cfg.digestTime} from ${cfg.digestFrom}` : 'off', lastRun, lastError });

module.exports = { start, pollNow, status, sendDigests };
