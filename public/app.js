/* Casa Milano Lead Desk — front end (no framework, no build step) */
(() => {
'use strict';

// ------------------------------------------------------------------ helpers
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const aed = v => (v || v === 0) ? 'AED ' + Number(v).toLocaleString('en-US', { maximumFractionDigits: 0 }) : '—';
const num = v => Number(v || 0).toLocaleString('en-US');
const pct = (a, b) => (b ? Math.round((a / b) * 100) + '%' : '—');
const fmtDate = d => { if (!d) return ''; const [y, m, day] = d.slice(0, 10).split('-'); return `${day} ${['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][+m - 1]} ${y.slice(2)}`; };
const fmtDT = s => { if (!s) return ''; const d = new Date(s.replace(' ', 'T') + (s.includes('Z') ? '' : 'Z')); return d.toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }); };
const size = b => b > 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB';
const pill = s => `<span class="pill ${esc(s)}">${esc(s)}</span>`;
const prio = p => p ? `<span class="prio ${esc(p)}">${esc(p)}</span>` : '';
const opts = (list, sel, blank = '') => (blank !== null ? `<option value="">${esc(blank)}</option>` : '') + list.map(o => {
  const [v, l] = Array.isArray(o) ? o : [o, o];
  return `<option value="${esc(v)}"${String(v) === String(sel ?? '') ? ' selected' : ''}>${esc(l)}</option>`;
}).join('');

function toast(msg, err = false) {
  const d = document.createElement('div'); d.textContent = msg; if (err) d.className = 'err';
  $('#toast').appendChild(d); setTimeout(() => d.remove(), err ? 5000 : 2600);
}

async function api(method, url, body, isForm = false) {
  const o = { method, headers: { 'X-Requested-With': 'cm' }, credentials: 'same-origin' };
  if (body !== undefined) { if (isForm) o.body = body; else { o.headers['Content-Type'] = 'application/json'; o.body = JSON.stringify(body); } }
  const r = await fetch(url, o);
  if (r.status === 401 && !url.endsWith('/login')) { S.me = null; renderLogin(); throw new Error('Please log in'); }
  if (r.status === 428) { renderChangePw(true); throw new Error('Change your password first'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Error ${r.status}`);
  return j;
}
const guard = fn => async (...a) => { try { await fn(...a); } catch (e) { if (!/log in|password first/.test(e.message)) toast(e.message, true); } };

// ------------------------------------------------------------------ state & routing
const S = { me: null, lists: null, users: [], today: '', appName: 'Lead Desk', due: 0 };
const isMgr = () => S.me && S.me.role !== 'sales';
const isAdmin = () => S.me && S.me.role === 'admin';

function route() {
  const h = location.hash.replace(/^#/, '') || '/dashboard';
  const [path, qs] = h.split('?');
  return { path, parts: path.split('/').filter(Boolean), qs: new URLSearchParams(qs || '') };
}
const go = h => { if (location.hash === h) render(); else location.hash = h; };
window.addEventListener('hashchange', () => render());

async function boot() {
  try {
    const me = await fetch('/api/me', { credentials: 'same-origin' });
    if (me.status === 401) return renderLogin();
    const j = await me.json();
    if (!me.ok) return renderLogin();
    Object.assign(S, { me: j.user, lists: j.lists, today: j.today, appName: j.appName });
    document.title = j.appName;
    if (j.user.must_change) return renderChangePw(true);
    S.users = await api('GET', '/api/users');
    render();
  } catch (e) { renderLogin(); }
}

// ------------------------------------------------------------------ login / password
function brand(dark = true) {
  return `<div class="brand"><div class="logo">CM</div><div>${esc(S.appName)}<small>Casa Milano · Leads &amp; Quotations</small></div></div>`;
}
function renderLogin() {
  $('#app').innerHTML = `<div class="login"><div class="card">${brand()}
    <form id="login-form" autocomplete="on">
      <label class="f">Username<input name="username" autocomplete="username" required autofocus></label>
      <label class="f">Password<input name="password" type="password" autocomplete="current-password" required></label>
      <div class="err-msg" id="login-err"></div>
      <button class="btn pri" type="submit">Log in</button>
      <p class="muted small" style="margin:0">Forgot your password? Ask your admin to reset it.</p>
    </form></div></div>`;
  $('#login-form').addEventListener('submit', async e => {
    e.preventDefault();
    const f = new FormData(e.target);
    try {
      await api('POST', '/api/login', { username: f.get('username'), password: f.get('password') });
      boot();
    } catch (err) { $('#login-err').textContent = err.message; }
  });
}
function renderChangePw(forced) {
  const html = `<form id="pw-form" style="display:grid;gap:12px">
      <h2 style="margin:0">${forced ? 'Set your own password' : 'Change password'}</h2>
      ${forced ? '<p class="muted small" style="margin:0">You are using a temporary password. Please choose a new one to continue.</p>' : ''}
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
    const f = new FormData(e.target);
    if (f.get('next') !== f.get('again')) { $('#pw-err').textContent = 'The new passwords do not match'; return; }
    try {
      await api('POST', '/api/me/password', { current: f.get('current'), next: f.get('next') });
      toast('Password saved'); closeModal(); boot();
    } catch (err) { $('#pw-err').textContent = err.message; }
  });
  const out = $('#pw-out'); if (out) out.onclick = logout;
}
async function logout() { try { await api('POST', '/api/logout', {}); } catch (e) { /* ignore */ } S.me = null; renderLogin(); }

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
  try { const r = await api('GET', '/api/leads?view=due&limit=1'); S.due = r.total; const b = $('#due-badge'); if (b) { b.textContent = S.due; b.style.display = S.due ? '' : 'none'; } } catch (e) { /* ignore */ }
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
        ${link('/new', '+ New lead', 'new')}
        ${isAdmin() ? '<div class="sep"></div>' + link('/users', 'Users', 'users') + link('/settings', 'Settings', 'settings') : ''}
        <a href="#" class="mob" id="logout2">Log out</a>
      </nav>
      <div class="me"><b>${esc(S.me.name)}</b>${esc(S.me.role)} · <a href="#" id="chpw">Password</a> · <a href="#" id="logout">Log out</a></div>
    </aside>
    <main class="main" id="main">${inner}</main></div>`;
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
      case 'leads': return await pageLeads(r);
      case 'lead': return await pageLead(Number(r.parts[1]));
      case 'new': return pageNew();
      case 'board': return await pageBoard(r);
      case 'users': return isAdmin() ? await pageUsers() : go('#/dashboard');
      case 'settings': return isAdmin() ? await pageSettings() : go('#/dashboard');
      default: return await pageDashboard(r);
    }
  } catch (e) { if (!/log in|password first/.test(e.message)) { shell('', `<div class="card">${esc(e.message)}</div>`); } }
  finally { refreshDue(); }
}

// ------------------------------------------------------------------ dashboard
async function pageDashboard(r) {
  const from = r.qs.get('from') || ''; const to = r.qs.get('to') || ''; const owner = r.qs.get('owner') || '';
  const qs = new URLSearchParams({ ...(from && { from }), ...(to && { to }), ...(owner && { owner }) });
  const d = await api('GET', '/api/dashboard?' + qs);
  const T = d.totals;
  const closed = (T.won || 0) + (T.lost || 0);
  const bars = (rows, key = 'total') => {
    const max = Math.max(1, ...rows.map(x => x[key] || 0));
    return `<div class="bars">${rows.map(x => `<div class="bar"><span class="lab" title="${esc(x.k)}">${esc(x.k)}</span>
      <span class="track"><span class="fill won" style="width:${(x.won || 0) / max * 100}%"></span><span class="fill lost" style="width:${(x.lost || 0) / max * 100}%"></span><span class="fill open" style="width:${(x.open || 0) / max * 100}%"></span></span>
      <span class="small muted">${num(x.total)} · ${pct(x.won, (x.won || 0) + (x.lost || 0))}</span></div>`).join('')}</div>
      <div class="legend"><span><i style="background:var(--s-won)"></i>Won</span><span><i style="background:#e8a3a3"></i>Lost</span><span><i style="background:#c9d2df"></i>Open</span><span class="muted">· number = leads · win rate</span></div>`;
  };
  const maxM = Math.max(1, ...d.byMonth.map(m => m.total));
  const stageOrder = S.lists.stages.map(s => ({ k: s, n: (d.byStage.find(x => x.k === s) || {}).n || 0 }));
  const maxS = Math.max(1, ...stageOrder.map(s => s.n));
  shell('dashboard', `
    <div class="top"><h1>Dashboard</h1>
      <form class="row" id="dash-f">
        <label class="f">From<input type="date" name="from" value="${esc(from)}"></label>
        <label class="f">To<input type="date" name="to" value="${esc(to)}"></label>
        ${isMgr() ? `<label class="f">Salesperson<select name="owner">${opts(S.users.filter(u => u.active).map(u => [u.id, u.name]), owner, 'Everyone')}</select></label>` : ''}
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
      <div class="card"><h2>Pipeline by stage</h2><div class="bars">${stageOrder.map(s => `<div class="bar"><span>${pill(s.k)}</span><span class="track"><span class="fill" style="width:${s.n / maxS * 100}%;background:var(--s-${{ New: 'new', Contacted: 'contacted', Quoted: 'quoted', 'Follow-up': 'follow', Negotiation: 'nego', Won: 'won', Lost: 'lost' }[s.k]})"></span></span><span>${num(s.n)}</span></div>`).join('')}</div></div>
      <div class="card"><h2>Leads per month</h2><div class="months">${d.byMonth.map(m => `<div class="m"><span>${m.total}</span><div class="stack" style="height:${m.total / maxM * 130}px"><span style="flex:${m.won};background:var(--s-won)"></span><span style="flex:${m.lost};background:#e8a3a3"></span><span style="flex:${m.total - m.won - m.lost};background:#c9d2df"></span></div><span>${esc(fmtDate(m.k + '-01').slice(3))}</span></div>`).join('') || '<span class="muted">No data</span>'}</div></div>
    </div>
    <div class="card" style="margin-top:16px"><h2>By salesperson</h2>
      <div class="tbl-wrap" style="box-shadow:none"><table><thead><tr><th>Salesperson</th><th class="num">Leads</th><th class="num">Open</th><th class="num">Quoted</th><th class="num">Won</th><th class="num">Lost</th><th class="num">Win rate</th><th class="num">Overdue</th><th class="num">Pipeline</th></tr></thead>
      <tbody>${d.byOwner.map(o => `<tr><td>${esc(o.k)}</td><td class="num">${num(o.total)}</td><td class="num">${num(o.open)}</td><td class="num">${num(o.quoted)}</td><td class="num">${num(o.won)}</td><td class="num">${num(o.lost)}</td><td class="num">${pct(o.won, o.won + o.lost)}</td><td class="num ${o.overdue ? 'overdue' : ''}">${num(o.overdue)}</td><td class="num">${aed(o.pipeline)}</td></tr>`).join('')}</tbody></table></div></div>
    <div class="grid3" style="margin-top:16px">
      <div class="card"><h2>By inquiry source</h2>${bars(d.bySource)}</div>
      <div class="card"><h2>By division</h2>${bars(d.byDivision)}</div>
      <div class="card"><h2>Why leads were lost</h2>${d.lostReasons.length ? `<div class="bars">${d.lostReasons.map(x => `<div class="bar"><span class="lab">${esc(x.k)}</span><span class="track"><span class="fill lost" style="width:${x.n / d.lostReasons[0].n * 100}%;background:#d77"></span></span><span>${x.n}</span></div>`).join('')}</div>` : '<span class="muted">No lost leads</span>'}</div>
    </div>`);
  $('#dash-f').onsubmit = e => { e.preventDefault(); const f = new FormData(e.target); const p = new URLSearchParams(); for (const [k, v] of f) if (v) p.set(k, v); go('#/dashboard?' + p); };
}

// ------------------------------------------------------------------ leads list
const VIEWS = [['open', 'Open'], ['mine', 'My leads'], ['due', 'Follow-ups due'], ['unassigned', 'Unassigned'], ['auto', 'From email'], ['won', 'Won'], ['lost', 'Lost'], ['all', 'All']];
async function pageLeads(r) {
  const qs = r.qs; if (!qs.get('view')) qs.set('view', 'open');
  const view = qs.get('view');
  const data = await api('GET', '/api/leads?' + qs);
  const setQ = (k, v) => { const p = new URLSearchParams(qs); if (v) p.set(k, v); else p.delete(k); if (k !== 'page') p.delete('page'); return '#/leads?' + p; };
  const pages = Math.ceil(data.total / data.limit) || 1;
  const t = S.today;
  shell(view === 'due' ? 'due' : 'leads', `
    <div class="top"><h1>${view === 'due' ? 'Follow-ups due' : 'Leads'} <span class="muted" style="font-weight:400">· ${num(data.total)}</span></h1>
      <div class="row">
        <a class="btn" href="/api/leads.csv?${esc(qs.toString())}">Export CSV</a>
        <a class="btn pri" href="#/new">+ New lead</a></div></div>
    <div class="tabs">${VIEWS.map(([k, l]) => `<a href="${esc(setQ('view', k))}" class="${view === k ? 'on' : ''}">${l}</a>`).join('')}</div>
    <form class="filters" id="lf">
      <input name="q" placeholder="Search client, phone, email, product, quote no, lead ID…" value="${esc(qs.get('q') || '')}">
      <select name="owner">${opts([['none', 'Unassigned'], ...S.users.map(u => [u.id, u.name])], qs.get('owner'), 'All salespeople')}</select>
      <select name="stage">${opts(S.lists.stages, qs.get('stage'), 'All stages')}</select>
      <select name="source">${opts(S.lists.inquiryTypes, qs.get('source'), 'All sources')}</select>
      <select name="sort">${opts([['received', 'Newest first'], ['followup', 'Follow-up date'], ['updated', 'Recently updated'], ['value', 'Highest value'], ['client', 'Client A–Z']], qs.get('sort') || 'received', null)}</select>
      <button class="btn">Filter</button>
    </form>
    ${isMgr() ? `<div class="row" id="bulk" style="display:none;margin-bottom:10px"><span id="bulk-n" class="muted"></span>
      <select id="bulk-owner" style="width:auto">${opts(S.users.filter(u => u.active).map(u => [u.id, u.name]), '', 'Assign to…')}</select>
      <select id="bulk-stage" style="width:auto">${opts(S.lists.stages.filter(s => s !== 'Lost'), '', 'Move to stage…')}</select>
      <button class="btn sm" id="bulk-go">Apply to selected</button></div>` : ''}
    <div class="tbl-wrap"><table><thead><tr>
      ${isMgr() ? '<th style="width:28px"><input type="checkbox" id="all"></th>' : ''}
      <th>Lead</th><th>Received</th><th>Client</th><th>Product</th><th>Contact</th><th>Sales</th><th>Stage</th><th>Quote</th><th>Follow-up</th></tr></thead>
      <tbody>${data.rows.map(l => {
        const od = l.next_follow_up && l.next_follow_up < t && !['Won', 'Lost'].includes(l.stage);
        return `<tr class="click" data-id="${l.id}">
          ${isMgr() ? `<td><input type="checkbox" class="sel" value="${l.id}"></td>` : ''}
          <td><span class="code">${esc(l.lead_code)}</span> ${prio(l.priority)}${l.source === 'Email (Auto)' ? ' <span class="tag">email</span>' : ''}${l.files ? ` <span class="muted small" title="files">📎${l.files}</span>` : ''}</td>
          <td class="nw">${esc(fmtDate(l.received_date))}</td>
          <td><b>${esc(l.client_name)}</b>${l.company_name ? `<div class="small muted">${esc(l.company_name)}</div>` : ''}</td>
          <td>${esc(l.product || '')}${l.division ? `<div class="small muted">${esc(l.division)}</div>` : ''}</td>
          <td>${esc(l.contact_number || '')}<div class="small muted">${esc(l.inquiry_type || '')}</div></td>
          <td>${esc(l.owner_name || '—')}</td>
          <td>${pill(l.stage)}</td>
          <td>${esc(l.quotation_no || '')}${l.quotation_value ? `<div class="small muted">${aed(l.quotation_value)}</div>` : ''}</td>
          <td class="nw ${od ? 'overdue' : ''}">${l.next_follow_up ? (od ? 'Overdue · ' : '') + esc(fmtDate(l.next_follow_up)) : '<span class="muted">—</span>'}</td></tr>`;
      }).join('') || `<tr><td colspan="10" class="muted" style="padding:30px;text-align:center">No leads here.</td></tr>`}</tbody></table></div>
    <div class="pager"><span>Page ${data.page} of ${pages}</span><span class="row">
      ${data.page > 1 ? `<a class="btn sm" href="${esc(setQ('page', data.page - 1))}">← Prev</a>` : ''}
      ${data.page < pages ? `<a class="btn sm" href="${esc(setQ('page', data.page + 1))}">Next →</a>` : ''}</span></div>`);

  $('#lf').onsubmit = e => {
    e.preventDefault(); const p = new URLSearchParams({ view });
    for (const [k, v] of new FormData(e.target)) if (v) p.set(k, v);
    go('#/leads?' + p);
  };
  $$('#lf select').forEach(s => s.onchange = () => $('#lf').requestSubmit());
  $$('tr.click').forEach(tr => tr.addEventListener('click', e => { if (e.target.closest('input')) return; go('#/lead/' + tr.dataset.id); }));
  if (isMgr()) {
    const upd = () => { const n = $$('.sel:checked').length; $('#bulk').style.display = n ? 'flex' : 'none'; $('#bulk-n').textContent = `${n} selected`; };
    $$('.sel').forEach(c => c.onchange = upd);
    $('#all').onchange = e => { $$('.sel').forEach(c => { c.checked = e.target.checked; }); upd(); };
    $('#bulk-go').onclick = guard(async () => {
      const ids = $$('.sel:checked').map(c => Number(c.value)); const changes = {};
      if ($('#bulk-owner').value) changes.owner_id = Number($('#bulk-owner').value);
      if ($('#bulk-stage').value) changes.stage = $('#bulk-stage').value;
      if (!Object.keys(changes).length) return toast('Choose a person or a stage first', true);
      const res = await api('POST', '/api/leads/bulk', { ids, changes });
      toast(`Updated ${res.ok} lead(s)${res.errors.length ? `, ${res.errors.length} failed` : ''}`); render();
    });
  }
}

// ------------------------------------------------------------------ lead form (new + edit)
function leadForm(l = {}, editable = true) {
  const L = S.lists; const dis = editable ? '' : ' disabled';
  const owners = S.users.filter(u => u.active || u.id === l.owner_id).map(u => [u.id, u.name]);
  const fld = (name, label, input, cls = '', req = false) => `<label class="f ${cls}${req ? ' req' : ''}"><span>${label}</span>${input}</label>`;
  const inp = (name, type = 'text', extra = '') => `<input name="${name}" type="${type}" value="${esc(l[name] ?? '')}"${dis}${extra}>`;
  const sel = (name, list, blank = '—') => `<select name="${name}"${dis}>${opts(list, l[name], blank)}</select>`;
  return `<div class="form">
    ${fld('client_name', 'Client name', inp('client_name', 'text', ' required'), '', true)}
    ${fld('company_name', 'Company name', inp('company_name'))}
    ${fld('received_date', 'Received date', inp('received_date', 'date'))}
    ${fld('contact_person', 'Contact person', inp('contact_person'))}
    ${fld('contact_number', 'Contact number', inp('contact_number', 'tel'))}
    ${fld('contact_email', 'Contact email', inp('contact_email', 'email'))}
    ${fld('inquiry_type', 'Inquiry type', sel('inquiry_type', L.inquiryTypes))}
    ${fld('project_location', 'Project location', sel('project_location', L.locations.includes(l.project_location) || !l.project_location ? L.locations : [...L.locations, l.project_location]))}
    ${fld('division', 'Division', sel('division', L.divisions))}
    ${fld('product', 'Product', inp('product'), 'w2')}
    ${fld('directed_to', 'Directed to', inp('directed_to'))}
    ${fld('owner_id', 'Sales owner', sel('owner_id', owners, 'Unassigned'))}
    ${fld('stage', 'Stage', `<select name="stage"${dis}>${opts(L.stages, l.stage || 'New', null)}</select>`)}
    ${fld('priority', 'Priority', `<select name="priority"${dis}>${opts(L.priorities, l.priority || 'Warm', null)}</select>`)}
    ${fld('lost_reason', 'Lost reason', sel('lost_reason', L.lostReasons), 'lost-only')}
    ${fld('quotation_no', 'Quotation no', inp('quotation_no'))}
    ${fld('quotation_date', 'Quotation date', inp('quotation_date', 'date'))}
    ${fld('quotation_value', 'Quotation value (AED)', inp('quotation_value', 'number', ' min="0" step="0.01"'))}
    ${fld('next_follow_up', 'Next follow-up', inp('next_follow_up', 'date'))}
  </div>`;
}
function wireLostToggle(form) {
  const st = $('select[name=stage]', form); const lr = $('.lost-only', form);
  const t = () => { lr.style.display = st.value === 'Lost' ? '' : 'none'; };
  st.addEventListener('change', t); t();
}
const formData = form => { const o = {}; for (const el of form.elements) if (el.name && !el.disabled) o[el.name] = el.value; return o; };

function pageNew() {
  shell('new', `<div class="top"><h1>New lead</h1></div>
    <form class="card" id="nf">${leadForm({ received_date: S.today, owner_id: S.me.role === 'sales' ? S.me.id : '', stage: 'New' })}
      <label class="f" style="margin-top:12px">First note (optional)<textarea name="note" placeholder="What did the client ask for? Budget, timeline, site details…"></textarea></label>
      <div class="row" style="margin-top:14px"><button class="btn pri">Create lead</button><a class="btn" href="#/leads">Cancel</a></div></form>`);
  const f = $('#nf'); wireLostToggle(f);
  f.onsubmit = guard(async e => { e.preventDefault(); const l = await api('POST', '/api/leads', formData(f)); toast(`${l.lead_code} created`); go('#/lead/' + l.id); });
}

// ------------------------------------------------------------------ lead detail
async function pageLead(id) {
  const d = await api('GET', '/api/leads/' + id);
  const l = d.lead;
  const icon = { note: '💬', change: '✎', email: '✉', file: '📎', system: '•' };
  const viewable = f => /^(application\/pdf|image\/)/.test(f.mime);
  shell('leads', `
    <div class="top"><div><a href="#/leads" class="small">← Leads</a>
      <h1 style="margin-top:4px">${esc(l.client_name)} ${pill(l.stage)} ${prio(l.priority)}</h1>
      <div class="muted small"><span class="code">${esc(l.lead_code)}</span> · received ${esc(fmtDate(l.received_date))} · via ${esc(l.source)}${l.created_by_name ? ' by ' + esc(l.created_by_name) : ''} · owner <b>${esc(l.owner_name || 'unassigned')}</b></div></div>
      <div class="row">${d.canEdit && !['Won', 'Lost'].includes(l.stage) ? '<button class="btn" id="mark-won" style="color:var(--green)">Mark won</button><button class="btn danger" id="mark-lost">Mark lost</button>' : ''}
      ${d.canDelete ? '<button class="btn danger" id="del">Delete</button>' : ''}</div></div>
    <div class="lead-grid">
      <form class="card" id="ef"><h2>Details</h2>${leadForm(l, d.canEdit)}
        ${d.canEdit ? '<div class="row" style="margin-top:14px"><button class="btn pri">Save changes</button><span class="muted small" id="dirty"></span></div>' : '<p class="muted small">Only the owner or a manager can edit this lead.</p>'}</form>
      <div style="display:grid;gap:16px">
        <div class="card"><h2>Add update</h2>
          <form id="nform" style="display:grid;gap:8px">
            <textarea name="body" placeholder="Called the client, sent options, site visit booked…" required></textarea>
            <div class="row"><label class="f grow">Next follow-up<input type="date" name="next_follow_up" value="${esc(l.next_follow_up || '')}"></label>
            <button class="btn gold" style="align-self:flex-end">Post update</button></div>
          </form></div>
        <div class="card"><h2>Files <span class="muted small">(${d.files.length})</span></h2>
          <ul class="files">${d.files.map(f => `<li><span>${f.mime === 'application/pdf' ? '📄' : /^image/.test(f.mime) ? '🖼' : '📎'}</span>
            <span class="n" title="${esc(f.filename)}">${esc(f.filename)}<div class="small muted">${size(f.size)} · ${esc(f.user_name || 'system')} · ${esc(fmtDT(f.created_at))}</div></span>
            ${viewable(f) ? `<a class="btn sm" href="/api/files/${f.id}?view=1" target="_blank" rel="noopener">View</a>` : ''}
            <a class="btn sm" href="/api/files/${f.id}">Download</a>
            ${isMgr() || f.user_name === S.me.name ? `<button class="btn sm danger" data-del-file="${f.id}" title="Delete">✕</button>` : ''}</li>`).join('') || '<li class="muted">No files yet</li>'}</ul>
          <label class="drop-zone" id="dz">Drop quotations, drawings or photos here, or <u>browse</u><input type="file" id="fi" multiple hidden></label>
          <div class="small muted" style="margin-top:4px">PDF, images, Office, CAD, ZIP · up to 25 MB each</div></div>
        <div class="card"><h2>Activity</h2><ul class="timeline">${d.activities.map(a => `<li class="${esc(a.type)}"><div class="h">${icon[a.type] || '•'} ${esc(a.user_name || 'System')} · ${esc(fmtDT(a.created_at))}</div><div class="b">${linkify(a.body)}</div></li>`).join('')}</ul></div>
      </div></div>`);

  const ef = $('#ef'); wireLostToggle(ef);
  if (d.canEdit) {
    ef.addEventListener('input', () => { $('#dirty').textContent = 'Unsaved changes'; });
    ef.onsubmit = guard(async e => { e.preventDefault(); await api('PUT', '/api/leads/' + id, formData(ef)); toast('Saved'); render(); });
    const close = async stage => {
      let extra = {};
      if (stage === 'Lost') {
        const a = await ask('Mark as lost', `<label class="f">Lost reason<select name="lost_reason" required>${opts(S.lists.lostReasons, '', 'Choose…')}</select></label>`, 'Mark lost');
        if (!a) return; extra = a;
      } else {
        const a = await ask('Mark as won 🎉', `<label class="f">Final sale value (AED)<input name="quotation_value" type="number" min="0" step="0.01" value="${esc(l.quotation_value || '')}"></label>`, 'Mark won');
        if (!a) return; if (a.quotation_value) extra.quotation_value = a.quotation_value;
      }
      await api('PUT', '/api/leads/' + id, { stage, ...extra }); toast(`Marked ${stage.toLowerCase()}`); render();
    };
    const w = $('#mark-won'); if (w) w.onclick = guard(() => close('Won'));
    const lo = $('#mark-lost'); if (lo) lo.onclick = guard(() => close('Lost'));
  }
  const del = $('#del'); if (del) del.onclick = guard(async () => {
    const a = await ask('Delete lead?', `<p>This permanently removes <b>${esc(l.lead_code)}</b>, its history and files. Usually it's better to mark it Lost.</p>`, 'Delete');
    if (!a) return; await api('DELETE', '/api/leads/' + id); toast('Deleted'); go('#/leads');
  });
  $('#nform').onsubmit = guard(async e => { e.preventDefault(); const f = Object.fromEntries(new FormData(e.target)); await api('POST', `/api/leads/${id}/notes`, f); toast('Update posted'); render(); });
  $$('[data-del-file]').forEach(b => b.onclick = guard(async () => { if (!(await ask('Delete file?', '<p>The file will be removed from this lead.</p>', 'Delete'))) return; await api('DELETE', '/api/files/' + b.dataset.delFile); render(); }));

  const dz = $('#dz'); const fi = $('#fi');
  const send = guard(async files => {
    if (!files.length) return;
    const fd = new FormData(); for (const f of files) fd.append('files', f);
    dz.textContent = 'Uploading…';
    await api('POST', `/api/leads/${id}/files`, fd, true); toast(`${files.length} file(s) uploaded`); render();
  });
  fi.onchange = () => send([...fi.files]);
  ['dragenter', 'dragover'].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.add('on'); }));
  ['dragleave', 'drop'].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.remove('on'); }));
  dz.addEventListener('drop', e => send([...e.dataTransfer.files]));
}
function linkify(text) {
  return esc(text).replace(/(https:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">open link</a>');
}

// ------------------------------------------------------------------ board
async function pageBoard(r) {
  const owner = r.qs.has('owner') ? r.qs.get('owner') : (S.me.role === 'sales' ? String(S.me.id) : '');
  const base = { limit: 500, ...(owner && { owner }) };
  const [open, closed] = await Promise.all([
    api('GET', '/api/leads?' + new URLSearchParams({ ...base, view: 'open', sort: 'followup' })),
    api('GET', '/api/leads?' + new URLSearchParams({ ...base, view: 'all', closed_from: S.today.slice(0, 8) + '01', sort: 'updated' })),
  ]);
  const rows = [...open.rows, ...closed.rows.filter(x => ['Won', 'Lost'].includes(x.stage))];
  const t = S.today;
  shell('board', `<div class="top"><h1>Pipeline board</h1>
      <div class="row"><select id="bo" style="width:auto">${opts(S.users.filter(u => u.active).map(u => [u.id, u.name]), owner, 'Everyone')}</select>
      <span class="muted small">Drag a card to change its stage · Won/Lost show this month</span></div></div>
    <div class="board">${S.lists.stages.map(s => {
      const cards = rows.filter(x => x.stage === s);
      const val = cards.reduce((a, c) => a + (c.quotation_value || 0), 0);
      return `<div class="col" data-stage="${esc(s)}"><h3>${pill(s)} <span class="sum">${cards.length}${val ? ' · ' + aed(val) : ''}</span></h3>
        ${cards.slice(0, 150).map(c => `<div class="tick" draggable="true" data-id="${c.id}"><div class="t">${esc(c.client_name)}</div>
          <div class="small">${esc(c.product || '')}</div>
          <div class="m"><span>${esc(c.owner_name || 'Unassigned')}</span><span class="${c.next_follow_up && c.next_follow_up < t && !['Won', 'Lost'].includes(c.stage) ? 'overdue' : ''}">${c.next_follow_up ? esc(fmtDate(c.next_follow_up)) : ''}</span></div>
          ${c.quotation_value ? `<div class="m"><span>${esc(c.quotation_no || '')}</span><b>${aed(c.quotation_value)}</b></div>` : ''}</div>`).join('')}
        ${cards.length > 150 ? `<div class="muted small">+${cards.length - 150} more — use the list view</div>` : ''}</div>`;
    }).join('')}</div>`);
  $('#bo').onchange = e => go('#/board' + (e.target.value ? '?owner=' + e.target.value : '?owner='));
  let dragId = null;
  $$('.tick').forEach(c => {
    c.addEventListener('dragstart', () => { dragId = c.dataset.id; });
    c.addEventListener('click', () => go('#/lead/' + c.dataset.id));
  });
  $$('.col').forEach(col => {
    col.addEventListener('dragover', e => { e.preventDefault(); col.classList.add('drop'); });
    col.addEventListener('dragleave', () => col.classList.remove('drop'));
    col.addEventListener('drop', guard(async e => {
      e.preventDefault(); col.classList.remove('drop');
      if (!dragId) return;
      const stage = col.dataset.stage; const changes = { stage };
      if (stage === 'Lost') {
        const a = await ask('Why was it lost?', `<label class="f">Lost reason<select name="lost_reason" required>${opts(S.lists.lostReasons, '', 'Choose…')}</select></label>`, 'Mark lost');
        if (!a) return; changes.lost_reason = a.lost_reason;
      }
      const res = await api('POST', '/api/leads/bulk', { ids: [Number(dragId)], changes });
      if (res.errors.length) toast(res.errors[0].error, true); else toast(`Moved to ${stage}`);
      render();
    }));
  });
}

// ------------------------------------------------------------------ users (admin)
async function pageUsers() {
  const users = await api('GET', '/api/users');
  shell('users', `<div class="top"><h1>Users <span class="muted" style="font-weight:400">· ${users.filter(u => u.active).length} active</span></h1><button class="btn pri" id="add">+ Add user</button></div>
    <div class="card" style="margin-bottom:12px"><span class="muted small">Give each person their <b>username</b> and <b>temporary password</b>. They must set their own password at first login. Add their <b>work email</b> so quotation emails they send are linked to them and they receive reminders.</span></div>
    <div class="tbl-wrap"><table><thead><tr><th>Name</th><th>Username</th><th>Email</th><th>Role</th><th>Status</th><th>Last login</th><th></th></tr></thead>
    <tbody>${users.map(u => `<tr><td><b>${esc(u.name)}</b></td><td class="code">${esc(u.username)}</td><td>${u.email ? esc(u.email) : '<span class="overdue small">missing</span>'}</td>
      <td>${esc(u.role)}</td><td>${u.active ? (u.must_change ? '<span class="tag">temp password</span>' : 'Active') : '<span class="muted">Disabled</span>'}</td>
      <td class="small muted">${u.last_login ? esc(fmtDT(u.last_login)) : 'never'}</td>
      <td class="row" style="justify-content:flex-end"><button class="btn sm" data-edit="${u.id}">Edit</button><button class="btn sm" data-reset="${u.id}">Reset password</button></td></tr>`).join('')}</tbody></table></div>`);
  const userForm = (u = {}) => `<div style="display:grid;gap:10px">
    <label class="f req"><span>Full name</span><input name="name" required value="${esc(u.name || '')}"></label>
    <label class="f req"><span>Username</span><input name="username" required minlength="3" maxlength="40" value="${esc(u.username || '')}"></label>
    <label class="f"><span>Work email</span><input name="email" type="email" value="${esc(u.email || '')}"></label>
    <label class="f"><span>Role</span><select name="role">${opts([['sales', 'Sales — sees own & unassigned leads'], ['manager', 'Manager — sees & edits all leads'], ['admin', 'Admin — plus users & settings']], u.role || 'sales', null)}</select></label>
    ${u.id ? `<label class="check"><input type="checkbox" name="active" value="1"${u.active ? ' checked' : ''}> Account active</label>` : ''}</div>`;
  const showPw = (title, username, pw) => openModal(`<h2>${esc(title)}</h2><p>Username: <b class="code">${esc(username)}</b></p><p>Temporary password:</p><div class="secret">${esc(pw)}</div>
    <p class="muted small">Copy it now — it won't be shown again. The user must change it at first login.</p><div class="actions"><button class="btn pri" id="okpw">Done</button></div>`);
  $('#add').onclick = guard(async () => {
    const f = await ask('Add user', userForm(), 'Create user'); if (!f) return;
    const r = await api('POST', '/api/users', f); showPw('User created', r.username, r.tempPassword);
    $('#okpw').onclick = () => { closeModal(); render(); };
  });
  $$('[data-edit]').forEach(b => b.onclick = guard(async () => {
    const u = users.find(x => x.id === Number(b.dataset.edit));
    const f = await ask('Edit user', userForm(u), 'Save'); if (!f) return;
    await api('PUT', '/api/users/' + u.id, { ...f, active: f.active === '1' }); toast('Saved');
    S.users = await api('GET', '/api/users'); render();
  }));
  $$('[data-reset]').forEach(b => b.onclick = guard(async () => {
    const u = users.find(x => x.id === Number(b.dataset.reset));
    if (!(await ask('Reset password?', `<p>Create a new temporary password for <b>${esc(u.name)}</b>? They will be logged out everywhere.</p>`, 'Reset'))) return;
    const r = await api('POST', `/api/users/${u.id}/reset-password`, {}); showPw('Password reset', u.username, r.tempPassword);
    $('#okpw').onclick = () => { closeModal(); render(); };
  }));
}

// ------------------------------------------------------------------ settings (admin)
async function pageSettings() {
  const s = await api('GET', '/api/settings');
  const origin = location.origin;
  shell('settings', `<div class="top"><h1>Settings</h1></div>
    <div class="grid2">
      <form class="card" id="sf"><h2>Access</h2>
        <label class="check"><input type="checkbox" name="sales_see_all"${s.sales_see_all === '1' ? ' checked' : ''}> Sales users can see all leads (they can still only edit their own and unassigned)</label>
        <h2 style="margin-top:18px">Quotation emails</h2>
        <label class="f">Subject keywords (comma separated)<input name="intake_keywords" value="${esc(s.intake_keywords)}"></label>
        <label class="check" style="margin-top:8px"><input type="checkbox" name="intake_require_pdf"${s.intake_require_pdf === '1' ? ' checked' : ''}> Only count emails with a PDF attached</label>
        <p class="small muted">Internal domains (ignored as clients): <b>${esc(s.internal_domains || 'not set — set INTERNAL_DOMAINS in .env')}</b></p>
        <button class="btn pri" style="margin-top:6px">Save</button></form>
      <div class="card"><h2>Outlook connection</h2>
        <p>Status: <b>${s.graph.enabled ? 'Connected' : 'Not connected'}</b></p>
        ${s.graph.enabled ? `<p class="small">Watching: ${esc(s.graph.mailboxes.join(', '))} (${esc(s.graph.folder)})<br>Daily reminder email: ${esc(s.graph.digest)}<br>Last check: ${esc(s.graph.lastRun ? fmtDT(s.graph.lastRun.replace('T', ' ').slice(0, 19)) : '—')}${s.graph.lastError ? `<br><span class="overdue">Last error: ${esc(s.graph.lastError)}</span>` : ''}</p>
          <button class="btn" id="poll">Check mailboxes now</button>` : '<p class="small muted">Set the GRAPH_* values in the .env file (see README) to read quotation emails automatically.</p>'}
        <h2 style="margin-top:18px">Webhook (Power Automate / other tools)</h2>
        <p class="small muted">POST JSON to <span class="code">${esc(origin)}/api/intake/quotation</span> with header <span class="code">X-Api-Key</span>:</p>
        <div class="secret" style="font-size:12px">${esc(s.intake_api_key)}</div>
        <button class="btn sm" id="regen" style="margin-top:8px">Generate new key</button></div>
    </div>
    <div class="grid2" style="margin-top:16px">
      <div class="card"><h2>Recent quotation emails</h2>
        <div class="tbl-wrap" style="box-shadow:none"><table><thead><tr><th>Time</th><th>Result</th><th>Lead</th></tr></thead><tbody>
        ${s.recentIntake.map(i => `<tr><td class="small">${esc(fmtDT(i.created_at))}</td><td>${esc(i.result)}</td><td>${i.lead_id ? `<a href="#/lead/${i.lead_id}">${esc(i.lead_code)}</a>` : ''}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">None yet</td></tr>'}</tbody></table></div></div>
      <form class="card" id="imp"><h2>Import leads from CSV</h2>
        <p class="small muted">Use the same columns as <b>Export CSV</b> (Client Name, Contact Number, Sales, Stage, …). Sales names must match user names.</p>
        <input type="file" name="file" accept=".csv" required><button class="btn" style="margin-top:10px">Import</button>
        <div id="imp-res" class="small" style="margin-top:8px"></div></form>
    </div>`);
  $('#sf').onsubmit = guard(async e => {
    e.preventDefault(); const f = e.target;
    await api('PUT', '/api/settings', { sales_see_all: f.sales_see_all.checked, intake_keywords: f.intake_keywords.value, intake_require_pdf: f.intake_require_pdf.checked });
    toast('Settings saved');
  });
  $('#regen').onclick = guard(async () => { if (!(await ask('New API key?', '<p>The old key stops working immediately. Update any flows that use it.</p>', 'Generate'))) return; await api('PUT', '/api/settings', { regenerate_api_key: true }); render(); });
  const poll = $('#poll'); if (poll) poll.onclick = guard(async () => { poll.disabled = true; poll.textContent = 'Checking…'; await api('POST', '/api/graph/poll', {}); toast('Mailboxes checked'); render(); });
  $('#imp').onsubmit = guard(async e => {
    e.preventDefault(); const fd = new FormData(e.target);
    const r = await api('POST', '/api/import', fd, true);
    $('#imp-res').innerHTML = `Imported <b>${r.created}</b> lead(s).${r.errors.length ? ` ${r.errors.length} row(s) skipped: ` + r.errors.slice(0, 5).map(x => `row ${x.row}: ${esc(x.error)}`).join('; ') : ''}`;
  });
}

boot();
})();
