// Central search across your workspace. Runs in the browser over your own records. Vault items
// are searched only while the vault is unlocked, and only by their title and non-secret labels:
// passwords, secret fields and notes are never searched or shown here.
import * as store from '../core/store.js';
import * as vault from '../core/crypto.js';
import { html, raw, mount, matches, highlight, debounce, hostOf } from '../core/utils.js';
import { icon } from '../core/icons.js';
import { emptyState } from '../core/ui.js';
import { fmtDate, fmtDateTime, isKey, dayKey } from '../core/time.js';
import { activityBadge, meetingBadge } from './common.js';
import { KIND_LABELS, KIND_ICONS } from './vault-common.js';
import { fmtBirthday } from '../core/birthdays.js';

const GROUPS = [
  ['schedules', 'Schedule', 'calendar'], ['activities', 'Activities', 'checkSquare'], ['meetings', 'Meetings & engagements', 'handshake'],
  ['contacts', 'Contacts', 'contact'], ['memories', 'Memories', 'heart'], ['reminders', 'Reminders', 'alarm'], ['birthdays', 'Birthdays', 'cake'],
  ['folders', 'Folders', 'folder'], ['files', 'Files', 'file'], ['vault', 'Personal Vault', 'shield']
];

export async function render(ctx) {
  const { root, params } = ctx;
  const ui = { q: params.q || '', scope: '' };

  mount(root, html`
    <div class="page-header"><div><h1>Search</h1><div class="sub">Find anything in your schedule, activities, meetings, contacts, memories, files and — when unlocked — your vault.</div></div></div>
    <div class="input-icon" style="max-width:720px">${icon('search')}<input class="input" style="height:48px;font-size:16px" placeholder="Type to search…" data-q value="${ui.q}" aria-label="Search everything" autofocus></div>
    <div class="row wrap gap-sm mt-2" data-scopes></div>
    <div data-body class="mt-3"></div>`);
  const input = root.querySelector('[data-q]');
  setTimeout(() => { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }, 30);
  input.addEventListener('input', debounce(() => { ui.q = input.value; ctx.setQuery({ q: ui.q }); draw(); }, 120));
  root.querySelector('[data-scopes]').addEventListener('click', (e) => { const b = e.target.closest('[data-scope]'); if (b) { ui.scope = b.dataset.scope; draw(); } });

  function results(q) {
    const out = {};
    const add = (k, item) => { (out[k] = out[k] || []).push(item); };
    for (const s of store.all('schedules')) if (matches(q, s.title, s.location, s.description, s.category, s.tags)) add('schedules', { title: s.title, sub: `${s.allDay ? fmtDate(s.start) : fmtDateTime(s.start)}${s.location ? ' · ' + s.location : ''}`, href: `#/schedule?date=${dayKey(s.start)}&open=${s.id}`, extra: s.category });
    for (const a of store.all('activities')) if (matches(q, a.title, a.description, a.notes, a.category, a.tags)) add('activities', { title: a.title, sub: a.deadline ? `Due ${fmtDateTime(a.deadline)}` : a.category || '', href: `#/activities?open=${a.id}`, badge: activityBadge(a) });
    for (const m of store.all('meetings')) if (matches(q, m.title, m.purpose, m.location, m.notes, m.participants, m.decisions, m.outcome, m.kind, m.tags)) add('meetings', { title: m.title, sub: `${m.kind || 'Meeting'}${m.start ? ' · ' + fmtDateTime(m.start) : ''}`, href: `#/meetings?open=${m.id}`, badge: meetingBadge(m) });
    for (const c of store.all('contacts')) if (matches(q, c.name, c.email, c.phone, c.organization, c.role, c.group, c.tags, c.notes)) add('contacts', { title: c.name, sub: [c.role, c.organization, c.email].filter(Boolean).join(' · '), href: `#/contacts?open=${c.id}` });
    for (const m of store.all('memories')) if (matches(q, m.title, m.description, m.location, m.people, m.tags, m.category)) add('memories', { title: m.title, sub: `${isKey(m.date) ? fmtDate(m.date) : ''}${m.location ? ' · ' + m.location : ''}`, href: `#/memories?open=${m.id}` });
    for (const r of store.all('reminders')) if (matches(q, r.title, r.notes)) add('reminders', { title: r.title, sub: r.dueAt ? fmtDateTime(r.dueAt) : '', href: `#/reminders?tab=${r.status === 'done' ? 'done' : 'mine'}&open=${r.id}` });
    for (const b of store.all('birthdays')) if (b.name && matches(q, b.name, b.relationship, b.notes)) add('birthdays', { title: b.name, sub: `Birthday · ${fmtBirthday(b)}`, href: `#/birthdays?open=${b.id}` });
    for (const f of store.all('folders')) if (matches(q, f.name)) add('folders', { title: f.name, sub: 'Folder', href: `#/documents?folder=${f.id}` });
    for (const f of store.all('files')) if (!f.vault && matches(q, f.name, f.tags, f.description, f.ext)) add('files', { title: f.name, sub: `${f.kind} · ${fmtDate(f.createdAt)}`, href: `#/documents?folder=${f.folderId || ''}`, file: f.id });
    if (vault.isUnlocked()) {
      for (const e of vault.entries()) {
        if (!e.data) continue;
        const d = e.data;
        if (!matches(q, d.title, d.category, d.docType, d.finType, d.institution, d.tags, d.username, hostOf(d.url))) continue;
        const href = e.kind === 'credential' ? `#/passwords?open=${e.id}` : e.kind === 'record' ? `#/records?open=${e.id}` : `#/vault?tab=${e.kind}&open=${e.id}`;
        add('vault', { title: d.title, sub: `${KIND_LABELS[e.kind]}${e.kind === 'credential' && d.username ? ' · ' + d.username : ''}`, href, icon: KIND_ICONS[e.kind] });
      }
    }
    return out;
  }

  function draw() {
    const q = ui.q.trim();
    const body = root.querySelector('[data-body]');
    const scopes = root.querySelector('[data-scopes]');
    if (!q) {
      scopes.replaceChildren();
      mount(body, emptyState({ icon: 'search', title: 'Search your workspace', text: `Try a name, a place, a tag or a word from your notes. Press Ctrl + K from anywhere to come here.${vault.isUnlocked() ? '' : ' Unlock your vault to include vault items.'}` }));
      return;
    }
    const res = results(q);
    const total = Object.values(res).reduce((s, l) => s + l.length, 0);
    mount(scopes, html`<button class="btn btn-sm ${ui.scope ? '' : 'btn-soft'}" data-scope="">All <span class="faint">${total}</span></button>
      ${GROUPS.filter(([k]) => res[k]).map(([k, label]) => html`<button class="btn btn-sm ${ui.scope === k ? 'btn-soft' : ''}" data-scope="${k}">${label} <span class="faint">${res[k].length}</span></button>`)}`);
    if (!total) {
      mount(body, emptyState({ icon: 'search', title: `No results for "${q}"`, text: vault.isUnlocked() ? 'Check the spelling or try fewer words.' : 'Check the spelling or try fewer words. Vault items are only searched while your vault is unlocked.', action: vault.isUnlocked() ? '' : html`<a class="btn" href="#/vault">${icon('unlock')} Unlock vault</a>` }));
      return;
    }
    mount(body, html`${GROUPS.filter(([k]) => res[k] && (!ui.scope || ui.scope === k)).map(([k, label, ic]) => html`<div class="section-title"><h3>${icon(ic)} ${label}</h3><span class="faint small">${res[k].length}</span></div>
      <div class="card"><div class="list">${res[k].slice(0, ui.scope ? 200 : 8).map((r) => html`<a class="list-item clickable" href="${r.href}" style="color:inherit;text-decoration:none" ${r.file ? raw(`data-file="${r.file}"`) : ''}>
        <span class="file-ico tone-primary">${icon(r.icon || ic)}</span>
        <div class="main-text"><div class="title truncate">${raw(highlight(r.title, q))}</div><div class="meta">${raw(highlight(r.sub || '', q))}</div></div>${r.badge || ''}</a>`)}
        ${!ui.scope && res[k].length > 8 ? html`<button type="button" class="list-item clickable" data-scope="${k}" style="border:0;background:none;width:100%;font:inherit;color:var(--primary);justify-content:center">Show all ${res[k].length}</button>` : ''}</div></div>`)}
      ${vault.isUnlocked() ? '' : html`<p class="faint small mt-2">${icon('lock', 'sm')} Vault items are not included while your vault is locked.</p>`}`);
  }

  root.querySelector('[data-body]').addEventListener('click', (e) => {
    const more = e.target.closest('[data-scope]');
    if (more) { ui.scope = more.dataset.scope; draw(); return; }
    const a = e.target.closest('[data-file]');
    if (a) { e.preventDefault(); import('./viewer.js').then((v) => v.openViewer(a.dataset.file)); }
  });

  draw();
  ctx.watch(null, () => { if (ui.q) draw(); });
  ctx.onCleanup(vault.onVaultChange(() => draw()));
}
