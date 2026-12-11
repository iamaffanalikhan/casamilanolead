/* Casa Milano Lead Desk — static front end (GitHub Pages) + Supabase back end */
(() => {
'use strict';

const CFG = window.LEAD_DESK_CONFIG;
const sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey, {
  auth: { persistSession: true, autoRefreshToken: true, storageKey: 'cm-lead-desk-auth' },
});

// ------------------------------------------------------------------ constants
const LISTS = {
  stages: ['New', 'Contacted', 'Quoted', 'Follow-up', 'Negotiation', 'Won', 'Lost'],
  priorities: ['Hot', 'Warm', 'Cold'],
  locations: ['Dubai', 'Abu Dhabi', 'Al Ain', 'Sharjah', 'Ajman', 'Ras Al Khaimah', 'Umm Al Quwain', 'Fujairah', 'Qatar', 'Saudi', 'Oman', 'Other'],
  inquiryTypes: ['Landline Call', 'WhatsApp (Marketing)', 'Email', 'Walk-in', 'Website', 'Referral', 'Social Media', 'Other'],
  divisions: ['Sanitary', 'Kitchen', 'Tiles', 'Flooring', 'Ironmongery', 'Mixed'],
  lostReasons: ['Price', 'No response', 'Chose competitor', 'Product not available', 'Delivery time', 'Project cancelled', 'Duplicate', 'Other'],
};
const ROLE_LABEL = { admin: 'Admin', manager: 'Manager', sales: 'Sales', viewer: 'Accounts (view only)' };
const FILE_EXT = ['.pdf', '.jpg', '.jpeg', '.png', '.webp', '.gif', '.heic', '.doc', '.docx', '.xls', '.xlsx', '.xlsm', '.csv', '.txt', '.ppt', '.pptx', '.dwg', '.dxf', '.zip', '.msg', '.eml'];
const BUCKET = 'lead-files';

// ------------------------------------------------------------------ helpers
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const aed = v => (v || v === 0) ? 'AED ' + Number(v).toLocaleString('en-US', { maximumFractionDigits: 0 }) : '—';
const num = v => Number(v || 0).toLocaleString('en-US');
const pct = (a, b) => (b ? Math.round((a / b) * 100) + '%' : '—');
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtDate = d => { if (!d) return ''; const [y, m, day] = String(d).slice(0, 10).split('-'); return `${day} ${MONTHS[+m - 1]} ${y.slice(2)}`; };
const fmtDT = s => s ? new Date(s).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Dubai' }) : '';
const size = b => b > 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round((b || 0) / 1024)) + ' KB';
const pill = s => `<span class="pill ${esc(s)}">${esc(s)}</span>`;
const prio = p => p ? `<span class="prio ${esc(p)}">${esc(p)}</span>` : '';
const today = (off = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date(Date.now() + off * 86400000));
const loginEmail = u => `${String(u).trim().toLowerCase()}@${CFG.loginDomain}`;
const opts = (list, sel, blank = '') => (blank !== null ? `<option value="">${esc(blank)}</option>` : '') + list.map(o => {
  const [v, l] = Array.isArray(o) ? o : [o, o];
  return `<option value="${esc(v)}"${String(v) === String(sel ?? '') ? ' selected' : ''}>${esc(l)}</option>`;
}).join('');
function tempPassword() {
  const a = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const r = crypto.getRandomValues(new Uint8Array(11)); let s = '';
  for (const b of r) s += a[b % a.length];
  return `${s.slice(0, 4)}-${s.slice(4, 7)}-${s.slice(7, 10)}${'23456789'[r[10] % 8]}`;
}
function toast(msg, err = false) {
  const d = document.createElement('div'); d.textContent = msg; if (err) d.className = 'err';
  $('#toast').appendChild(d); setTimeout(() => d.remove(), err ? 6000 : 2600);
}
// unwrap a Supabase response
function ok(res, what = '') {
  if (res.error) {
    const m = res.error.message || String(res.error);
    if (/JWT|not authenticated|refresh token/i.test(m)) { S.me = null; renderLogin(); }
    throw new Error(/row-level security|permission denied/i.test(m) ? "You don't have permission to do that" : m);
  }
  return res.data;
}
const guard = fn => async (...a) => { try { await fn(...a); } catch (e) { toast(e.message, true); } };

// ------------------------------------------------------------------ state & routing
const S = { me: null, users: [], due: 0, settings: { sales_see_all: '0' } };
const isMgr = () => S.me && ['admin', 'manager'].includes(S.me.role);
const isAdmin = () => S.me && S.me.role === 'admin';
const canWrite = () => S.me && S.me.role !== 'viewer';
const canEditLead = l => S.me && (isMgr() || (S.me.role === 'sales' && (!l.owner_id || l.owner_id === S.me.id || l.created_by === S.me.id)));

function route() {
  const h = location.hash.replace(/^#/, '') || '/dashboard';
  const [path, qs] = h.split('?');
  return { path, parts: path.split('/').filter(Boolean), qs: new URLSearchParams(qs || '') };
}
const go = h => { if (location.hash === h) render(); else location.hash = h; };
window.addEventListener('hashchange', () => render());

async function boot() {
  try {
    const { data } = await sb.auth.getSession();
    if (!data.session) return renderLogin();
    const p = ok(await sb.rpc('touch_login'));
    if (!p) { await sb.auth.signOut(); return renderLogin('This account is disabled.'); }
    S.me = p;
    if (p.must_change) return renderChangePw(true);
    await loadRefs();
    render();
  } catch (e) { console.error(e); renderLogin(); }
}
async function loadRefs() {
  S.users = ok(await sb.from('profiles').select('id,username,name,email,role,active,must_change,team,last_login,created_at').order('name'));
  const st = ok(await sb.from('app_settings').select('key,value'));
  S.settings = Object.fromEntries(st.map(r => [r.key, r.value]));
}
const userName = id => S.users.find(u => u.id === id)?.name || '';

// ------------------------------------------------------------------ login / password
const brand = () => `<div class="brand"><div class="logo">CM</div><div>${esc(CFG.appName)}<small>Casa Milano · Leads &amp; Quotations</small></div></div>`;
function renderLogin(msg = '') {
  $('#app').innerHTML = `<div class="login"><div class="card">${brand()}
    <form id="login-form" autocomplete="on">
      <label class="f">Login ID (employee no.)<input name="username" autocomplete="username" required autofocus inputmode="text"></label>
      <label class="f">Password<input name="password" type="password" autocomplete="current-password" required></label>
      <div class="err-msg" id="login-err">${esc(msg)}</div>
      <button class="btn pri" type="submit" id="login-btn">Log in</button>
      <p class="muted small" style="margin:0">Forgot your password? Ask your admin to reset it.</p>
    </form></div></div>`;
  $('#login-form').addEventListener('submit', async e => {
    e.preventDefault();
    const f = new FormData(e.target); const btn = $('#login-btn');
    btn.disabled = true; btn.innerHTML = '<span class="spin"></span> Logging in…';
    const { error } = await sb.auth.signInWithPassword({ email: loginEmail(f.get('username')), password: String(f.get('password')) });
    if (error) {
      $('#login-err').textContent = /invalid/i.test(error.message) ? 'Wrong login ID or password' : /banned/i.test(error.message) ? 'This account is disabled' : error.message;
      btn.disabled = false; btn.textContent = 'Log in'; return;
    }
    boot();
  });
}
function renderChangePw(forced) {
  const html = `<form id="pw-form" style="display:grid;gap:12px">
      <h2 style="margin:0">${forced ? 'Set your own password' : 'Change password'}</h2>
      ${forced ? `<p class="muted small" style="margin:0">Welcome ${esc(S.me?.name || '')}. You are using a temporary password — please choose your own to continue.</p>` : ''}
      <label class="f">Current password<input name="current" type="password" autocomplete="current-password" required></label>
      <label class="f">New password<input name="next" type="password" autocomplete="new-password" required minlength="8"></label>
      <label class="f">Repeat new password<input name="again" type="password" autocomplete="new-password" required></label>
      <span class="muted small">At least 8 characters, with letters and numbers.</span>
      <div class="err-msg" id="pw-err"></div>
      <div class="row"><button class="btn pri" type="submit">Save password</button>${forced ? '<button class="btn" type="button" id="pw-out">Log out</button>' : ''}</div>
    </form>`;
  if (forced) $('#app').innerHTML = `<div class="login"><div class="card">${brand()}${html}</div></div>`;
  else openModal(html);
  $('#pw-form').addEventListener('submit', async e => {
    e.preventDefault();
    const f = new FormData(e.target); const next = String(f.get('next'));
    const err = m => { $('#pw-err').textContent = m; };
    if (next !== f.get('again')) return err('The new passwords do not match');
    if (next.length < 8 || !/\d/.test(next) || !/[a-zA-Z]/.test(next)) return err('Use 8+ characters with letters and numbers');
    if (next === f.get('current')) return err('Choose a password different from the current one');
    const check = await sb.auth.signInWithPassword({ email: loginEmail(S.me.username), password: String(f.get('current')) });
    if (check.error) return err('Current password is wrong');
    const up = await sb.auth.updateUser({ password: next });
    if (up.error) return err(up.error.message);
    await sb.rpc('password_changed');
    toast('Password saved'); closeModal(); boot();
  });
  const out = $('#pw-out'); if (out) out.onclick = logout;
}
async function logout() { await sb.auth.signOut(); S.me = null; renderLogin(); }

// ------------------------------------------------------------------ modal
function openModal(html) {
  $('#modal-root').innerHTML = `<div class="overlay"><div class="modal">${html}</div></div>`;
  $('.overlay').addEventListener('mousedown', e => { if (e.target.classList.contains('overlay')) closeModal(); });
}
function closeModal() { $('#modal-root').innerHTML = ''; }
function ask(title, bodyHtml, okLabel = 'OK') {
  return new Promise(resolve => {
    openModal(`<h2>${esc(title)}</h2><form id="ask-form">${bodyHtml}<div class="actions"><button type="button" class="btn" id="ask-no">Cancel</button><button class="btn pri" type="submit">${esc(okLabel)}</button></div></form>`);
    $('#ask-no').onclick = () => { closeModal(); resolve(null); };
    $('#ask-form').onsubmit = e => { e.preventDefault(); const f = Object.fromEntries(new FormData(e.target)); closeModal(); resolve(f); };
  });
}

// ------------------------------------------------------------------ shell
async function refreshDue() {
  try {
    const { count } = await applyView(sb.from('lead_list').select('id', { count: 'exact', head: true }), 'due');
    S.due = count || 0;
    const b = $('#due-badge'); if (b) { b.textContent = S.due; b.style.display = S.due ? '' : 'none'; }
  } catch (e) { /* ignore */ }
}
function shell(active, inner) {
  const link = (h, label, key, extra = '') => `<a href="#${h}" class="${active === key ? 'on' : ''}">${label}${extra}</a>`;
  $('#app').innerHTML = `<div class="shell">
    <aside class="side">${brand()}
      <nav class="nav">
        ${link('/dashboard', 'Dashboard', 'dashboard')}
        ${link('/leads?view=open', 'Leads', 'leads')}
        ${link('/board', 'Pipeline board', 'board')}
        ${link('/leads?view=due', 'Follow-ups due', 'due', `<span class="badge" id="due-badge" style="${S.due ? '' : 'display:none'}">${S.due}</span>`)}
        ${canWrite() ? link('/new', '+ New lead', 'new') : ''}
        ${isAdmin() ? '<div class="sep"></div>' + link('/users', 'Users', 'users') + link('/settings', 'Settings', 'settings') : ''}
        <a href="#" class="mob" id="logout2">Log out</a>
      </nav>
      <div class="me"><b>${esc(S.me.name)}</b>${esc(ROLE_LABEL[S.me.role] || S.me.role)} · ${esc(S.me.username)}<br><a href="#" id="chpw">Password</a> · <a href="#" id="logout">Log out</a></div>
    </aside>
    <main class="main" id="main">${S.me.role === 'viewer' ? '<div class="ro-banner">View-only access: you can see leads and reports but not change them.</div>' : ''}${inner}</main></div>`;
  $('#logout').onclick = e => { e.preventDefault(); logout(); };
  $('#logout2').onclick = e => { e.preventDefault(); logout(); };
  $('#chpw').onclick = e => { e.preventDefault(); renderChangePw(false); };
}
async function render() {
  if (!S.me) return boot();
  const r = route();
  closeModal();
  try {
    switch (r.parts[0]) {
      case 'leads': await pageLeads(r); break;
      case 'lead': await pageLead(Number(r.parts[1])); break;
      case 'new': canWrite() ? pageNew() : go('#/leads'); break;
      case 'board': await pageBoard(r); break;
      case 'users': isAdmin() ? await pageUsers() : go('#/dashboard'); break;
      case 'settings': isAdmin() ? await pageSettings() : go('#/dashboard'); break;
      default: await pageDashboard(r);
    }
  } catch (e) { console.error(e); if (S.me) shell('', `<div class="card">${esc(e.message)}</div>`); }
  refreshDue();
}

// ------------------------------------------------------------------ query helpers
function applyView(q, view) {
  const t = today();
  const open = x => x.not('stage', 'in', '("Won","Lost")');
  switch (view) {
    case 'open': return open(q);
    case 'mine': return open(q).eq('owner_id', S.me.id);
    case 'due': return open(q).or(`next_follow_up.lte.${t},and(stage.eq.Quoted,next_follow_up.is.null,quotation_date.lte.${today(-3)})`);
    case 'unassigned': return open(q).is('owner_id', null);
    case 'won': return q.eq('stage', 'Won');
    case 'lost': return q.eq('stage', 'Lost');
    case 'auto': return q.eq('source', 'Email (Auto)');
    default: return q;
  }
}
function applyFilters(q, qs) {
  q = applyView(q, qs.get('view') || 'open');
  if (qs.get('stage')) q = q.eq('stage', qs.get('stage'));
  if (qs.get('owner')) q = qs.get('owner') === 'none' ? q.is('owner_id', null) : q.eq('owner_id', qs.get('owner'));
  if (qs.get('source')) q = q.eq('inquiry_type', qs.get('source'));
  const s = (qs.get('q') || '').replace(/[,()*%\\]/g, ' ').trim();
  if (s) {
    const like = `%${s}%`;
    q = q.or(['client_name', 'company_name', 'contact_number', 'contact_email', 'product', 'lead_code', 'quotation_no', 'contact_person'].map(c => `${c}.ilike.${like}`).join(','));
  }
  return q;
}
const SORTS = { received: [['received_date', false], ['id', false]], followup: [['next_follow_up', true]], updated: [['updated_at', false]], value: [['quotation_value', false]], client: [['client_name', true]] };
const sortQ = (q, key) => (SORTS[key] || SORTS.received).reduce((a, [c, asc]) => a.order(c, { ascending: asc, nullsFirst: false }), q);

// ------------------------------------------------------------------ dashboard
async function pageDashboard(r) {
  const from = r.qs.get('from') || ''; const to = r.qs.get('to') || ''; const owner = r.qs.get('owner') || '';
  const d = ok(await sb.rpc('dashboard', { p_from: from || null, p_to: to || null, p_owner: owner || null }));
  const T = d.totals; const closed = (T.won || 0) + (T.lost || 0);
  const bars = rows => {
    const max = Math.max(1, ...rows.map(x => x.total || 0));
    return `<div class="bars">${rows.map(x => `<div class="bar"><span class="lab" title="${esc(x.k)}">${esc(x.k)}</span>
      <span class="track"><span class="fill won" style="width:${(x.won || 0) / max * 100}%"></span><span class="fill lost" style="width:${(x.lost || 0) / max * 100}%"></span><span class="fill open" style="width:${(x.open || 0) / max * 100}%"></span></span>
      <span class="small muted">${num(x.total)} · ${pct(x.won, (x.won || 0) + (x.lost || 0))}</span></div>`).join('')}</div>
      <div class="legend"><span><i style="background:var(--s-won)"></i>Won</span><span><i style="background:#e8a3a3"></i>Lost</span><span><i style="background:#c9d2df"></i>Open</span><span class="muted">· leads · win rate</span></div>`;
  };
  const maxM = Math.max(1, ...d.byMonth.map(m => m.total));
  const stageOrder = LISTS.stages.map(s => ({ k: s, n: (d.byStage.find(x => x.k === s) || {}).n || 0 }));
  const maxS = Math.max(1, ...stageOrder.map(s => s.n));
  const sc = { New: 'new', Contacted: 'contacted', Quoted: 'quoted', 'Follow-up': 'follow', Negotiation: 'nego', Won: 'won', Lost: 'lost' };
  shell('dashboard', `
    <div class="top"><h1>Dashboard</h1>
      <form class="row" id="dash-f">
        <label class="f">From<input type="date" name="from" value="${esc(from)}"></label>
        <label class="f">To<input type="date" name="to" value="${esc(to)}"></label>
        ${S.me.role !== 'sales' ? `<label class="f">Salesperson<select name="owner">${opts(S.users.filter(u => u.active && ['sales', 'manager'].includes(u.role)).map(u => [u.id, u.name]), owner, 'Everyone')}</select></label>` : ''}
        <button class="btn" style="align-self:flex-end">Apply</button>
      </form></div>
    ${d.myDue ? `<div class="card" style="margin-bottom:14px;border-color:#f3c9c9;background:#fff7f7">You have <b>${d.myDue}</b> follow-up${d.myDue > 1 ? 's' : ''} due. <a href="#/leads?view=due">Open them →</a></div>` : ''}
    <div class="kpis">
      <div class="kpi"><div class="l">Total leads</div><div class="v">${num(T.total)}</div></div>
      <div class="kpi"><div class="l">Open</div><div class="v">${num(T.open)}</div></div>
      <div class="kpi"><div class="l">Won</div><div class="v" style="color:var(--green)">${num(T.won)}</div><div class="small muted">Win rate ${pct(T.won, closed)}</div></div>
      <div class="kpi"><div class="l">Quoted</div><div class="v">${num(T.quoted)}</div><div class="small muted">${pct(T.quoted, T.total)} of leads</div></div>
      <div class="kpi"><div class="l">Pipeline value</div><div class="v" style="font-size:19px">${aed(T.pipeline)}</div><div class="small muted">Won ${aed(T.won_value)}</div></div>
      <div class="kpi ${T.overdue ? 'warn' : ''}"><div class="l">Overdue follow-ups</div><div class="v">${num(T.overdue)}</div><div class="small muted">${T.avg_days_close ? 'Avg ' + T.avg_days_close + ' days to close' : ''}</div></div>
    </div>
    <div class="grid2">
      <div class="card"><h2>Pipeline by stage</h2><div class="bars">${stageOrder.map(s => `<div class="bar"><span>${pill(s.k)}</span><span class="track"><span class="fill" style="width:${s.n / maxS * 100}%;background:var(--s-${sc[s.k]})"></span></span><span>${num(s.n)}</span></div>`).join('')}</div></div>
      <div class="card"><h2>Leads per month</h2><div class="months">${d.byMonth.map(m => `<div class="m"><span>${m.total}</span><div class="stack" style="height:${m.total / maxM * 130}px"><span style="flex:${m.won};background:var(--s-won)"></span><span style="flex:${m.lost};background:#e8a3a3"></span><span style="flex:${m.total - m.won - m.lost};background:#c9d2df"></span></div><span>${esc(MONTHS[+m.k.slice(5) - 1])} ${esc(m.k.slice(2, 4))}</span></div>`).join('') || '<span class="muted">No data</span>'}</div></div>
    </div>
    <div class="card" style="margin-top:16px"><h2>By salesperson</h2>
      <div class="tbl-wrap" style="box-shadow:none"><table><thead><tr><th>Salesperson</th><th class="num">Leads</th><th class="num">Open</th><th class="num">Quoted</th><th class="num">Won</th><th class="num">Lost</th><th class="num">Win rate</th><th class="num">Overdue</th><th class="num">Pipeline</th></tr></thead>
      <tbody>${d.byOwner.map(o => `<tr><td>${esc(o.k)}</td><td class="num">${num(o.total)}</td><td class="num">${num(o.open)}</td><td class="num">${num(o.quoted)}</td><td class="num">${num(o.won)}</td><td class="num">${num(o.lost)}</td><td class="num">${pct(o.won, o.won + o.lost)}</td><td class="num ${o.overdue ? 'overdue' : ''}">${num(o.overdue)}</td><td class="num">${aed(o.pipeline)}</td></tr>`).join('')}</tbody></table></div></div>
    <div class="grid3" style="margin-top:16px">
      <div class="card"><h2>By inquiry source</h2>${bars(d.bySource)}</div>
      <div class="card"><h2>By division</h2>${bars(d.byDivision)}</div>
      <div class="card"><h2>Why leads were lost</h2>${d.lostReasons.length ? `<div class="bars">${d.lostReasons.map(x => `<div class="bar"><span class="lab">${esc(x.k)}</span><span class="track"><span class="fill" style="width:${x.n / d.lostReasons[0].n * 100}%;background:#d77"></span></span><span>${x.n}</span></div>`).join('')}</div>` : '<span class="muted">No lost leads</span>'}</div>
    </div>`);
  $('#dash-f').onsubmit = e => { e.preventDefault(); const p = new URLSearchParams(); for (const [k, v] of new FormData(e.target)) if (v) p.set(k, v); go('#/dashboard?' + p); };
}

// ------------------------------------------------------------------ leads list
const VIEWS = [['open', 'Open'], ['mine', 'My leads'], ['due', 'Follow-ups due'], ['unassigned', 'Unassigned'], ['won', 'Won'], ['lost', 'Lost'], ['all', 'All']];
const PAGE = 50;
async function pageLeads(r) {
  const qs = r.qs; if (!qs.get('view')) qs.set('view', 'open');
  const view = qs.get('view'); const page = Math.max(1, Number(qs.get('page')) || 1);
  let q = sortQ(applyFilters(sb.from('lead_list').select('*', { count: 'exact' }), qs), qs.get('sort'));
  const res = await q.range((page - 1) * PAGE, page * PAGE - 1);
  const rows = ok(res); const total = res.count || 0;
  const setQ = (k, v) => { const p = new URLSearchParams(qs); if (v) p.set(k, v); else p.delete(k); if (k !== 'page') p.delete('page'); return '#/leads?' + p; };
  const pages = Math.ceil(total / PAGE) || 1;
  const t = today();
  const owners = S.users.filter(u => ['sales', 'manager', 'admin'].includes(u.role)).map(u => [u.id, u.name]);
  shell(view === 'due' ? 'due' : 'leads', `
    <div class="top"><h1>${view === 'due' ? 'Follow-ups due' : 'Leads'} <span class="muted" style="font-weight:400">· ${num(total)}</span></h1>
      <div class="row"><button class="btn" id="exp">Export CSV</button>${canWrite() ? '<a class="btn pri" href="#/new">+ New lead</a>' : ''}</div></div>
    <div class="tabs">${VIEWS.map(([k, l]) => `<a href="${esc(setQ('view', k))}" class="${view === k ? 'on' : ''}">${l}</a>`).join('')}</div>
    <form class="filters" id="lf">
      <input name="q" placeholder="Search client, phone, email, product, quote no, lead ID…" value="${esc(qs.get('q') || '')}">
      <select name="owner">${opts([['none', 'Unassigned'], ...owners], qs.get('owner'), 'All salespeople')}</select>
      <select name="stage">${opts(LISTS.stages, qs.get('stage'), 'All stages')}</select>
      <select name="source">${opts(LISTS.inquiryTypes, qs.get('source'), 'All sources')}</select>
      <select name="sort">${opts([['received', 'Newest first'], ['followup', 'Follow-up date'], ['updated', 'Recently updated'], ['value', 'Highest value'], ['client', 'Client A–Z']], qs.get('sort') || 'received', null)}</select>
      <button class="btn">Filter</button>
    </form>
    ${isMgr() ? `<div class="row" id="bulk" style="display:none;margin-bottom:10px"><span id="bulk-n" class="muted"></span>
      <select id="bulk-owner" style="width:auto">${opts(S.users.filter(u => u.active && ['sales', 'manager'].includes(u.role)).map(u => [u.id, u.name]), '', 'Assign to…')}</select>
      <select id="bulk-stage" style="width:auto">${opts(LISTS.stages.filter(s => s !== 'Lost'), '', 'Move to stage…')}</select>
      <button class="btn sm" id="bulk-go">Apply to selected</button></div>` : ''}
    <div class="tbl-wrap"><table><thead><tr>
      ${isMgr() ? '<th style="width:28px"><input type="checkbox" id="all"></th>' : ''}
      <th>Lead</th><th>Received</th><th>Client</th><th>Product</th><th>Contact</th><th>Sales</th><th>Stage</th><th>Quote</th><th>Follow-up</th></tr></thead>
      <tbody>${rows.map(l => {
        const od = l.next_follow_up && l.next_follow_up < t && !['Won', 'Lost'].includes(l.stage);
        return `<tr class="click" data-id="${l.id}">
          ${isMgr() ? `<td><input type="checkbox" class="sel" value="${l.id}"></td>` : ''}
          <td><span class="code">${esc(l.lead_code)}</span> ${prio(l.priority)}${l.source === 'Email (Auto)' ? ' <span class="tag">email</span>' : ''}${l.files ? ` <span class="muted small" title="files">📎${l.files}</span>` : ''}</td>
          <td class="nw">${esc(fmtDate(l.received_date))}</td>
          <td><b>${esc(l.client_name)}</b>${l.company_name && l.company_name !== l.client_name ? `<div class="small muted">${esc(l.company_name)}</div>` : ''}</td>
          <td>${esc(l.product || '')}${l.division ? `<div class="small muted">${esc(l.division)}</div>` : ''}</td>
          <td>${esc(l.contact_number || '')}<div class="small muted">${esc(l.inquiry_type || '')}</div></td>
          <td>${esc(l.owner_name || '—')}</td>
          <td>${pill(l.stage)}</td>
          <td>${esc(l.quotation_no || '')}${l.quotation_value ? `<div class="small muted">${aed(l.quotation_value)}</div>` : ''}</td>
          <td class="nw ${od ? 'overdue' : ''}">${l.next_follow_up ? (od ? 'Overdue · ' : '') + esc(fmtDate(l.next_follow_up)) : '<span class="muted">—</span>'}</td></tr>`;
      }).join('') || `<tr><td colspan="10" class="muted" style="padding:30px;text-align:center">No leads here.</td></tr>`}</tbody></table></div>
    <div class="pager"><span>Page ${page} of ${pages}</span><span class="row">
      ${page > 1 ? `<a class="btn sm" href="${esc(setQ('page', page - 1))}">← Prev</a>` : ''}
      ${page < pages ? `<a class="btn sm" href="${esc(setQ('page', page + 1))}">Next →</a>` : ''}</span></div>`);

  $('#lf').onsubmit = e => { e.preventDefault(); const p = new URLSearchParams({ view }); for (const [k, v] of new FormData(e.target)) if (v) p.set(k, v); go('#/leads?' + p); };
  $$('#lf select').forEach(s => { s.onchange = () => $('#lf').requestSubmit(); });
  $$('tr.click').forEach(tr => tr.addEventListener('click', e => { if (e.target.closest('input')) return; go('#/lead/' + tr.dataset.id); }));
  $('#exp').onclick = guard(async () => exportCSV(qs));
  if (isMgr()) {
    const upd = () => { const n = $$('.sel:checked').length; $('#bulk').style.display = n ? 'flex' : 'none'; $('#bulk-n').textContent = `${n} selected`; };
    $$('.sel').forEach(c => { c.onchange = upd; });
    $('#all').onchange = e => { $$('.sel').forEach(c => { c.checked = e.target.checked; }); upd(); };
    $('#bulk-go').onclick = guard(async () => {
      const ids = $$('.sel:checked').map(c => Number(c.value)); const ch = {};
      if ($('#bulk-owner').value) ch.owner_id = $('#bulk-owner').value;
      if ($('#bulk-stage').value) ch.stage = $('#bulk-stage').value;
      if (!Object.keys(ch).length) return toast('Choose a person or a stage first', true);
      const res = await sb.from('leads').update(ch).in('id', ids).select('id');
      ok(res); toast(`Updated ${res.data.length} lead(s)`); render();
    });
  }
}
async function exportCSV(qs) {
  const all = [];
  for (let from = 0; from < 20000; from += 1000) {
    const rows = ok(await sortQ(applyFilters(sb.from('lead_list').select('*'), qs), 'received').range(from, from + 999));
    all.push(...rows); if (rows.length < 1000) break;
  }
  const cols = [['lead_code', 'Lead ID'], ['received_date', 'Received Date'], ['client_name', 'Client Name'], ['company_name', 'Company Name'], ['project_location', 'Project Location'],
    ['inquiry_type', 'Inquiry Type'], ['division', 'Division'], ['product', 'Product'], ['contact_person', 'Contact Person'], ['contact_number', 'Contact Number'], ['contact_email', 'Contact Email'],
    ['directed_to', 'Directed To'], ['owner_name', 'Sales'], ['stage', 'Stage'], ['priority', 'Priority'], ['quotation_no', 'Quotation No'], ['quotation_date', 'Quotation Date'],
    ['quotation_value', 'Quotation Value (AED)'], ['next_follow_up', 'Next Follow-up'], ['lost_reason', 'Lost Reason'], ['closed_date', 'Closed Date'], ['source', 'Created Via'], ['last_activity', 'Last Activity']];
  const e = v => { if (v === null || v === undefined) return ''; const s = String(v); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const csv = '﻿' + [cols.map(c => e(c[1])).join(','), ...all.map(r => cols.map(c => e(r[c[0]])).join(','))].join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = `leads-${today()}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  toast(`Exported ${all.length} leads`);
}

// ------------------------------------------------------------------ lead form
const FIELDS = ['received_date', 'client_name', 'company_name', 'project_location', 'inquiry_type', 'division', 'product', 'contact_person', 'contact_number', 'contact_email', 'directed_to', 'owner_id', 'stage', 'priority', 'quotation_no', 'quotation_date', 'quotation_value', 'next_follow_up', 'lost_reason'];
function leadForm(l = {}, editable = true) {
  const dis = editable ? '' : ' disabled';
  const owners = S.users.filter(u => (u.active && ['sales', 'manager', 'admin'].includes(u.role)) || u.id === l.owner_id).map(u => [u.id, u.name]);
  const fld = (label, input, cls = '', req = false) => `<label class="f ${cls}${req ? ' req' : ''}"><span>${label}</span>${input}</label>`;
  const inp = (name, type = 'text', extra = '') => `<input name="${name}" type="${type}" value="${esc(l[name] ?? '')}"${dis}${extra}>`;
  const sel = (name, list, blank = '—') => { const L = l[name] && !list.includes(l[name]) ? [...list, l[name]] : list; return `<select name="${name}"${dis}>${opts(L, l[name], blank)}</select>`; };
  return `<div class="form">
    ${fld('Client name', inp('client_name', 'text', ' required'), '', true)}
    ${fld('Company name', inp('company_name'))}
    ${fld('Received date', inp('received_date', 'date'))}
    ${fld('Contact person', inp('contact_person'))}
    ${fld('Contact number', inp('contact_number', 'tel'))}
    ${fld('Contact email', inp('contact_email', 'email'))}
    ${fld('Inquiry type', sel('inquiry_type', LISTS.inquiryTypes))}
    ${fld('Project location', sel('project_location', LISTS.locations))}
    ${fld('Division', sel('division', LISTS.divisions))}
    ${fld('Product', inp('product'), 'w2')}
    ${fld('Directed to', inp('directed_to'))}
    ${fld('Sales owner', `<select name="owner_id"${dis}>${opts(owners, l.owner_id, 'Unassigned')}</select>`)}
    ${fld('Stage', `<select name="stage"${dis}>${opts(LISTS.stages, l.stage || 'New', null)}</select>`)}
    ${fld('Priority', `<select name="priority"${dis}>${opts(LISTS.priorities, l.priority || 'Warm', null)}</select>`)}
    ${fld('Lost reason', sel('lost_reason', LISTS.lostReasons), 'lost-only')}
    ${fld('Quotation no', inp('quotation_no'))}
    ${fld('Quotation date', inp('quotation_date', 'date'))}
    ${fld('Quotation value (AED)', inp('quotation_value', 'number', ' min="0" step="0.01"'))}
    ${fld('Next follow-up', inp('next_follow_up', 'date'))}
  </div>`;
}
function wireLostToggle(form) {
  const st = $('select[name=stage]', form); const lr = $('.lost-only', form);
  const t = () => { lr.style.display = st.value === 'Lost' ? '' : 'none'; };
  st.addEventListener('change', t); t();
}
function formData(form, prev = null) {
  const o = {};
  for (const el of form.elements) {
    if (!el.name || el.disabled || !FIELDS.includes(el.name)) continue;
    let v = el.value.trim(); v = v === '' ? null : v;
    if (el.name === 'quotation_value' && v !== null) v = Number(v);
    if (!prev || String(prev[el.name] ?? '') !== String(v ?? '')) o[el.name] = v;
  }
  return o;
}
function pageNew() {
  shell('new', `<div class="top"><h1>New lead</h1></div>
    <form class="card" id="nf">${leadForm({ received_date: today(), owner_id: S.me.role === 'sales' ? S.me.id : '', stage: 'New' })}
      <label class="f" style="margin-top:12px">First note (optional)<textarea name="note" placeholder="What did the client ask for? Budget, timeline, site details…"></textarea></label>
      <div class="row" style="margin-top:14px"><button class="btn pri">Create lead</button><a class="btn" href="#/leads">Cancel</a></div></form>`);
  const f = $('#nf'); wireLostToggle(f);
  f.onsubmit = guard(async e => {
    e.preventDefault();
    const data = formData(f); data.source = 'Manual';
    const l = ok(await sb.from('leads').insert(data).select('id,lead_code').single());
    const note = f.note.value.trim();
    if (note) ok(await sb.from('activities').insert({ lead_id: l.id, type: 'note', body: note, user_id: S.me.id }));
    toast(`${l.lead_code} created`); go('#/lead/' + l.id);
  });
}

// ------------------------------------------------------------------ lead detail
async function pageLead(id) {
  const [lr, ar, fr] = await Promise.all([
    sb.from('leads').select('*').eq('id', id).maybeSingle(),
    sb.from('activities').select('id,type,body,created_at,user_id').eq('lead_id', id).order('id', { ascending: false }),
    sb.from('attachments').select('id,filename,storage_path,mime,size,created_at,user_id').eq('lead_id', id).order('id', { ascending: false }),
  ]);
  const l = ok(lr); if (!l) throw new Error('Lead not found');
  const acts = ok(ar); const files = ok(fr);
  const edit = canEditLead(l);
  const icon = { note: '💬', change: '✎', email: '✉', file: '📎', system: '•' };
  shell('leads', `
    <div class="top"><div><a href="#/leads" class="small">← Leads</a>
      <h1 style="margin-top:4px">${esc(l.client_name)} ${pill(l.stage)} ${prio(l.priority)}</h1>
      <div class="muted small"><span class="code">${esc(l.lead_code)}</span> · received ${esc(fmtDate(l.received_date))} · via ${esc(l.source)}${l.created_by ? ' by ' + esc(userName(l.created_by)) : ''} · owner <b>${esc(userName(l.owner_id) || 'unassigned')}</b></div></div>
      <div class="row">${edit && !['Won', 'Lost'].includes(l.stage) ? '<button class="btn" id="mark-won" style="color:var(--green)">Mark won</button><button class="btn danger" id="mark-lost">Mark lost</button>' : ''}
      ${isAdmin() ? '<button class="btn danger" id="del">Delete</button>' : ''}</div></div>
    <div class="lead-grid">
      <form class="card" id="ef"><h2>Details</h2>${leadForm(l, edit)}
        ${edit ? '<div class="row" style="margin-top:14px"><button class="btn pri">Save changes</button><span class="muted small" id="dirty"></span></div>' : `<p class="muted small">${S.me.role === 'viewer' ? 'View-only access.' : 'Only the owner or a manager can edit this lead.'}</p>`}</form>
      <div style="display:grid;gap:16px">
        ${canWrite() ? `<div class="card"><h2>Add update</h2>
          <form id="nform" style="display:grid;gap:8px">
            <textarea name="body" placeholder="Called the client, sent options, site visit booked…" required></textarea>
            <div class="row"><label class="f grow">Next follow-up<input type="date" name="next_follow_up" value="${esc(l.next_follow_up || '')}"${edit ? '' : ' disabled'}></label>
            <button class="btn gold" style="align-self:flex-end">Post update</button></div>
          </form></div>` : ''}
        <div class="card"><h2>Files <span class="muted small">(${files.length})</span></h2>
          <ul class="files">${files.map(f => `<li><span>${f.mime === 'application/pdf' ? '📄' : /^image/.test(f.mime || '') ? '🖼' : '📎'}</span>
            <span class="n" title="${esc(f.filename)}">${esc(f.filename)}<div class="small muted">${size(f.size)} · ${esc(userName(f.user_id) || 'system')} · ${esc(fmtDT(f.created_at))}</div></span>
            ${/^(application\/pdf|image\/)/.test(f.mime || '') ? `<button class="btn sm" data-view="${f.id}">View</button>` : ''}
            <button class="btn sm" data-dl="${f.id}">Download</button>
            ${isMgr() || f.user_id === S.me.id ? `<button class="btn sm danger" data-del-file="${f.id}" title="Delete">✕</button>` : ''}</li>`).join('') || '<li class="muted">No files yet</li>'}</ul>
          ${canWrite() ? `<label class="drop-zone" id="dz">Drop quotations, drawings or photos here, or <u>browse</u><input type="file" id="fi" multiple hidden></label>
          <div class="small muted" style="margin-top:4px">PDF, images, Office, CAD, ZIP · up to 25 MB each</div>` : ''}</div>
        <div class="card"><h2>Activity</h2><ul class="timeline">${acts.map(a => `<li class="${esc(a.type)}"><div class="h">${icon[a.type] || '•'} ${esc(userName(a.user_id) || 'System')} · ${esc(fmtDT(a.created_at))}</div><div class="b">${esc(a.body)}</div></li>`).join('')}</ul></div>
      </div></div>`);

  const ef = $('#ef'); wireLostToggle(ef);
  if (edit) {
    ef.addEventListener('input', () => { $('#dirty').textContent = 'Unsaved changes'; });
    ef.onsubmit = guard(async e => {
      e.preventDefault();
      const ch = formData(ef, l);
      if (!Object.keys(ch).length) return toast('Nothing changed');
      if (!(ch.client_name ?? l.client_name)) return toast('Client name is required', true);
      const r = ok(await sb.from('leads').update(ch).eq('id', id).select('id'));
      if (!r.length) throw new Error("You don't have permission to edit this lead");
      toast('Saved'); render();
    });
    const close = async stage => {
      let extra = {};
      if (stage === 'Lost') {
        const a = await ask('Mark as lost', `<label class="f">Lost reason<select name="lost_reason" required>${opts(LISTS.lostReasons, '', 'Choose…')}</select></label>`, 'Mark lost');
        if (!a) return; extra = a;
      } else {
        const a = await ask('Mark as won 🎉', `<label class="f">Final sale value (AED)<input name="quotation_value" type="number" min="0" step="0.01" value="${esc(l.quotation_value || '')}"></label>`, 'Mark won');
        if (!a) return; if (a.quotation_value) extra.quotation_value = Number(a.quotation_value);
      }
      ok(await sb.from('leads').update({ stage, ...extra }).eq('id', id).select('id')); toast(`Marked ${stage.toLowerCase()}`); render();
    };
    const w = $('#mark-won'); if (w) w.onclick = guard(() => close('Won'));
    const lo = $('#mark-lost'); if (lo) lo.onclick = guard(() => close('Lost'));
  }
  const del = $('#del'); if (del) del.onclick = guard(async () => {
    if (!(await ask('Delete lead?', `<p>This permanently removes <b>${esc(l.lead_code)}</b>, its history and files. Usually it's better to mark it Lost.</p>`, 'Delete'))) return;
    if (files.length) await sb.storage.from(BUCKET).remove(files.map(f => f.storage_path));
    ok(await sb.from('leads').delete().eq('id', id)); toast('Deleted'); go('#/leads');
  });
  const nf = $('#nform'); if (nf) nf.onsubmit = guard(async e => {
    e.preventDefault();
    const body = nf.body.value.trim(); if (!body) return;
    ok(await sb.from('activities').insert({ lead_id: id, type: 'note', body, user_id: S.me.id }));
    const fu = nf.next_follow_up.value || null;
    if (edit && fu !== (l.next_follow_up || null)) ok(await sb.from('leads').update({ next_follow_up: fu }).eq('id', id));
    toast('Update posted'); render();
  });
  const fileById = fid => files.find(f => f.id === Number(fid));
  $$('[data-view]').forEach(b => { b.onclick = guard(async () => { const f = fileById(b.dataset.view); const s = ok(await sb.storage.from(BUCKET).createSignedUrl(f.storage_path, 300)); window.open(s.signedUrl, '_blank', 'noopener'); }); });
  $$('[data-dl]').forEach(b => { b.onclick = guard(async () => { const f = fileById(b.dataset.dl); const s = ok(await sb.storage.from(BUCKET).createSignedUrl(f.storage_path, 120, { download: f.filename })); location.href = s.signedUrl; }); });
  $$('[data-del-file]').forEach(b => { b.onclick = guard(async () => {
    const f = fileById(b.dataset.delFile);
    if (!(await ask('Delete file?', `<p>Remove <b>${esc(f.filename)}</b> from this lead?</p>`, 'Delete'))) return;
    await sb.storage.from(BUCKET).remove([f.storage_path]);
    ok(await sb.from('attachments').delete().eq('id', f.id)); render();
  }); });

  const dz = $('#dz'); const fi = $('#fi');
  if (dz) {
    const send = guard(async list => {
      if (!list.length) return;
      for (const file of list) {
        const ext = (file.name.match(/\.[^.]+$/) || [''])[0].toLowerCase();
        if (!FILE_EXT.includes(ext)) throw new Error(`${file.name}: file type ${ext || '(none)'} is not allowed`);
        if (file.size > 25 * 1048576) throw new Error(`${file.name} is larger than 25 MB`);
      }
      dz.innerHTML = '<span class="spin"></span> Uploading…';
      for (const file of list) {
        const safe = file.name.replace(/[^\w.\- ()&]+/g, '_').slice(-150);
        const path = `${id}/${crypto.randomUUID()}-${safe}`;
        ok(await sb.storage.from(BUCKET).upload(path, file, { contentType: file.type || 'application/octet-stream', upsert: false }));
        ok(await sb.from('attachments').insert({ lead_id: id, filename: file.name.slice(0, 200), storage_path: path, mime: file.type || 'application/octet-stream', size: file.size, user_id: S.me.id }));
      }
      toast(`${list.length} file(s) uploaded`); render();
    });
    fi.onchange = () => send([...fi.files]);
    ['dragenter', 'dragover'].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.add('on'); }));
    ['dragleave', 'drop'].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.remove('on'); }));
    dz.addEventListener('drop', e => send([...e.dataTransfer.files]));
  }
}

// ------------------------------------------------------------------ board
async function pageBoard(r) {
  const owner = r.qs.has('owner') ? r.qs.get('owner') : (S.me.role === 'sales' ? S.me.id : '');
  const base = q => { q = q.select('id,client_name,product,owner_name,stage,next_follow_up,quotation_no,quotation_value'); return owner ? q.eq('owner_id', owner) : q; };
  const [open, closed] = await Promise.all([
    base(sb.from('lead_list')).not('stage', 'in', '("Won","Lost")').order('next_follow_up', { ascending: true, nullsFirst: false }).limit(1000),
    base(sb.from('lead_list')).in('stage', ['Won', 'Lost']).gte('closed_date', today().slice(0, 8) + '01').order('updated_at', { ascending: false }).limit(300),
  ]);
  const rows = [...ok(open), ...ok(closed)];
  const t = today(); const drag = canWrite();
  shell('board', `<div class="top"><h1>Pipeline board</h1>
      <div class="row"><select id="bo" style="width:auto">${opts(S.users.filter(u => u.active && ['sales', 'manager'].includes(u.role)).map(u => [u.id, u.name]), owner, 'Everyone')}</select>
      <span class="muted small">${drag ? 'Drag a card to change its stage · ' : ''}Won/Lost show this month</span></div></div>
    <div class="board">${LISTS.stages.map(s => {
      const cards = rows.filter(x => x.stage === s);
      const val = cards.reduce((a, c) => a + (Number(c.quotation_value) || 0), 0);
      return `<div class="col" data-stage="${esc(s)}"><h3>${pill(s)} <span class="sum">${cards.length}${val ? ' · ' + aed(val) : ''}</span></h3>
        ${cards.slice(0, 150).map(c => `<div class="tick" draggable="${drag}" data-id="${c.id}"><div class="t">${esc(c.client_name)}</div>
          <div class="small">${esc(c.product || '')}</div>
          <div class="m"><span>${esc(c.owner_name || 'Unassigned')}</span><span class="${c.next_follow_up && c.next_follow_up < t && !['Won', 'Lost'].includes(c.stage) ? 'overdue' : ''}">${c.next_follow_up ? esc(fmtDate(c.next_follow_up)) : ''}</span></div>
          ${c.quotation_value ? `<div class="m"><span>${esc(c.quotation_no || '')}</span><b>${aed(c.quotation_value)}</b></div>` : ''}</div>`).join('')}
        ${cards.length > 150 ? `<div class="muted small">+${cards.length - 150} more — use the list view</div>` : ''}</div>`;
    }).join('')}</div>`);
  $('#bo').onchange = e => go('#/board?owner=' + e.target.value);
  let dragId = null;
  $$('.tick').forEach(c => { c.addEventListener('dragstart', () => { dragId = c.dataset.id; }); c.addEventListener('click', () => go('#/lead/' + c.dataset.id)); });
  if (!drag) return;
  $$('.col').forEach(col => {
    col.addEventListener('dragover', e => { e.preventDefault(); col.classList.add('drop'); });
    col.addEventListener('dragleave', () => col.classList.remove('drop'));
    col.addEventListener('drop', guard(async e => {
      e.preventDefault(); col.classList.remove('drop'); if (!dragId) return;
      const stage = col.dataset.stage; const ch = { stage };
      if (stage === 'Lost') {
        const a = await ask('Why was it lost?', `<label class="f">Lost reason<select name="lost_reason" required>${opts(LISTS.lostReasons, '', 'Choose…')}</select></label>`, 'Mark lost');
        if (!a) return; ch.lost_reason = a.lost_reason;
      }
      const r2 = ok(await sb.from('leads').update(ch).eq('id', Number(dragId)).select('id'));
      if (!r2.length) throw new Error('You can only move your own leads');
      toast(`Moved to ${stage}`); render();
    }));
  });
}

// ------------------------------------------------------------------ users (admin)
async function pageUsers() {
  await loadRefs();
  const users = S.users;
  shell('users', `<div class="top"><h1>Users <span class="muted" style="font-weight:400">· ${users.filter(u => u.active).length} active</span></h1>
      <div class="row"><input id="uq" placeholder="Search name, ID, email…" style="width:240px"><button class="btn pri" id="add">+ Add user</button></div></div>
    <div class="card" style="margin-bottom:12px"><span class="muted small">Each person logs in with their <b>Login ID</b> (employee number) and the <b>temporary password</b> you give them, then sets their own password. Use <b>Reset password</b> if someone forgets theirs.</span></div>
    <div class="tbl-wrap"><table><thead><tr><th>Name</th><th>Login ID</th><th>Email</th><th>Role</th><th>Team</th><th>Status</th><th>Last login</th><th></th></tr></thead>
    <tbody>${users.map(u => `<tr data-s="${esc((u.name + ' ' + u.username + ' ' + (u.email || '')).toLowerCase())}"><td><b>${esc(u.name)}</b></td><td class="code">${esc(u.username)}</td><td class="small">${esc(u.email || '')}</td>
      <td>${esc(ROLE_LABEL[u.role] || u.role)}</td><td class="small">${esc(u.team || '')}</td><td>${u.active ? (u.must_change ? '<span class="tag">temp password</span>' : 'Active') : '<span class="muted">Disabled</span>'}</td>
      <td class="small muted">${u.last_login ? esc(fmtDT(u.last_login)) : 'never'}</td>
      <td class="row" style="justify-content:flex-end;flex-wrap:nowrap"><button class="btn sm" data-edit="${u.id}">Edit</button><button class="btn sm" data-reset="${u.id}">Reset password</button></td></tr>`).join('')}</tbody></table></div>`);
  $('#uq').oninput = e => { const s = e.target.value.toLowerCase(); $$('tbody tr[data-s]').forEach(tr => { tr.style.display = tr.dataset.s.includes(s) ? '' : 'none'; }); };
  const roleSel = r => `<select name="role">${opts([['sales', 'Sales — own & unassigned leads'], ['manager', 'Manager — all leads'], ['viewer', 'Accounts — view only'], ['admin', 'Admin — everything + users']], r || 'sales', null)}</select>`;
  const showPw = (title, username, pw) => {
    openModal(`<h2>${esc(title)}</h2><p>Login ID: <b class="code">${esc(username)}</b></p><p>Temporary password:</p><div class="secret">${esc(pw)}</div>
      <p class="muted small">Copy it now — it won't be shown again. They must change it at first login.</p><div class="actions"><button class="btn" id="cppw">Copy login details</button><button class="btn pri" id="okpw">Done</button></div>`);
    $('#cppw').onclick = () => { navigator.clipboard?.writeText(`Lead Desk: ${location.href.split('#')[0]}\nLogin ID: ${username}\nPassword: ${pw}`); toast('Copied'); };
    $('#okpw').onclick = () => { closeModal(); render(); };
  };
  $('#add').onclick = guard(async () => {
    const f = await ask('Add user', `<div style="display:grid;gap:10px">
      <label class="f req"><span>Full name</span><input name="name" required></label>
      <label class="f req"><span>Login ID (employee no.)</span><input name="username" required minlength="3" maxlength="40"></label>
      <label class="f"><span>Work email</span><input name="email" type="email"></label>
      <label class="f"><span>Role</span>${roleSel()}</label></div>`, 'Create user');
    if (!f) return;
    const pw = tempPassword();
    ok(await sb.rpc('admin_create_user', { p_username: f.username, p_name: f.name, p_email: f.email || '', p_role: f.role, p_password: pw }));
    showPw('User created', f.username.toLowerCase().trim(), pw);
  });
  $$('[data-edit]').forEach(b => { b.onclick = guard(async () => {
    const u = users.find(x => x.id === b.dataset.edit);
    const f = await ask('Edit user', `<div style="display:grid;gap:10px">
      <p class="muted small" style="margin:0">Login ID: <b class="code">${esc(u.username)}</b></p>
      <label class="f req"><span>Full name</span><input name="name" required value="${esc(u.name)}"></label>
      <label class="f"><span>Work email</span><input name="email" type="email" value="${esc(u.email || '')}"></label>
      <label class="f"><span>Role</span>${roleSel(u.role)}</label>
      <label class="check"><input type="checkbox" name="active" value="1"${u.active ? ' checked' : ''}> Account active (untick to block login)</label></div>`, 'Save');
    if (!f) return;
    ok(await sb.rpc('admin_update_user', { p_id: u.id, p_name: f.name, p_email: f.email || '', p_role: f.role, p_active: f.active === '1' }));
    toast('Saved'); render();
  }); });
  $$('[data-reset]').forEach(b => { b.onclick = guard(async () => {
    const u = users.find(x => x.id === b.dataset.reset);
    if (!(await ask('Reset password?', `<p>Create a new temporary password for <b>${esc(u.name)}</b>?</p>`, 'Reset'))) return;
    const pw = tempPassword();
    ok(await sb.rpc('admin_reset_password', { p_id: u.id, p_password: pw }));
    showPw('Password reset', u.username, pw);
  }); });
}

// ------------------------------------------------------------------ settings (admin)
function parseCSV(text) {
  text = text.replace(/^﻿/, ''); const rows = []; let row = []; let f = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true; else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); f = ''; rows.push(row); row = []; }
    else f += c;
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  const ne = rows.filter(r => r.some(v => v.trim() !== '')); const [h, ...b] = ne;
  return b.map(r => Object.fromEntries(h.map((k, i) => [k.trim(), (r[i] ?? '').trim()])));
}
async function pageSettings() {
  await loadRefs();
  shell('settings', `<div class="top"><h1>Settings</h1></div>
    <div class="grid2">
      <form class="card" id="sf"><h2>Access</h2>
        <label class="check"><input type="checkbox" name="sales_see_all"${S.settings.sales_see_all === '1' ? ' checked' : ''}> Sales users can <b>see</b> all leads (they can still only edit their own and unassigned)</label>
        <button class="btn pri" style="margin-top:12px">Save</button></form>
      <div class="card"><h2>Quotation emails</h2>
        <p class="small muted">Automatic capture of quotation emails from Outlook needs a small server-side connector, which is the next add-on. Until then, log quotations on the lead (stage <b>Quoted</b>, quote number, value) and upload the PDF under Files.</p></div>
    </div>
    <form class="card" id="imp" style="margin-top:16px"><h2>Import leads from CSV</h2>
      <p class="small muted">Use the columns from <b>Export CSV</b> (Client Name, Contact Number, Sales, Stage, …). <b>Sales</b> can be a person's name or Login ID.</p>
      <input type="file" name="file" accept=".csv" required style="max-width:360px"><button class="btn" style="margin-left:8px">Import</button>
      <div id="imp-res" class="small" style="margin-top:8px"></div></form>`);
  $('#sf').onsubmit = guard(async e => {
    e.preventDefault();
    ok(await sb.from('app_settings').update({ value: e.target.sales_see_all.checked ? '1' : '0' }).eq('key', 'sales_see_all').select('key'));
    toast('Settings saved');
  });
  $('#imp').onsubmit = guard(async e => {
    e.preventDefault();
    const file = e.target.file.files[0]; if (!file) return;
    const rows = parseCSV(await file.text());
    const pick = (r, ...k) => { for (const x of k) if (r[x]) return r[x]; return null; };
    const findOwner = v => { if (!v) return null; const s = v.toLowerCase(); const u = S.users.find(x => x.username === s || x.name.toLowerCase() === s) || S.users.filter(x => x.name.toLowerCase().split(' ')[0] === s)[0]; return u ? u.id : null; };
    const normDate = v => { if (!v) return null; if (/^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0, 10); const m = v.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/); return m ? `${m[3].length === 2 ? '20' + m[3] : m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null; };
    const recs = rows.filter(r => pick(r, 'Client Name', 'ClientName')).map(r => {
      const stage = LISTS.stages.includes(pick(r, 'Stage')) ? pick(r, 'Stage') : 'Contacted';
      return {
        received_date: normDate(pick(r, 'Received Date', 'ReceivedDate')) || today(), client_name: pick(r, 'Client Name', 'ClientName'),
        company_name: pick(r, 'Company Name', 'CompanyName'), project_location: pick(r, 'Project Location', 'ProjectLocation'), inquiry_type: pick(r, 'Inquiry Type', 'InquiryType'),
        division: pick(r, 'Division'), product: pick(r, 'Product'), contact_person: pick(r, 'Contact Person', 'ContactPerson'), contact_number: pick(r, 'Contact Number', 'ContactNumber'),
        contact_email: pick(r, 'Contact Email', 'ContactEmail'), directed_to: pick(r, 'Directed To', 'DirectedTo'), owner_id: findOwner(pick(r, 'Sales', 'SalesName')),
        stage, lost_reason: stage === 'Lost' ? (pick(r, 'Lost Reason', 'LostReason') || 'Other') : null, quotation_no: pick(r, 'Quotation No', 'QuotationNo'),
        quotation_value: pick(r, 'Quotation Value (AED)', 'QuotationValue') ? Number(String(pick(r, 'Quotation Value (AED)', 'QuotationValue')).replace(/[^\d.]/g, '')) : null,
        next_follow_up: normDate(pick(r, 'Next Follow-up')), source: 'Excel import',
      };
    });
    let done = 0;
    for (let i = 0; i < recs.length; i += 200) { ok(await sb.from('leads').insert(recs.slice(i, i + 200))); done += Math.min(200, recs.length - i); $('#imp-res').textContent = `Imported ${done} / ${recs.length}…`; }
    $('#imp-res').innerHTML = `Imported <b>${done}</b> lead(s). ${recs.filter(x => !x.owner_id).length} without a matching salesperson (left unassigned).`;
  });
}

sb.auth.onAuthStateChange(ev => { if (ev === 'SIGNED_OUT') { S.me = null; } });
boot();
})();
