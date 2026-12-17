// Password Manager: encrypted website and app credentials, a generator, password history,
// change reminders and a health report (weak, reused and old passwords).
import * as vault from '../core/crypto.js';
import { audit } from '../core/audit.js';
import { html, raw, mount, sortBy, matches, safeHref, hostOf, colorFor, parseTags } from '../core/utils.js';
import { icon } from '../core/icons.js';
import { openModal, formModal, field, toast, toastError, emptyState, menu, strengthMeter, passwordStrength, badge, donut } from '../core/ui.js';
import { fmtDate, fmtDateTime, fmtRelative } from '../core/time.js';
import { APP } from '../config.js';
import { gate, unlockedHeader, wireLock, saveEntry, confirmTrash, secretKit, attachmentsBlock, credentialHealth, customFieldRow, readCustomFields, wireCustomFields, FIELD_TYPES } from './vault-common.js';

export const CRED_CATEGORIES = ['Personal', 'Work', 'Email', 'Social', 'Finance', 'Shopping', 'Entertainment', 'Utilities', 'Education', 'Other'];
const ROTATE = [{ value: '0', label: 'No reminder' }, { value: '30', label: 'Every 30 days' }, { value: '60', label: 'Every 60 days' }, { value: '90', label: 'Every 90 days' }, { value: '180', label: 'Every 6 months' }, { value: '365', label: 'Every year' }];

export async function render(ctx) {
  const ui = { tab: ['all', 'health', 'generator'].includes(ctx.params.tab) ? ctx.params.tab : 'all', q: '', cat: '', fav: false, sort: 'name' };

  ctx.actions({
    new: () => editCredential(null),
    open: (el, e) => { if (e.target.closest('.menu-wrap, [data-quick]')) return; showCredential(el.dataset.id); },
    edit: (el) => editCredential(el.dataset.id),
    delete: (el) => confirmTrash(el.dataset.id, 'this password'),
    'copy-user': async (el) => { const e = vault.entry(el.dataset.id); if (!e || !e.data.username) { toast('No username saved.', 'info'); return; } await navigator.clipboard.writeText(e.data.username); toast('Username copied.', 'success'); },
    'copy-pass': (el) => copyPassword(el.dataset.id),
    visit: (el) => { const e = vault.entry(el.dataset.id); const u = e && safeHref(e.data.url); if (u) window.open(u, '_blank', 'noopener,noreferrer'); else toast('No valid web address saved.', 'info'); }
  });

  function drawAll(body) {
    const all = vault.entries('credential');
    let list = all.filter((e) => e.data && (!ui.cat || e.data.category === ui.cat) && (!ui.fav || e.data.favorite) && matches(ui.q, e.data.title, e.data.username, e.data.url, e.data.tags, e.data.category));
    list = ui.sort === 'recent' ? sortBy(list, (e) => e.updatedAt || 0, -1) : sortBy(list, (e) => (e.data.favorite ? '0' : '1') + e.data.title.toLowerCase());
    const unreadable = all.filter((e) => e.error).length;
    mount(body, html`
      <div class="toolbar">
        <div class="input-icon">${icon('search')}<input class="input" placeholder="Search title, username, website…" data-q value="${ui.q}" aria-label="Search passwords"></div>
        <select class="select sm" style="width:auto" data-cat aria-label="Category"><option value="">All categories</option>${CRED_CATEGORIES.map((c) => html`<option ${c === ui.cat ? raw('selected') : ''}>${c}</option>`)}</select>
        <select class="select sm" style="width:auto" data-sort aria-label="Sort"><option value="name" ${ui.sort === 'name' ? raw('selected') : ''}>Sort by name</option><option value="recent" ${ui.sort === 'recent' ? raw('selected') : ''}>Recently updated</option></select>
        <label class="check small"><input type="checkbox" data-fav ${ui.fav ? raw('checked') : ''}> Favourites</label>
      </div>
      ${unreadable ? html`<div class="banner danger">${icon('alert')}<div class="grow small">${unreadable} item(s) could not be decrypted with the current key.</div></div>` : ''}
      ${list.length ? html`<div class="table-wrap"><table class="table"><thead><tr><th>Name</th><th class="hide-sm">Website</th><th class="hide-sm">Strength</th><th class="hide-sm">Updated</th><th></th></tr></thead><tbody>
        ${list.map((e) => { const s = passwordStrength(e.data.password); const host = hostOf(e.data.url); return html`<tr class="clickable cred-row" data-action="open" data-id="${e.id}">
          <td><div class="row"><span class="site" style="background:${colorFor(host || e.data.title)}">${(e.data.title || '?').trim().charAt(0).toUpperCase()}</span>
            <div style="min-width:0"><div class="strong truncate">${e.data.title} ${e.data.favorite ? html`<span class="warning-text">${icon('star', 'sm')}</span>` : ''}</div><div class="faint small truncate">${e.data.username || 'No username'}</div></div></div></td>
          <td class="hide-sm">${host || html`<span class="faint">—</span>`}</td>
          <td class="hide-sm">${e.data.password ? html`<span style="color:${s.color};font-weight:600" class="small">${s.label}</span>` : html`<span class="faint">—</span>`}</td>
          <td class="hide-sm small">${fmtRelative(e.updatedAt)}</td>
          <td class="actions"><span class="row gap-xs" style="justify-content:flex-end" data-quick>
            <button class="icon-btn sm" data-action="copy-user" data-id="${e.id}" aria-label="Copy username" title="Copy username">${icon('user', 'sm')}</button>
            <button class="icon-btn sm" data-action="copy-pass" data-id="${e.id}" aria-label="Copy password" title="Copy password">${icon('copy', 'sm')}</button>
            ${menu([{ action: 'edit', id: e.id, label: 'Edit', icon: 'edit' }, e.data.url ? { action: 'visit', id: e.id, label: 'Open website', icon: 'external' } : null, '-', { action: 'delete', id: e.id, label: 'Delete', icon: 'trash', danger: true }])}</span></td></tr>`; })}
      </tbody></table></div>`
        : emptyState({ icon: 'key', title: all.length ? 'No passwords match' : 'No passwords saved yet', text: 'Save website and app logins here. Each one is encrypted on this device before it is stored.', action: html`<button class="btn btn-primary" data-action="new">${icon('plus')} Add password</button>` })}`);
    const q = body.querySelector('[data-q]');
    q.addEventListener('input', () => { ui.q = q.value; const pos = q.selectionStart; drawAll(body); const nq = body.querySelector('[data-q]'); nq.focus(); nq.setSelectionRange(pos, pos); });
    body.querySelector('[data-cat]').addEventListener('change', (e) => { ui.cat = e.target.value; drawAll(body); });
    body.querySelector('[data-sort]').addEventListener('change', (e) => { ui.sort = e.target.value; drawAll(body); });
    body.querySelector('[data-fav]').addEventListener('change', (e) => { ui.fav = e.target.checked; drawAll(body); });
  }

  function drawHealth(body) {
    const h = credentialHealth();
    const section = (title, ic, tone, items, why) => html`<div class="card mt-2"><div class="card-header"><h3><span class="${tone}">${icon(ic)}</span> ${title} <span class="badge">${items.length}</span></h3></div>
      <div class="card-body flush">${items.length ? html`<div class="list">${items.map((e) => html`<div class="list-item clickable" data-action="open" data-id="${e.id}"><div class="main-text"><div class="title">${e.data.title}</div><div class="meta">${e.data.username || ''} ${why(e)}</div></div><button class="btn btn-xs" data-action="edit" data-id="${e.id}">${icon('edit', 'sm')} Change</button></div>`)}</div>`
        : html`<p class="faint small" style="padding:4px 18px 10px">None — well done.</p>`}</div></div>`;
    mount(body, h.total ? html`
      <div class="card pad"><div class="row gap-lg wrap">
        ${donut([{ label: 'Healthy', value: h.total - h.issues, color: 'var(--success)' }, { label: 'Needs attention', value: h.issues, color: 'var(--warning)' }], { center: h.score + '%', sub: 'health score' })}
        <div class="grow"><h2>${h.issues ? `${h.issues} of ${h.total} passwords need attention` : 'All your passwords look healthy'}</h2>
          <p class="muted mt-1">The check runs entirely in your browser on decrypted data. Nothing is sent to any server. Use the generator to replace weak or reused passwords with unique random ones.</p></div></div></div>
      ${section('Weak passwords', 'alert', 'danger-text', h.weak, (e) => `· ${passwordStrength(e.data.password).label}`)}
      ${section('Reused passwords', 'copy', 'warning-text', h.reused, () => '· used for more than one account')}
      ${section('Due for a change', 'repeat', 'warning-text', h.due, (e) => `· every ${e.data.rotateDays} days`)}
      ${section('Not changed for over a year', 'clock', 'faint', h.old, (e) => `· last changed ${fmtDate(e.data.passwordChangedAt || e.createdAt)}`)}`
      : emptyState({ icon: 'shieldCheck', title: 'Nothing to check yet', text: 'Save passwords to see their health report.', action: html`<button class="btn btn-primary" data-action="new">${icon('plus')} Add password</button>` }));
  }

  function drawGenerator(body) {
    mount(body, html`<div class="card pad" style="max-width:640px">${generatorPanel()}</div>`);
    wireGenerator(body);
  }

  function draw() {
    const body = ctx.root.querySelector('[data-body]');
    if (!body) return;
    const n = ctx.root.querySelector('[data-n]');
    if (n) n.textContent = vault.entries('credential').length;
    if (ui.tab === 'health') drawHealth(body);
    else if (ui.tab === 'generator') { if (!body.querySelector('[data-gen]')) drawGenerator(body); }
    else drawAll(body);
  }

  await gate(ctx, {
    title: 'Password Manager',
    sub: 'Website and app logins, encrypted with your vault key.',
    mountUnlocked(root) {
      mount(root, html`${unlockedHeader('Password Manager', 'Website and app logins, encrypted on this device with your vault key.', html`<button class="btn btn-primary" data-action="new">${icon('plus')} Add password</button>`)}
        <div class="tabs" data-tabs>
          <button type="button" data-tab="all" class="${ui.tab === 'all' ? 'active' : ''}">${icon('key', 'sm')} All passwords <span class="n" data-n></span></button>
          <button type="button" data-tab="health" class="${ui.tab === 'health' ? 'active' : ''}">${icon('shieldCheck', 'sm')} Health report</button>
          <button type="button" data-tab="generator" class="${ui.tab === 'generator' ? 'active' : ''}">${icon('wand', 'sm')} Generator</button>
        </div><div data-body></div>`);
      wireLock(root);
      root.querySelector('[data-tabs]').addEventListener('click', (e) => {
        const b = e.target.closest('[data-tab]');
        if (!b) return;
        ui.tab = b.dataset.tab;
        ctx.setQuery({ tab: ui.tab === 'all' ? '' : ui.tab });
        root.querySelectorAll('[data-tab]').forEach((x) => x.classList.toggle('active', x === b));
        root.querySelector('[data-body]').replaceChildren();
        draw();
      });
      draw();
      if (ctx.params.open && vault.entry(ctx.params.open)) showCredential(ctx.params.open);
      if (ctx.params.new) editCredential(null);
      ctx.setQuery({ tab: ui.tab === 'all' ? '' : ui.tab });
      return { refresh: draw };
    }
  });
}

async function copyPassword(id) {
  const e = vault.entry(id);
  if (!e || !e.data.password) { toast('No password saved.', 'info'); return; }
  await vault.copySecret(e.data.password);
  audit('vault.secret_copied', 'credential', id);
  toast(`Password copied. The clipboard is cleared in ${APP.defaults.clipboardClearSeconds} seconds.`, 'success');
}

// ---------- generator ----------

function generatorPanel(opts = {}) {
  const o = { length: APP.defaults.passwordLength, upper: true, lower: true, digits: true, symbols: true, avoidAmbiguous: false, ...opts };
  return html`<div data-gen>
    <div class="input-group two"><input class="input secret" data-gen-out readonly aria-label="Generated password" style="font-size:15px">
      <div class="addon"><button type="button" class="icon-btn sm" data-gen-new aria-label="Generate another" title="Generate another">${icon('refresh', 'sm')}</button><button type="button" class="icon-btn sm" data-gen-copy aria-label="Copy" title="Copy">${icon('copy', 'sm')}</button></div></div>
    <div data-gen-meter class="mt-1"></div>
    <div class="field mt-2"><label>Length: <b data-gen-len>${o.length}</b></label><input type="range" min="8" max="64" value="${o.length}" data-gen-length style="width:100%;accent-color:var(--primary)" aria-label="Length"></div>
    <div class="row wrap mt-1" style="gap:8px 18px">
      <label class="check small"><input type="checkbox" data-gen-opt="upper" ${o.upper ? raw('checked') : ''}> A–Z</label>
      <label class="check small"><input type="checkbox" data-gen-opt="lower" ${o.lower ? raw('checked') : ''}> a–z</label>
      <label class="check small"><input type="checkbox" data-gen-opt="digits" ${o.digits ? raw('checked') : ''}> 0–9</label>
      <label class="check small"><input type="checkbox" data-gen-opt="symbols" ${o.symbols ? raw('checked') : ''}> !@#$</label>
      <label class="check small"><input type="checkbox" data-gen-opt="avoidAmbiguous" ${o.avoidAmbiguous ? raw('checked') : ''}> Avoid look-alikes (I l 1 O 0)</label>
    </div>
    <p class="faint xsmall mt-2">Generated with the browser's cryptographic random number generator. Nothing is stored until you save it.</p>
  </div>`;
}

function wireGenerator(root) {
  const box = root.querySelector('[data-gen]');
  const out = box.querySelector('[data-gen-out]');
  const gen = () => {
    const o = { length: +box.querySelector('[data-gen-length]').value };
    box.querySelectorAll('[data-gen-opt]').forEach((c) => { o[c.dataset.genOpt] = c.checked; });
    out.value = vault.generatePassword(o);
    box.querySelector('[data-gen-len]').textContent = o.length;
    mount(box.querySelector('[data-gen-meter]'), strengthMeter(out.value));
  };
  box.addEventListener('input', (e) => { if (e.target.matches('[data-gen-length], [data-gen-opt]')) gen(); });
  box.querySelector('[data-gen-new]').onclick = gen;
  box.querySelector('[data-gen-copy]').onclick = async () => { try { await vault.copySecret(out.value); toast('Copied. The clipboard is cleared in 30 seconds.', 'success'); } catch (e) { toastError(e); } };
  gen();
  return () => out.value;
}

function generatorModal() {
  return openModal({
    title: 'Generate a password', icon: 'wand', size: 'sm',
    body: generatorPanel(),
    footer: html`<button class="btn" data-close>Cancel</button><button class="btn btn-primary" data-use>Use this password</button>`,
    onMount: (api) => {
      const get = wireGenerator(api.body);
      api.dlg.querySelector('[data-use]').onclick = () => api.close(get());
    }
  }).done;
}

// ---------- editor ----------

export function editCredential(id) {
  const e = id ? vault.entry(id) : null;
  const d = e ? e.data : {};
  return formModal({
    title: e ? 'Edit password' : 'Add password', size: 'lg', icon: 'key', submitLabel: e ? 'Save changes' : 'Save to vault',
    body: html`
      <div class="form-row">${field({ label: 'Name', name: 'title', required: true, value: d.title || '', placeholder: 'e.g. Gmail, Bank app', attrs: 'maxlength="120" autofocus' })}
        ${field({ label: 'Website or app address', name: 'url', type: 'url', value: d.url || '', placeholder: 'https://' })}</div>
      ${field({ label: 'Username or email', name: 'username', value: d.username || '', attrs: 'maxlength="200" autocomplete="off"' })}
      <div class="field"><label for="cred-pw">Password</label>
        <div class="input-group two"><input class="input secret" id="cred-pw" type="password" name="password" value="${d.password || ''}" autocomplete="new-password" maxlength="500">
          <div class="addon"><button type="button" class="icon-btn sm" data-show aria-label="Show password">${icon('eye', 'sm')}</button><button type="button" class="icon-btn sm" data-gen aria-label="Generate password" title="Generate">${icon('wand', 'sm')}</button></div></div>
        <div data-meter>${strengthMeter(d.password || '')}</div></div>
      <div class="form-row">${field({ label: 'Category', name: 'category', type: 'select', options: CRED_CATEGORIES, value: d.category || 'Personal' })}
        ${field({ label: 'Remind me to change it', name: 'rotateDays', type: 'select', options: ROTATE, value: String(d.rotateDays || 0) })}</div>
      <div class="field"><label>Additional fields</label><div class="col" data-cf-list>${(d.fields || []).map((f) => customFieldRow(f))}</div>
        <div><button type="button" class="btn btn-sm" data-cf-add>${icon('plus', 'sm')} Add field (e.g. security question, PIN)</button></div></div>
      ${field({ label: 'Notes', name: 'notes', type: 'textarea', rows: 3, value: d.notes || '', attrs: 'maxlength="10000"' })}
      <div class="form-row">${field({ label: 'Tags', name: 'tags', value: (d.tags || []).join(', '), hint: 'Separate tags with commas.' })}<div class="field" style="align-content:end">${field({ label: 'Favourite', name: 'favorite', type: 'switch', value: d.favorite })}</div></div>`,
    onMount: (api) => {
      const f = api.form;
      wireCustomFields(api.dlg);
      const pw = f.password;
      pw.addEventListener('input', () => mount(api.dlg.querySelector('[data-meter]'), strengthMeter(pw.value)));
      api.dlg.querySelector('[data-show]').onclick = (ev) => { pw.type = pw.type === 'password' ? 'text' : 'password'; mount(ev.currentTarget, html`${icon(pw.type === 'password' ? 'eye' : 'eyeOff', 'sm')}`); };
      api.dlg.querySelector('[data-gen]').onclick = async () => {
        const v = await generatorModal();
        if (v) { pw.value = v; pw.type = 'text'; pw.dispatchEvent(new Event('input')); }
      };
    },
    onSubmit: async (f) => {
      const now = Date.now();
      const changed = e ? f.password !== (d.password || '') : true;
      let history = Array.isArray(d.history) ? d.history.slice() : [];
      if (e && changed && d.password) history = [{ password: d.password, changedAt: d.passwordChangedAt || e.createdAt || now }, ...history].slice(0, 10);
      const data = {
        title: f.title.slice(0, 120), url: safeHref(f.url), username: (f.username || '').slice(0, 200), password: f.password.slice(0, 500),
        category: CRED_CATEGORIES.includes(f.category) ? f.category : 'Other', rotateDays: Number(f.rotateDays) || 0,
        notes: (f.notes || '').slice(0, 10000), tags: parseTags(f.tags), favorite: Boolean(f.favorite), fields: readCustomFields(f),
        history, passwordChangedAt: changed ? now : (d.passwordChangedAt || e.createdAt || now)
      };
      if (f.url && !data.url) { toast('The web address is not valid. Use a full address such as https://example.com.', 'warning'); return false; }
      await saveEntry('credential', id, data);
      toast(e ? 'Password updated.' : 'Password saved to your vault.', 'success');
      return true;
    }
  }).done;
}

// ---------- details ----------

export function showCredential(id) {
  const e = vault.entry(id);
  if (!e) { toast('This item is not available.', 'warning'); return; }
  const d = e.data || {};
  const kit = secretKit('credential', id);
  const url = safeHref(d.url);
  const s = passwordStrength(d.password);
  const m = openModal({
    title: d.title, size: 'lg', icon: 'key',
    body: html`<div class="row wrap gap-sm mb-2"><span class="badge primary">${d.category || 'Personal'}</span>${d.password ? badge(s.label, s.score <= 1 ? 'danger' : s.score === 2 ? 'warning' : 'success') : ''}${d.rotateDays ? html`<span class="badge">${icon('repeat', 'sm')} every ${d.rotateDays} days</span>` : ''}${(d.tags || []).map((t) => html`<span class="tag">${t}</span>`)}</div>
      <div class="kv">
        <div class="k">Username</div><div class="v">${d.username ? html`<span class="row gap-xs">${d.username}<button type="button" class="icon-btn sm" data-copy-user aria-label="Copy username">${icon('copy', 'sm')}</button></span>` : html`<span class="faint">—</span>`}</div>
        <div class="k">Password</div><div class="v">${kit.cell(d.password)}</div>
        <div class="k">Website</div><div class="v">${url ? html`<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>` : html`<span class="faint">—</span>`}</div>
        ${(d.fields || []).map((f) => html`<div class="k">${f.label}</div><div class="v">${f.type === 'secret' ? kit.cell(f.value) : f.value}</div>`)}
        ${d.notes ? html`<div class="k">Notes</div><div class="v">${d.notes}</div>` : ''}
        <div class="k">Password changed</div><div class="v">${d.passwordChangedAt ? fmtDateTime(d.passwordChangedAt) : '—'}</div>
        <div class="k">Created</div><div class="v">${fmtDateTime(e.createdAt)}</div>
      </div>
      <h4 class="mt-3 mb-1">Password history</h4>
      ${(d.history || []).length ? html`<div class="list" style="border:1px solid var(--border);border-radius:12px">${d.history.map((h) => html`<div class="list-item"><div class="main-text">${kit.cell(h.password)}</div><span class="faint small">until ${fmtDate(h.changedAt ? h.changedAt : e.createdAt)}</span></div>`)}</div>`
        : html`<p class="faint small">Previous passwords appear here after you change this one (the last 10 are kept, encrypted).</p>`}
      <h4 class="mt-3 mb-1">Encrypted attachments</h4><div data-att></div>`,
    footer: html`<div class="left"><button class="btn btn-sm" data-del>${icon('trash', 'sm')} Delete</button></div>
      ${url ? html`<a class="btn btn-sm" href="${url}" target="_blank" rel="noopener noreferrer">${icon('external', 'sm')} Open website</a>` : ''}
      <button class="btn btn-sm" data-copy-pass>${icon('copy', 'sm')} Copy password</button>
      <button class="btn btn-sm btn-primary" data-edit>${icon('edit', 'sm')} Edit</button>`
  });
  kit.wire(m.dlg);
  const stop = attachmentsBlock(m.dlg.querySelector('[data-att]'), id);
  m.done.then(stop);
  const cu = m.dlg.querySelector('[data-copy-user]');
  if (cu) cu.onclick = async () => { await navigator.clipboard.writeText(d.username); toast('Username copied.', 'success'); };
  m.dlg.querySelector('[data-copy-pass]').onclick = () => copyPassword(id).catch(toastError);
  m.dlg.querySelector('[data-edit]').onclick = () => { m.close(); editCredential(id); };
  m.dlg.querySelector('[data-del]').onclick = async () => { if (await confirmTrash(id, 'this password').catch((err) => { toastError(err); return false; })) m.close(); };
  vault.touchVault();
}

export { FIELD_TYPES };
