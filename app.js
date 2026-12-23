'use strict';
/* Job board. Plain script, no build step.
   Job feed: data/jobs.json (made each morning by tools/fetch_jobs.py).
   Your own data (statuses, notes, work-search contacts, jobs you add, fit settings)
   lives in this browser's localStorage under KEY. Use "Download backup" to keep a copy. */
{
const KEY = 'jobboard.v1';
const BOARD = ['Applied', 'Interviewing', 'Offer', 'Rejected', 'Withdrawn'];
const SOURCES = ['Ashby', 'Greenhouse', 'Lever', 'LinkedIn', 'Work at a Startup', 'Company site', 'Referral', 'Other'];
const WHERE = ['Remote US', 'NYC', 'DC area', 'SF Bay Area', 'Other US'];
const LEVELS = ['Staff', 'Lead', 'Principal', 'Senior', 'Manager', 'Mid', 'Junior'];
const DOMAINS = ['AI', 'B2B SaaS', 'Growth', 'Design systems', 'Social', 'Fintech', 'Dev tools', 'Security', 'Privacy', 'Creative tools'];
const SIZES = ['Startup (<200)', 'Growth (200-2k)', 'Enterprise (2k+)'];
const METHODS = ['Online application', 'LinkedIn Easy Apply', 'Email', 'Recruiter', 'Referral', 'In person', 'Phone'];

/* Fit score defaults, from Tracy's resume and project notes (Dec 2026):
   Senior/Staff/Lead IC, B2B + AI, agents and trust, design systems, growth/onboarding,
   social inbox work at HubSpot, marketplace onboarding at Taskrabbit. Remote, NYC or DC. */
const DEF_FIT = {
  w: { level: 3, where: 2, kw: 4, sal: 2, fresh: 1 },
  kws: ['AI', 'agent', 'trust', 'design system', 'growth', 'B2B', 'onboarding', 'experiment', 'workflow', 'prototyp', 'inbox', 'social', 'marketplace', 'LLM', 'zero to one'],
  floor: 180,
  levelScore: { Staff: 1, Lead: 1, Principal: .75, Senior: .85, Manager: .3, Mid: .25, Junior: 0 },
  whereScore: { 'Remote US': 1, NYC: .95, 'DC area': 1, 'SF Bay Area': .35, 'Other US': .3 },
};
const LBL = { level: 'Level', where: 'Location', kw: 'Strength keywords', sal: 'Salary vs floor', fresh: 'Posted recently' };

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeUrl = u => /^https:\/\//i.test(u || '') ? u : '';
const today = (() => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; })();
const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const parse = s => { if (!s) return null; const [y, m, d] = String(s).slice(0, 10).split('-').map(Number); return y ? new Date(y, m - 1, d) : null; };
const fmt = s => { const d = parse(s); return d ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '—'; };
const days = s => { const d = parse(s); return d ? Math.round((today - d) / 864e5) : 9999; };
const TODAY = ymd(today);

/* ---------- stored state ---------- */
let S = { track: {}, manual: [], fit: structuredClone(DEF_FIT), lastVisit: null };
try { const x = JSON.parse(localStorage.getItem(KEY)); if (x) S = { ...S, ...x, fit: { ...structuredClone(DEF_FIT), ...(x.fit || {}) } }; } catch (e) { }
const prevVisit = S.lastVisit;
S.lastVisit = TODAY;
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { alert('Could not save in this browser. Download a backup to keep your changes.'); } };
save();
const tr = id => S.track[id] || (S.track[id] = {});
const status = j => (S.track[j.id] || {}).status || '';

/* ---------- ui state ---------- */
let FEED = [], UPDATED = '', SRCSTAT = [];
let view = ['discover', 'board', 'record'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'discover';
const F = { ppl: new Set(), level: new Set(), where: new Set(), dom: new Set(), size: new Set(), src: new Set() };

/* ---------- people you know (LinkedIn connections export, kept in this browser only) ---------- */
const norm = c => String(c || '').toLowerCase().replace(/&/g, 'and').replace(/[.,'’()]/g, ' ')
  .replace(/\b(inc|llc|ltd|corp|corporation|co|company|technologies|technology|labs|ai|hq|pbc|the)\b/g, ' ').replace(/\s+/g, ' ').trim();
const RECRUITER = /recruit|talent|sourc(er|ing)|people partner|hiring/i;
function peopleAt(j) {
  const k = norm(j.co); if (!k) return [];
  return (S.conns || []).filter(c => { const n = norm(c.co); return n && (n === k || n.startsWith(k + ' ') || k.startsWith(n + ' ')); });
}
function know(j) {
  const t = S.track[j.id] || {}, p = peopleAt(j);
  return { p, rec: p.filter(c => RECRUITER.test(c.pos)), any: p.length > 0 || !!(t.people || '').trim() || !!t.knowPast };
}
const li = (kw, net) => `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(kw)}${net ? `&network=${encodeURIComponent(JSON.stringify(net))}` : ''}&origin=FACETED_SEARCH`;
function parseCsv(text) {
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',') { row.push(f); f = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
    else f += ch;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows;
}
let show = 'new', sort = { k: 'fit', dir: 'desc' }, limit = 150;

const all = () => FEED.concat(S.manual);

/* ---------- fit score ---------- */
function parts(j) {
  const f = S.fit;
  const hay = (j.title + ' ' + (j.text || '') + ' ' + (j.dom || []).join(' ')).toLowerCase();
  const hits = f.kws.filter(k => hay.includes(k.toLowerCase()));
  const v = {
    level: f.levelScore[j.level] ?? .5,
    where: f.whereScore[j.where] ?? .5,
    kw: Math.min(1, hits.length / 4),
    sal: j.sal ? Math.min(1, Math.max(0, 1 - (f.floor - j.sal[1]) / 60)) : .5,
    fresh: (d => d <= 7 ? 1 : d <= 14 ? .85 : d <= 30 ? .6 : d <= 60 ? .3 : .1)(days(j.posted)),
  };
  return { v, hits };
}
function score(j) { const p = parts(j).v; let t = 0, s = 0; for (const k in S.fit.w) { t += S.fit.w[k]; s += S.fit.w[k] * p[k]; } return t ? Math.round(100 * s / t) : 0; }
const cls = n => n >= 75 ? 'hi' : n >= 55 ? 'md' : 'lo';
const sal = j => j.sal ? `$${j.sal[0]}–${j.sal[1]}K` : '—';
const vecOk = j => { const t = S.track[j.id] || {}; return t.applied && t.office && t.contact; };
const vecTag = j => `<span class="vec ${vecOk(j) ? '' : 'no'}">${vecOk(j) ? '✓ Record complete' : 'Record needs info'}</span>`;

/* ---------- filtering ---------- */
function filtered() {
  const q = $('q').value.trim().toLowerCase(), ms = +$('minsal').value, age = +$('age').value;
  return all().filter(j =>
    (!F.level.size || F.level.has(j.level)) && (!F.where.size || F.where.has(j.where)) &&
    (!F.dom.size || (j.dom || []).some(d => F.dom.has(d))) && (!F.size.size || F.size.has(j.size)) &&
    (!F.src.size || F.src.has(j.src)) &&
    (!F.ppl.size || (k => (!F.ppl.has('Know someone there') || k.any) && (!F.ppl.has('Recruiter connection') || k.rec.length > 0))(know(j))) &&
    (ms === 0 || (j.sal && (ms === 1 || j.sal[1] >= ms))) &&
    (days(j.posted) <= age || j.manual) &&
    (!q || (j.co + ' ' + j.title + ' ' + (j.text || '') + ' ' + ((S.track[j.id] || {}).notes || '')).toLowerCase().includes(q)));
}

/* ---------- views ---------- */
function discover() {
  const L = filtered().filter(j => { const s = status(j); return show === 'new' ? (s === '' || s === 'Saved') : show === 'saved' ? s === 'Saved' : s === 'Hidden'; })
    .map(j => ({ ...j, fit: score(j) }));
  const val = j => sort.k === 'sal' ? (j.sal ? j.sal[1] : 0) : sort.k === 'posted' ? -days(j.posted) : (j[sort.k] ?? '');
  L.sort((a, b) => { const x = val(a), y = val(b); const r = x > y ? 1 : x < y ? -1 : 0; return sort.dir === 'asc' ? r : -r; });
  $('count').textContent = `${L.length} job${L.length === 1 ? '' : 's'}`;
  if (!L.length) return `<p class="empty">${show === 'hidden' ? 'Nothing hidden.' : show === 'saved' ? 'No saved jobs yet. Use Save on any row.' : 'No jobs match these filters.'}</p>`;
  const cols = [['fit', 'Fit'], ['title', 'Role'], ['where', 'Location'], ['sal', 'Salary'], ['size', 'Size'], ['posted', 'Posted'], ['src', 'Source']];
  return `<div class="scroll"><table class="stack"><thead><tr>${cols.map(([k, n]) => `<th><button data-sort="${k}" ${sort.k === k ? `data-dir="${sort.dir}"` : ''}>${n}</button></th>`).join('')}<th><span>Actions</span></th></tr></thead><tbody>${L.slice(0, limit).map(j => {
    const s = status(j), isNew = prevVisit && j.seen && j.seen > prevVisit;
    return `<tr class="row ${s === 'Hidden' ? 'dim' : ''}" data-id="${esc(j.id)}" tabindex="0"><td><span class="sc ${cls(j.fit)}">${j.fit}</span></td><td><div class="t">${esc(j.title)}${isNew ? '<span class="new">New</span>' : ''}</div><div class="c">${esc(j.co)} · ${esc(j.level)}${(k => k.any ? ` · <span class="who">${k.p.length ? `${k.p.length} connection${k.p.length > 1 ? 's' : ''}` : 'You know someone'}${k.rec.length ? ', incl. recruiter' : ''}</span>` : '')(know(j))}</div></td><td>${esc(j.where)}<div class="c">${esc((j.loc || '').slice(0, 60))}</div></td><td class="num">${sal(j)}</td><td>${esc(j.size || '—')}</td><td>${fmt(j.posted)}</td><td>${esc(j.src)}</td><td><div class="rb"><button class="ap" data-act="save" aria-pressed="${s === 'Saved'}">${s === 'Saved' ? 'Saved' : 'Save'}</button><button class="ap go" data-act="apply">Mark applied</button><button class="ap" data-act="hide">${s === 'Hidden' ? 'Unhide' : 'Hide'}</button></div></td></tr>`;
  }).join('')}</tbody></table></div>${L.length > limit ? `<button class="btn ghost more" id="showmore">Show ${Math.min(150, L.length - limit)} more</button>` : ''}`;
}

function board() {
  const L = all().filter(j => BOARD.includes(status(j))).map(j => ({ ...j, fit: score(j) }));
  $('count').textContent = `${L.length} application${L.length === 1 ? '' : 's'}`;
  L.sort((a, b) => (S.track[b.id].applied || '').localeCompare(S.track[a.id].applied || ''));
  return `<div class="kan">${BOARD.map(s => { const c = L.filter(j => status(j) === s); return `<section class="col" data-s="${s}"><h3>${s} <span>${c.length}</span></h3>${c.map(j => { const t = S.track[j.id]; return `<button class="kc" draggable="true" data-id="${esc(j.id)}"><span class="t">${esc(j.title)}</span><span class="c">${esc(j.co)} · ${esc(j.where)}</span><span class="r"><span class="sc ${cls(j.fit)}">${j.fit}</span><span>Applied ${fmt(t.applied)}</span></span><span class="r">${vecTag(j)}</span></button>`; }).join('')}</section>`; }).join('')}</div>
  <p class="why">Drag a card to change its status, or open it to edit the tracker and work-search record. To move a job back to the table, set its status to Saved.</p>`;
}

function weekStart(d) { const x = new Date(d); x.setDate(x.getDate() - x.getDay()); return x; }
function contacts() {
  return all().filter(j => (S.track[j.id] || {}).applied).map(j => ({ j, t: S.track[j.id] }))
    .sort((a, b) => b.t.applied.localeCompare(a.t.applied));
}
function record() {
  const C = contacts();
  $('count').textContent = `${C.length} contact${C.length === 1 ? '' : 's'}`;
  if (!C.length) return `<p class="empty">No employer contacts yet. When you mark a job applied, it shows up here by week.</p>`;
  const weeks = new Map();
  for (const c of C) { const k = ymd(weekStart(parse(c.t.applied))); if (!weeks.has(k)) weeks.set(k, []); weeks.get(k).push(c); }
  const cur = ymd(weekStart(today));
  if (!weeks.has(cur)) weeks.set(cur, []);
  const keys = [...weeks.keys()].sort().reverse();
  return `<div class="row2"><button class="btn ghost small" id="csvall">Download all as CSV</button><button class="btn ghost small" id="copyall">Copy all for a spreadsheet</button><span class="msg" id="recmsg"></span></div>
  <p class="why">VEC asks for at least two employer contacts each week, Sunday to Saturday, and you keep the record for a year. Fields marked missing are needed if you're audited.</p>
  ${keys.map(k => { const rows = weeks.get(k), s = parse(k), e = new Date(s); e.setDate(e.getDate() + 6); const ok = rows.length >= 2;
    return `<section class="week"><h3>Week of ${fmt(k)} to ${fmt(ymd(e))} <span class="${ok ? 'ok' : 'short'}">${rows.length} of 2${ok ? ', done' : k === cur ? ', in progress' : ', short'}</span></h3>${rows.length ? `<div class="scroll"><table class="stack"><thead><tr><th><span>Date</span></th><th><span>Employer</span></th><th><span>Position</span></th><th><span>How</span></th><th><span>Office address</span></th><th><span>Contact</span></th><th><span>Result</span></th></tr></thead><tbody>${rows.map(({ j, t }) => `<tr class="row" data-id="${esc(j.id)}" tabindex="0"><td>${fmt(t.applied)}</td><td>${esc(j.co)}</td><td>${esc(t.pos || j.title)}</td><td>${esc(t.method || 'Online application')}</td>${t.office ? `<td>${esc(t.office)}</td>` : '<td class="miss">Missing</td>'}${t.contact ? `<td>${esc(t.contact)}</td>` : '<td class="miss">Missing</td>'}<td>${esc(t.result || status(j))}</td></tr>`).join('')}</tbody></table></div>` : ''}</section>`; }).join('')}`;
}

function render() {
  const wrap = document.querySelector('.wrap');
  wrap.classList.toggle('nofilter', view !== 'discover');
  $('show').hidden = view !== 'discover';
  $('show').innerHTML = [['new', 'To review'], ['saved', 'Saved'], ['hidden', 'Hidden']].map(([k, n]) => `<button class="pill" data-show="${k}" aria-pressed="${show === k}">${n}</button>`).join('');
  $('view').innerHTML = view === 'board' ? board() : view === 'record' ? record() : discover();
  document.querySelectorAll('.tab').forEach(t => t.setAttribute('aria-selected', t.dataset.v === view));
  const A = all();
  $('n-discover').textContent = A.filter(j => ['', 'Saved'].includes(status(j))).length;
  $('n-board').textContent = A.filter(j => BOARD.includes(status(j))).length;
  const C = contacts();
  $('n-record').textContent = C.length;
  const ws = ymd(weekStart(today));
  const wk = C.filter(c => c.t.applied >= ws).length;
  $('wkc').textContent = `${wk}/2`; $('wkc').classList.toggle('short', wk < 2);
  $('act').textContent = A.filter(j => ['Applied', 'Interviewing', 'Offer'].includes(status(j))).length;
  $('top').textContent = A.filter(j => status(j) === '' && days(j.posted) <= 30 && score(j) >= 75).length;
}

/* ---------- sidebar ---------- */
function side() {
  $('weights').innerHTML = Object.keys(S.fit.w).map(k => `<label class="w" for="w-${k}">${LBL[k]}<output id="o-${k}">×${S.fit.w[k]}</output></label><input type="range" id="w-${k}" data-k="${k}" min="0" max="5" value="${S.fit.w[k]}">`).join('');
  $('kws').innerHTML = S.fit.kws.map((k, i) => `<button data-i="${i}" aria-label="Remove ${esc(k)}">${esc(k)} ×</button>`).join('');
  $('floor').value = S.fit.floor; $('floorO').textContent = '$' + S.fit.floor + 'K';
}
function filters() {
  const opts = { ppl: ['People', ['Know someone there', 'Recruiter connection']], level: ['Level', LEVELS], where: ['Location', WHERE], dom: ['Domain', DOMAINS], size: ['Company size', SIZES], src: ['Source', SOURCES] };
  $('filters').innerHTML = Object.entries(opts).map(([f, [n, o]]) => `<fieldset><legend>${n}</legend><div class="pills" data-f="${f}">${o.map(x => `<button class="pill" aria-pressed="${F[f].has(x)}" data-o="${esc(x)}">${esc(x)}</button>`).join('')}</div></fieldset>`).join('');
}

/* ---------- actions ---------- */
function markApplied(j) {
  const t = tr(j.id);
  t.status = 'Applied'; t.applied = t.applied || TODAY; t.result = t.result || 'Awaiting response';
  t.pos = t.pos || j.title; t.method = t.method || (j.src === 'LinkedIn' ? 'LinkedIn Easy Apply' : 'Online application');
  save(); render(); openJob(j.id, true);
}

const D = $('dlg'), D2 = $('dlg2');
function openJob(id, fromApply) {
  const j = all().find(x => x.id === id); if (!j) return;
  const t = tr(j.id), p = parts(j), f = score(j), url = safeUrl(j.url);
  D.innerHTML = `<div class="dh"><button class="x" data-close aria-label="Close">×</button><h2 id="dt">${esc(j.title)}</h2><div class="c">${esc(j.co)} · ${esc(j.loc || j.where)} · <span class="num">${sal(j)}</span> · ${esc(j.src)}, posted ${fmt(j.posted)}</div>${url ? `<div><a href="${esc(url)}" target="_blank" rel="noopener">Open the posting</a></div>` : ''}</div>
  <div class="db">
   ${fromApply ? '<p class="msg">Marked applied. Add the office address and a contact below so your work-search record is complete.</p>' : ''}
   <section><h3>Fit score <span class="sc ${cls(f)}">${f}</span></h3><div class="brk">${Object.keys(S.fit.w).map(k => `<div><span>${LBL[k]}</span><i><s style="width:${Math.round(p.v[k] * 100)}%"></s></i><span class="num">×${S.fit.w[k]}</span></div>`).join('')}</div><p class="why" style="margin-top:8px">${p.hits.length ? `Matches <b>${p.hits.map(esc).join(', ')}</b>` : 'None of your strength keywords appear in this posting.'}</p></section>
   <section class="vecbox"><h3>People at ${esc(j.co)}</h3>
    ${(k => k.p.length ? `<ul class="ppl">${k.p.map(c => `<li>${safeUrl(c.url) ? `<a href="${esc(c.url)}" target="_blank" rel="noopener">${esc(c.name)}</a>` : esc(c.name)}, ${esc(c.pos || 'no title')}${RECRUITER.test(c.pos) ? ' <span class="who">Recruiter</span>' : ''}</li>`).join('')}</ul>` : `<p>${(S.conns || []).length ? 'None of your LinkedIn connections list this as their current company.' : 'Import your LinkedIn connections (Backup and import menu) to see who you know here.'}</p>`)(know(j))}
    <div class="row2"><a class="btn ghost small" href="${li(j.co, ['F'])}" target="_blank" rel="noopener">Your connections</a><a class="btn ghost small" href="${li(j.co + ' recruiter', ['F', 'S'])}" target="_blank" rel="noopener">Recruiters</a><a class="btn ghost small" href="${li(j.co + ' design', ['S'])}" target="_blank" rel="noopener">2nd-degree designers</a></div>
    <p>LinkedIn's search also matches people who used to work here. Check their profile dates for anyone who left in the past year.</p>
    <div class="frm"><label class="full">People notes (who you know, referrals asked)<textarea id="f-people">${esc(t.people || '')}</textarea></label>
    <label class="full chk"><input type="checkbox" id="f-past" ${t.knowPast ? 'checked' : ''}> I know someone who left in the past year</label></div></section>
   <section><h3>Tracker</h3><div class="frm">
    <label>Status<select id="f-status">${['', 'Saved', ...BOARD, 'Hidden'].map(s => `<option value="${s}" ${s === (t.status || '') ? 'selected' : ''}>${s || 'Not saved'}</option>`).join('')}</select></label>
    <label>Date applied<input type="date" id="f-applied" value="${esc(t.applied || '')}"></label>
    <label class="full">Notes<textarea id="f-notes">${esc(t.notes || '')}</textarea></label></div></section>
   <section class="vecbox"><h3>Work-search record</h3><p>What VEC asks you to keep for each employer contact.</p><div class="frm">
    <label>How you applied<select id="f-method">${METHODS.map(m => `<option ${m === (t.method || 'Online application') ? 'selected' : ''}>${m}</option>`).join('')}</select></label>
    <label>Position applied for<input type="text" id="f-pos" value="${esc(t.pos || j.title)}"></label>
    <label class="full">Employer office address<input type="text" id="f-office" value="${esc(t.office || '')}" placeholder="Street, city, state"></label>
    <label class="full">Contact person, email or phone<input type="text" id="f-contact" value="${esc(t.contact || '')}" placeholder="Name, recruiter email or careers portal"></label>
    <label class="full">Result<input type="text" id="f-result" value="${esc(t.result || '')}" placeholder="Awaiting response, interview, rejected…"></label></div></section>
   <div class="row2"><button class="btn" id="f-save">Save</button><button class="btn ghost" data-close>Cancel</button>${j.manual ? '<button class="btn danger" id="f-del">Delete this job</button>' : ''}</div>
   ${j.text ? `<details><summary>Posting excerpt</summary><p class="why" style="margin-top:8px">${esc(j.text.slice(0, 1500))}…</p></details>` : ''}
  </div>`;
  D.showModal();
  D.querySelector('#f-save').addEventListener('click', () => {
    const g = i => D.querySelector('#' + i).value.trim();
    Object.assign(t, { status: g('f-status'), applied: g('f-applied'), notes: g('f-notes'), method: g('f-method'), pos: g('f-pos'), office: g('f-office'), contact: g('f-contact'), result: g('f-result'), people: g('f-people'), knowPast: D.querySelector('#f-past').checked });
    if (BOARD.includes(t.status) && !t.applied) t.applied = TODAY;
    save(); D.close(); render();
  });
  D.querySelector('#f-del')?.addEventListener('click', () => {
    if (!confirm('Delete this job and its tracker info?')) return;
    S.manual = S.manual.filter(x => x.id !== j.id); delete S.track[j.id]; save(); D.close(); render();
  });
}

function guessSource(u) {
  const h = (() => { try { return new URL(u).hostname; } catch (e) { return ''; } })();
  return /linkedin/.test(h) ? 'LinkedIn' : /workatastartup|ycombinator/.test(h) ? 'Work at a Startup' : /ashbyhq/.test(h) ? 'Ashby' : /greenhouse/.test(h) ? 'Greenhouse' : /lever\.co/.test(h) ? 'Lever' : h ? 'Company site' : 'Other';
}
function guessLevel(t) { return /principal/i.test(t) ? 'Principal' : /staff/i.test(t) ? 'Staff' : /lead|founding|head of/i.test(t) ? 'Lead' : /manager|director/i.test(t) ? 'Manager' : /senior|sr\b/i.test(t) ? 'Senior' : 'Mid'; }

function addJob() {
  D2.innerHTML = `<div class="dh"><button class="x" data-close aria-label="Close">×</button><h2 id="d2t">Add a job</h2><div class="c">For LinkedIn, Work at a Startup, referrals or any board that isn't pulled in automatically.</div></div>
  <form class="db" id="addform"><div class="frm">
   <label class="full">Posting link<input type="url" id="a-url" placeholder="https://"></label>
   <label>Company<input type="text" id="a-co" required></label>
   <label>Role title<input type="text" id="a-title" required></label>
   <label>Location<select id="a-where">${WHERE.map(w => `<option>${w}</option>`).join('')}</select></label>
   <label>Location details<input type="text" id="a-loc" placeholder="e.g. New York, hybrid 3 days"></label>
   <label>Salary low ($K)<input type="number" id="a-lo" min="0" max="900"></label>
   <label>Salary high ($K)<input type="number" id="a-hi" min="0" max="900"></label>
   <label>Source<select id="a-src">${SOURCES.map(s => `<option>${s}</option>`).join('')}</select></label>
   <label>Company size<select id="a-size"><option value="">Not sure</option>${SIZES.map(s => `<option>${s}</option>`).join('')}</select></label>
   <label>Date posted<input type="date" id="a-posted" value="${TODAY}"></label>
   <label>Domain tags<input type="text" id="a-dom" placeholder="AI, B2B SaaS"></label>
   <label class="full">Paste the job description (optional, improves the fit score)<textarea id="a-text"></textarea></label>
  </div><div class="row2"><button class="btn" type="submit">Add to table</button><button class="btn ghost" type="button" data-close>Cancel</button></div></form>`;
  D2.showModal();
  D2.querySelector('#a-url').addEventListener('change', e => { D2.querySelector('#a-src').value = guessSource(e.target.value); });
  D2.querySelector('#addform').addEventListener('submit', e => {
    e.preventDefault();
    const g = i => D2.querySelector('#' + i).value.trim();
    const lo = +g('a-lo'), hi = +g('a-hi'), title = g('a-title');
    const j = { id: 'm-' + Date.now().toString(36), manual: true, co: g('a-co'), title, url: g('a-url'), where: g('a-where'), loc: g('a-loc'), sal: lo && hi ? [lo, hi] : hi ? [hi, hi] : null, src: g('a-src'), size: g('a-size'), posted: g('a-posted') || TODAY, seen: TODAY, level: guessLevel(title), dom: g('a-dom').split(',').map(s => s.trim()).filter(Boolean), text: g('a-text').slice(0, 2500) };
    S.manual.push(j); tr(j.id).status = 'Saved'; save(); D2.close(); show = 'new'; view = 'discover'; render();
  });
}

/* Import rows copied from the Google Sheet tracker: Company, Role, Compensation, Status, Notes, Link */
function importSheet() {
  D2.innerHTML = `<div class="dh"><button class="x" data-close aria-label="Close">×</button><h2 id="d2t">Import from Google Sheet</h2><div class="c">In the Sheet, select all rows including the header row (Company, Role, Compensation, Status, Notes, Link), copy, and paste here. Extra columns such as Date applied, Office or Contact are picked up too.</div></div>
  <div class="db"><textarea id="i-text" style="min-height:200px" placeholder="Paste here"></textarea><div class="row2"><button class="btn" id="i-go">Preview</button><span class="msg" id="i-msg"></span></div><div id="i-prev"></div></div>`;
  D2.showModal();
  let rows = [];
  D2.querySelector('#i-go').addEventListener('click', () => {
    const raw = D2.querySelector('#i-text').value.replace(/\r/g, '');
    const lines = raw.split('\n').filter(l => l.trim());
    if (lines.length < 2) { D2.querySelector('#i-msg').textContent = 'Paste the header row and at least one job.'; return; }
    const sep = lines[0].includes('\t') ? '\t' : ',';
    const head = lines[0].split(sep).map(h => h.trim().toLowerCase());
    const col = (...names) => head.findIndex(h => names.some(n => h.includes(n)));
    const ix = { co: col('company'), title: col('role', 'title', 'position'), comp: col('comp', 'salary', 'pay'), st: col('status'), notes: col('note'), url: col('link', 'url'), date: col('date', 'applied on'), office: col('office', 'address'), contact: col('contact') };
    rows = lines.slice(1).map(l => l.split(sep)).filter(c => c[ix.co]?.trim()).map(c => {
      const v = k => ix[k] >= 0 ? (c[ix[k]] || '').trim() : '';
      const nums = (v('comp').match(/\d{2,3}(?:,\d{3})?\s*[kK]?/g) || []).map(n => { const x = parseFloat(n.replace(/,/g, '')); return x > 1000 ? Math.round(x / 1000) : Math.round(x); }).filter(n => n >= 50 && n <= 900);
      const st = v('st').toLowerCase();
      const status = /reject|declin|no longer/.test(st) ? 'Rejected' : /interview|screen|onsite/.test(st) ? 'Interviewing' : /offer/.test(st) ? 'Offer' : /withdr/.test(st) ? 'Withdrawn' : /appl/.test(st) ? 'Applied' : 'Saved';
      const d = v('date'), dd = d && !isNaN(new Date(d)) ? ymd(new Date(d)) : '';
      return { co: v('co'), title: v('title') || 'Product Designer', url: v('url'), comp: nums, status, notes: v('notes'), applied: dd, office: v('office'), contact: v('contact') };
    });
    const applied = rows.filter(r => BOARD.includes(r.status));
    D2.querySelector('#i-prev').innerHTML = `<p class="why">${rows.length} jobs found: ${applied.length} go to the board, ${rows.length - applied.length} to the table as Saved. ${applied.filter(r => !r.applied).length ? `${applied.filter(r => !r.applied).length} applied jobs have no date; their work-search record will ask for one.` : ''}</p><div class="scroll" style="max-height:240px;margin-top:8px"><table><tbody>${rows.map(r => `<tr><td>${esc(r.co)}</td><td>${esc(r.title)}</td><td>${esc(r.status)}</td></tr>`).join('')}</tbody></table></div><div class="row2" style="margin-top:10px"><button class="btn" id="i-add">Import ${rows.length} jobs</button></div>`;
    D2.querySelector('#i-add').addEventListener('click', () => {
      const have = new Set(S.manual.map(m => (m.co + '|' + m.title).toLowerCase()));
      let n = 0;
      rows.forEach((r, i) => {
        if (have.has((r.co + '|' + r.title).toLowerCase())) return;
        const id = 'm-' + Date.now().toString(36) + '-' + i;
        S.manual.push({ id, manual: true, co: r.co, title: r.title, url: r.url, where: 'Other US', loc: '', sal: r.comp.length >= 2 ? [Math.min(...r.comp), Math.max(...r.comp)] : r.comp.length ? [r.comp[0], r.comp[0]] : null, src: guessSource(r.url), size: '', posted: r.applied || TODAY, seen: TODAY, level: guessLevel(r.title), dom: [], text: '' });
        S.track[id] = { status: r.status, notes: r.notes, applied: BOARD.includes(r.status) ? r.applied : '', office: r.office, contact: r.contact, pos: r.title, method: 'Online application', result: r.status === 'Rejected' ? 'Rejected' : '' };
        n++;
      });
      save(); D2.close(); render();
      $('feedline').insertAdjacentHTML('beforeend', ` <span class="msg">Imported ${n} jobs.</span>`);
    });
  });
}

function connsDlg() {
  const n = (S.conns || []).length;
  D2.innerHTML = `<div class="dh"><button class="x" data-close aria-label="Close">×</button><h2 id="d2t">Import LinkedIn connections</h2><div class="c">${n ? `${n} connections imported${S.connsDate ? ` on ${fmt(S.connsDate)}` : ''}. Import a newer file any time to refresh.` : 'Lets the board show who you know at each company. The file stays in this browser.'}</div></div>
  <div class="db"><ol class="steps"><li>On LinkedIn, open <a href="https://www.linkedin.com/mypreferences/d/download-my-data" target="_blank" rel="noopener">Settings → Data privacy → Get a copy of your data</a>.</li><li>Pick "Want something in particular?", tick <b>Connections</b>, and request the archive.</li><li>LinkedIn emails you a link, usually within 10 minutes. Download and unzip it.</li><li>Choose <b>Connections.csv</b> below.</li></ol>
  <label class="btn">Choose Connections.csv<input type="file" id="c-file" accept=".csv,text/csv" hidden></label><p class="msg" id="c-msg"></p>
  <p class="why">The export lists each connection's current company and title, not past jobs. For people who left recently, use the LinkedIn links on each job and the "left in the past year" box.</p></div>`;
  D2.showModal();
  D2.querySelector('#c-file').addEventListener('change', async e => {
    const f = e.target.files[0]; if (!f) return;
    const rows = parseCsv(await f.text());
    const hi = rows.findIndex(r => r.some(c => /^first name$/i.test(c.trim())));
    if (hi < 0) { D2.querySelector('#c-msg').textContent = "That doesn't look like LinkedIn's Connections.csv."; return; }
    const h = rows[hi].map(c => c.trim().toLowerCase()), ix = n => h.indexOf(n);
    S.conns = rows.slice(hi + 1).filter(r => r.length > 2).map(r => ({ name: `${r[ix('first name')] || ''} ${r[ix('last name')] || ''}`.trim(), url: r[ix('url')] || '', co: r[ix('company')] || '', pos: r[ix('position')] || '', on: r[ix('connected on')] || '' })).filter(c => c.name);
    S.connsDate = TODAY; save(); render();
    const hits = new Set(all().filter(j => peopleAt(j).length).map(j => j.co));
    D2.querySelector('#c-msg').textContent = `Imported ${S.conns.length} connections. You know people at ${hits.size} of the companies on the board.`;
  });
}

function sourcesDlg() {
  D2.innerHTML = `<div class="dh"><button class="x" data-close aria-label="Close">×</button><h2 id="d2t">Job board sources</h2><div class="c">Checked every morning. To add or fix a company, edit config/sources.json in the GitHub repo.</div></div>
  <div class="db"><div class="scroll"><table class="src-list"><thead><tr><th><span>Company</span></th><th><span>Board</span></th><th><span>Design roles</span></th></tr></thead><tbody>${SRCSTAT.map(s => `<tr><td>${esc(s.company)}</td><td>${esc(s.ats)}/${esc(s.slug)}</td><td>${s.error ? `<span class="err">${esc(s.error)}</span>` : `${esc(s.design_roles)} of ${esc(s.postings)}`}</td></tr>`).join('') || '<tr><td>No status yet.</td></tr>'}</tbody></table></div></div>`;
  D2.showModal();
}

function csv(rows) { return rows.map(r => r.map(c => /[",\n]/.test(c) ? `"${String(c).replace(/"/g, '""')}"` : c).join(',')).join('\n'); }
function recordRows(sep) {
  const head = ['Date', 'Employer', 'Position', 'How', 'Office address', 'Contact', 'Result', 'Link'];
  const rows = contacts().map(({ j, t }) => [t.applied, j.co, t.pos || j.title, t.method || 'Online application', t.office || '', t.contact || '', t.result || status(j), j.url || '']);
  return sep === '\t' ? [head, ...rows].map(r => r.map(c => String(c).replace(/\s+/g, ' ')).join('\t')).join('\n') : csv([head, ...rows]);
}
function download(name, text, type) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; document.body.append(a); a.click(); a.remove();
}

/* ---------- events ---------- */
document.addEventListener('click', e => { if (e.target.closest('[data-close]')) e.target.closest('dialog').close(); });
[D, D2].forEach(d => d.addEventListener('click', e => { if (e.target === d) d.close(); }));
document.querySelectorAll('.tab').forEach(t => t.addEventListener('click', () => { view = t.dataset.v; history.replaceState(null, '', '#' + view); render(); }));
addEventListener('hashchange', () => { const h = location.hash.slice(1); if (['discover', 'board', 'record'].includes(h)) { view = h; render(); } });
$('filters').addEventListener('click', e => { const b = e.target.closest('[data-o]'); if (!b) return; const f = b.closest('[data-f]').dataset.f, o = b.dataset.o; F[f].has(o) ? F[f].delete(o) : F[f].add(o); b.setAttribute('aria-pressed', F[f].has(o)); limit = 150; render(); });
$('clearf').addEventListener('click', () => { Object.values(F).forEach(s => s.clear()); $('q').value = ''; $('minsal').value = '0'; $('age').value = '30'; filters(); render(); });
['q', 'minsal', 'age'].forEach(id => $(id).addEventListener('input', () => { limit = 150; render(); }));
$('show').addEventListener('click', e => { const b = e.target.closest('[data-show]'); if (b) { show = b.dataset.show; render(); } });
$('weights').addEventListener('input', e => { const k = e.target.dataset.k; if (!k) return; S.fit.w[k] = +e.target.value; $('o-' + k).textContent = '×' + S.fit.w[k]; save(); render(); });
$('kws').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; S.fit.kws.splice(+b.dataset.i, 1); save(); side(); render(); });
const addKw = () => { const v = $('newkw').value.trim(); if (v && !S.fit.kws.includes(v)) { S.fit.kws.push(v); save(); side(); render(); } $('newkw').value = ''; };
$('addkw').addEventListener('click', addKw);
$('newkw').addEventListener('keydown', e => { if (e.key === 'Enter') addKw(); });
$('floor').addEventListener('input', e => { S.fit.floor = +e.target.value; $('floorO').textContent = '$' + S.fit.floor + 'K'; save(); render(); });
$('reset').addEventListener('click', () => { S.fit = structuredClone(DEF_FIT); save(); side(); render(); });
$('addjob').addEventListener('click', addJob);
$('more').addEventListener('click', () => { const m = $('menu'); m.hidden = !m.hidden; $('more').setAttribute('aria-expanded', !m.hidden); });
document.addEventListener('click', e => { if (!e.target.closest('.acts')) { $('menu').hidden = true; $('more').setAttribute('aria-expanded', 'false'); } });
$('m-backup').addEventListener('click', () => download(`job-board-backup-${TODAY}.json`, JSON.stringify(S, null, 1), 'application/json'));
$('m-restore').addEventListener('change', async e => {
  const f = e.target.files[0]; if (!f) return;
  try { const x = JSON.parse(await f.text()); if (!x.track) throw 0; if (!confirm('Replace what is saved in this browser with this backup?')) return; S = { ...S, ...x, fit: { ...structuredClone(DEF_FIT), ...(x.fit || {}) } }; save(); side(); render(); }
  catch (err) { alert('That file is not a job board backup.'); }
  e.target.value = '';
});
$('m-import').addEventListener('click', importSheet);
$('m-sources').addEventListener('click', sourcesDlg);
$('m-conns').addEventListener('click', connsDlg);

const V = $('view');
V.addEventListener('click', e => {
  if (e.target.id === 'showmore') { limit += 150; render(); return; }
  if (e.target.id === 'csvall') { download(`work-search-record-${TODAY}.csv`, recordRows(','), 'text/csv'); return; }
  if (e.target.id === 'copyall') { navigator.clipboard.writeText(recordRows('\t')).then(() => $('recmsg').textContent = 'Copied. Paste into a sheet.', () => $('recmsg').textContent = 'Copy was blocked by the browser.'); return; }
  const s = e.target.closest('[data-sort]');
  if (s) { const k = s.dataset.sort; sort = sort.k === k ? { k, dir: sort.dir === 'asc' ? 'desc' : 'asc' } : { k, dir: ['title', 'where', 'src', 'size'].includes(k) ? 'asc' : 'desc' }; render(); return; }
  const row = e.target.closest('[data-id]'); if (!row) return;
  const j = all().find(x => x.id === row.dataset.id);
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act === 'save') { const t = tr(j.id); t.status = t.status === 'Saved' ? '' : 'Saved'; save(); render(); return; }
  if (act === 'hide') { const t = tr(j.id); t.status = t.status === 'Hidden' ? '' : 'Hidden'; save(); render(); return; }
  if (act === 'apply') { markApplied(j); return; }
  openJob(j.id);
});
V.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('tr.row')) openJob(e.target.dataset.id); });
V.addEventListener('dragstart', e => { const c = e.target.closest('.kc'); if (c) e.dataTransfer.setData('text/plain', c.dataset.id); });
V.addEventListener('dragover', e => { const c = e.target.closest('.col'); if (c) { e.preventDefault(); c.classList.add('over'); } });
V.addEventListener('dragleave', e => { const c = e.target.closest('.col'); if (c && !c.contains(e.relatedTarget)) c.classList.remove('over'); });
V.addEventListener('drop', e => { const c = e.target.closest('.col'); if (!c) return; e.preventDefault(); const t = tr(e.dataTransfer.getData('text/plain')); t.status = c.dataset.s; if (c.dataset.s === 'Rejected' && !t.result) t.result = 'Rejected'; save(); render(); });

/* ---------- refresh ---------- */
const REPO = 'tracyyanglu-design/job-board', WF = 'update.yml';
const RUNS_PAGE = `https://github.com/${REPO}/actions/workflows/${WF}`;
const tok = { get: () => { try { return localStorage.getItem('jobboard.gh') || ''; } catch (e) { return ''; } }, set: v => { try { v ? localStorage.setItem('jobboard.gh', v) : localStorage.removeItem('jobboard.gh'); } catch (e) { } } };
let polling = null, pollStart = 0;
function ago(iso) {
  const m = Math.round((Date.now() - new Date(iso)) / 6e4);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 60 * 24 ? `${Math.round(m / 60)} hour${Math.round(m / 60) > 1 ? 's' : ''} ago` : `${Math.round(m / 1440)} day${Math.round(m / 1440) > 1 ? 's' : ''} ago`;
}
function feedline(state) {
  const bad = SRCSTAT.filter(s => s.error).length;
  const when = UPDATED ? new Date(UPDATED).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
  $('feedline').innerHTML = `<span class="last">Last refreshed <b>${UPDATED ? esc(ago(UPDATED)) : 'never'}</b>${when ? ` (${esc(when)})` : ''}</span>
    <button class="btn small" id="refresh" ${state ? 'disabled' : ''}>${state ? 'Refreshing…' : 'Refresh now'}</button>
    <span class="rstate">${state ? esc(state) : `${FEED.length} design roles from ${SRCSTAT.length - bad} company job boards. Refreshes on its own once a day.`}</span>
    ${bad && !state ? `<button class="link" id="badsrc">${bad} board${bad > 1 ? 's' : ''} couldn't be read</button>` : ''}`;
  $('badsrc')?.addEventListener('click', sourcesDlg);
  $('refresh').addEventListener('click', refresh);
}
function load(bust) {
  const q = bust ? '?t=' + Date.now() : '';
  return Promise.all([
    fetch('data/jobs.json' + q, { cache: 'no-cache' }).then(r => r.ok ? r.json() : { jobs: [] }),
    fetch('data/status.json' + q, { cache: 'no-cache' }).then(r => r.ok ? r.json() : { sources: [] }).catch(() => ({ sources: [] })),
  ]).then(([d, st]) => { FEED = d.jobs || []; UPDATED = d.updated || ''; SRCSTAT = st.sources || []; feedline(); render(); });
}
async function latestRun() {
  const r = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/${WF}/runs?per_page=1`, { cache: 'no-store' });
  if (!r.ok) throw new Error('GitHub ' + r.status);
  return (await r.json()).workflow_runs?.[0];
}
function watch(since) {
  clearInterval(polling); pollStart = Date.now();
  feedline('Getting the latest jobs. This takes about 2 minutes; you can keep working.');
  const tick = async () => {
    try {
      const run = await latestRun();
      if (run && run.status === 'completed' && new Date(run.created_at) >= since) {
        clearInterval(polling);
        if (run.conclusion === 'success') {
          const before = UPDATED;
          setTimeout(() => load(true).then(() => { if (UPDATED === before) feedline('Done. The new list can take a few more minutes to appear; reload the page if it hasn\'t changed.'); }), 15000);
        } else feedline(); 
        if (run.conclusion !== 'success') $('feedline').insertAdjacentHTML('beforeend', ` <a href="${esc(run.html_url)}" target="_blank" rel="noopener">The refresh failed. See what happened</a>`);
      }
    } catch (e) { }
    if (Date.now() - pollStart > 8 * 6e4) { clearInterval(polling); feedline(); }
  };
  polling = setInterval(tick, 15000); setTimeout(tick, 5000);
}
async function refresh() {
  const t = tok.get();
  if (!t) return tokenDlg();
  const since = new Date(Date.now() - 60000);
  feedline('Starting…');
  const r = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/${WF}/dispatches`, { method: 'POST', headers: { Authorization: 'Bearer ' + t, Accept: 'application/vnd.github+json' }, body: JSON.stringify({ ref: 'main' }) }).catch(() => null);
  if (r && r.status === 204) return watch(since);
  feedline();
  if (r && (r.status === 401 || r.status === 403 || r.status === 404)) { tok.set(''); tokenDlg('That GitHub token didn\'t work (it may have expired). Make a new one below.'); }
  else $('feedline').insertAdjacentHTML('beforeend', ' <span class="err">Couldn\'t reach GitHub. Try again in a minute.</span>');
}
function tokenDlg(err) {
  D2.innerHTML = `<div class="dh"><button class="x" data-close aria-label="Close">×</button><h2 id="d2t">Turn on the Refresh button</h2><div class="c">One-time setup. The refresh runs on GitHub, so the button needs a key that can start it. The key stays in this browser and is never in your backups.</div></div>
  <div class="db">${err ? `<p class="err">${esc(err)}</p>` : ''}
  <ol class="steps"><li>Open <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">GitHub → New fine-grained token</a>.</li><li>Name it "Job board refresh" and pick an expiration (1 year is fine).</li><li>Under <b>Repository access</b>, choose <b>Only select repositories</b> → <b>job-board</b>.</li><li>Under <b>Permissions → Repository permissions</b>, set <b>Actions</b> to <b>Read and write</b>. Leave everything else as is.</li><li>Click <b>Generate token</b>, copy it, and paste it here.</li></ol>
  <div class="frm"><label class="full">Token<input type="text" id="t-val" autocomplete="off" spellcheck="false" placeholder="github_pat_…"></label></div>
  <div class="row2"><button class="btn" id="t-save">Save and refresh</button><a class="btn ghost" href="${RUNS_PAGE}" target="_blank" rel="noopener">Or run it on GitHub instead</a></div>
  <p class="why">On GitHub, click "Run workflow", then come back here. This page notices the refresh and updates on its own.</p></div>`;
  D2.showModal();
  D2.querySelector('#t-save').addEventListener('click', () => { const v = D2.querySelector('#t-val').value.trim(); if (!v) return; tok.set(v); D2.close(); refresh(); });
  D2.querySelector('a[href="' + RUNS_PAGE + '"]').addEventListener('click', () => { D2.close(); watch(new Date(Date.now() - 60000)); });
}

/* ---------- load ---------- */
side(); filters(); render();
load().then(async () => {
  try { const run = await latestRun(); if (run && run.status !== 'completed') watch(new Date(run.created_at)); } catch (e) { }
}).catch(() => { $('feedline').textContent = 'Could not load the job feed. Jobs you added yourself still show.'; });
setInterval(() => { const b = $('feedline').querySelector('.last b'); if (b && UPDATED) b.textContent = ago(UPDATED); }, 60000);
}
