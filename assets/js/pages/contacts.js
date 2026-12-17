// Contact directory, linked to meetings and engagements. Includes CSV import and export.
import * as store from '../core/store.js';
import { html, raw, mount, sortBy, matches, parseTags, safeHref, toCSV, parseCSV, downloadBlob } from '../core/utils.js';
import { icon } from '../core/icons.js';
import { formModal, field, openModal, confirmDialog, toast, toastError, emptyState, avatar, menu } from '../core/ui.js';
import { fmtDate } from '../core/time.js';
import { categories, meetingBadge } from './common.js';

export async function render(ctx) {
  const { root, params } = ctx;
  const ui = { q: '', group: '', fav: false };

  mount(root, html`
    <div class="page-header">
      <div><h1>Contacts</h1><div class="sub">People you meet and work with, connected to your engagements.</div></div>
      <div class="page-actions">
        <label class="btn">${icon('upload')} Import CSV<input type="file" accept=".csv,text/csv" hidden data-import></label>
        <button class="btn" data-action="export">${icon('download')} Export CSV</button>
        <button class="btn btn-primary" data-action="new">${icon('plus')} New contact</button>
      </div>
    </div>
    <div class="toolbar">
      <div class="input-icon">${icon('search')}<input class="input" placeholder="Search name, email, phone, organisation…" data-q aria-label="Search contacts"></div>
      <select class="select sm" style="width:auto" data-group aria-label="Group"><option value="">All groups</option>${categories('contact').map((c) => html`<option>${c}</option>`)}</select>
      <label class="check small"><input type="checkbox" data-fav> Favourites only</label>
    </div>
    <div data-list></div>`);

  root.querySelector('[data-q]').addEventListener('input', (e) => { ui.q = e.target.value; draw(); });
  root.querySelector('[data-group]').addEventListener('change', (e) => { ui.group = e.target.value; draw(); });
  root.querySelector('[data-fav]').addEventListener('change', (e) => { ui.fav = e.target.checked; draw(); });
  root.querySelector('[data-import]').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (file) importCSV(file).catch(toastError);
  });

  function draw() {
    const list = sortBy(store.all('contacts').filter((c) => (!ui.group || c.group === ui.group) && (!ui.fav || c.favorite) && matches(ui.q, c.name, c.email, c.phone, c.organization, c.role, c.tags, c.notes)), 'name');
    const el = root.querySelector('[data-list]');
    if (!list.length) {
      mount(el, emptyState({ icon: 'contact', title: store.all('contacts').length ? 'No contacts match' : 'No contacts yet', text: 'Add the people you interact with and link them to meetings and engagements.', action: html`<button class="btn btn-primary" data-action="new">${icon('plus')} New contact</button>` }));
      return;
    }
    mount(el, html`<div class="table-wrap"><table class="table">
      <thead><tr><th>Name</th><th class="hide-sm">Organisation</th><th>Contact</th><th class="hide-sm">Engagements</th><th></th></tr></thead>
      <tbody>${list.map((c) => {
        const n = store.all('meetings').filter((m) => (m.contactIds || []).includes(c.id)).length;
        return html`<tr class="clickable" data-action="open" data-id="${c.id}">
          <td><div class="row">${avatar(c.name, '', 'sm')}<div><div class="strong">${c.name} ${c.favorite ? html`<span class="warning-text">${icon('star', 'sm')}</span>` : ''}</div><div class="faint xsmall">${c.group || ''}${c.role ? ` · ${c.role}` : ''}</div></div></div></td>
          <td class="hide-sm">${c.organization || html`<span class="faint">—</span>`}</td>
          <td><div class="small">${c.email || ''}</div><div class="small faint">${c.phone || ''}</div></td>
          <td class="hide-sm">${n ? html`<span class="badge accent">${n}</span>` : html`<span class="faint">0</span>`}</td>
          <td class="actions">${menu([
            { action: 'edit', id: c.id, label: 'Edit', icon: 'edit' },
            { action: 'meet', id: c.id, label: 'New engagement', icon: 'handshake' },
            { action: 'fav', id: c.id, label: c.favorite ? 'Remove favourite' : 'Mark favourite', icon: 'star' },
            '-', { action: 'delete', id: c.id, label: 'Delete', icon: 'trash', danger: true }
          ])}</td></tr>`;
      })}</tbody></table></div>`);
  }

  ctx.actions({
    new: () => editContact(null),
    open: (el, e) => { if (e.target.closest('.menu-wrap')) return; showContact(el.dataset.id, ctx); },
    edit: (el) => editContact(el.dataset.id),
    meet: (el) => ctx.navigate(`#/meetings?new=1&contact=${el.dataset.id}`),
    fav: async (el) => { const c = store.get('contacts', el.dataset.id); await store.update('contacts', c.id, { favorite: !c.favorite }); },
    delete: (el) => deleteContact(el.dataset.id),
    export: () => {
      const list = sortBy(store.all('contacts'), 'name');
      if (!list.length) { toast('There are no contacts to export.', 'info'); return; }
      const csv = toCSV(list, [
        { label: 'Name', value: 'name' }, { label: 'Email', value: 'email' }, { label: 'Phone', value: 'phone' }, { label: 'Organisation', value: 'organization' },
        { label: 'Role', value: 'role' }, { label: 'Group', value: 'group' }, { label: 'Address', value: 'address' }, { label: 'Tags', value: (c) => (c.tags || []).join('; ') }, { label: 'Notes', value: 'notes' }
      ]);
      downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), 'mypa-contacts.csv');
    }
  });

  draw();
  ctx.watch(['contacts', 'meetings'], draw);
  if (params.new) editContact(null);
  if (params.open && store.get('contacts', params.open)) showContact(params.open, ctx);
}

async function importCSV(file) {
  if (file.size > 2 * 1024 * 1024) throw Object.assign(new Error('big'), { userMessage: 'The CSV file is too large (2 MB maximum).' });
  const rows = parseCSV(await file.text()).filter((r) => r.some((c) => c.trim()));
  if (rows.length < 2) throw Object.assign(new Error('empty'), { userMessage: 'The CSV file has no contact rows.' });
  const head = rows[0].map((h) => h.trim().toLowerCase().replace(/^﻿/, ''));
  const col = (...names) => head.findIndex((h) => names.includes(h));
  const idx = { name: col('name', 'full name'), email: col('email', 'e-mail'), phone: col('phone', 'mobile', 'telephone'), organization: col('organisation', 'organization', 'company'), role: col('role', 'title', 'job title'), group: col('group'), address: col('address'), notes: col('notes') };
  if (idx.name < 0) throw Object.assign(new Error('no name'), { userMessage: 'The CSV needs a "Name" column.' });
  const existing = new Set(store.all('contacts').map((c) => (c.name + '|' + (c.email || '')).toLowerCase()));
  let added = 0;
  for (const r of rows.slice(1, 1001)) {
    const get = (k) => (idx[k] >= 0 ? String(r[idx[k]] || '').trim().replace(/^'/, '') : '');
    const name = get('name').slice(0, 120);
    if (!name || existing.has((name + '|' + get('email')).toLowerCase())) continue;
    await store.create('contacts', { name, email: get('email').slice(0, 200), phone: get('phone').slice(0, 60), organization: get('organization').slice(0, 120), role: get('role').slice(0, 120), group: categories('contact').includes(get('group')) ? get('group') : 'Other', address: get('address').slice(0, 300), notes: get('notes').slice(0, 5000), tags: [], favorite: false });
    added++;
  }
  toast(`${added} contact(s) imported.`, 'success');
}

export function editContact(id) {
  const c = id ? store.get('contacts', id) : null;
  return formModal({
    title: c ? 'Edit contact' : 'New contact', size: 'lg', icon: 'contact', submitLabel: c ? 'Save changes' : 'Add contact',
    body: html`
      <div class="form-row">${field({ label: 'Full name', name: 'name', required: true, value: c ? c.name : '', attrs: 'maxlength="120" autofocus' })}${field({ label: 'Group', name: 'group', type: 'select', options: categories('contact'), value: c ? c.group : 'Other' })}</div>
      <div class="form-row">${field({ label: 'Email', name: 'email', type: 'email', value: c ? c.email : '' })}${field({ label: 'Phone', name: 'phone', type: 'tel', value: c ? c.phone : '', attrs: 'maxlength="60"' })}</div>
      <div class="form-row">${field({ label: 'Organisation', name: 'organization', value: c ? c.organization : '', attrs: 'maxlength="120"' })}${field({ label: 'Role / title', name: 'role', value: c ? c.role : '', attrs: 'maxlength="120"' })}</div>
      ${field({ label: 'Address', name: 'address', value: c ? c.address : '', attrs: 'maxlength="300"' })}
      ${field({ label: 'Website', name: 'website', type: 'url', value: c ? c.website : '', placeholder: 'https://' })}
      ${field({ label: 'Tags', name: 'tags', value: c ? (c.tags || []).join(', ') : '', hint: 'Separate tags with commas.' })}
      ${field({ label: 'Notes', name: 'notes', type: 'textarea', rows: 3, value: c ? c.notes : '', attrs: 'maxlength="5000"' })}
      ${field({ label: 'Favourite', name: 'favorite', type: 'switch', value: c ? c.favorite : false })}`,
    onSubmit: async (d) => {
      const data = { name: d.name.slice(0, 120), group: d.group, email: d.email.slice(0, 200), phone: d.phone.slice(0, 60), organization: d.organization.slice(0, 120), role: d.role.slice(0, 120), address: d.address.slice(0, 300), website: safeHref(d.website), tags: parseTags(d.tags), notes: d.notes.slice(0, 5000), favorite: Boolean(d.favorite) };
      if (c) { await store.update('contacts', id, data); toast('Contact updated.', 'success'); }
      else { await store.create('contacts', data); toast('Contact added.', 'success'); }
    }
  });
}

async function deleteContact(id) {
  if (!(await confirmDialog({ title: 'Delete this contact?', message: 'It will move to the recycle bin. Engagements that mention it are kept.', confirmLabel: 'Delete', danger: true }))) return;
  await store.softDelete('contacts', id);
  toast('Moved to the recycle bin.', 'success');
}

function showContact(id, ctx) {
  const c = store.get('contacts', id);
  if (!c) return;
  const meetings = sortBy(store.all('meetings').filter((m) => (m.contactIds || []).includes(id)), (m) => m.start || 0, -1);
  const web = safeHref(c.website);
  const m = openModal({
    title: c.name, size: 'lg', icon: 'contact',
    body: html`<div class="row mb-2">${avatar(c.name, '', 'lg')}<div><h2>${c.name}</h2><div class="muted">${[c.role, c.organization].filter(Boolean).join(' · ')}</div><div class="tags mt-1">${c.group ? html`<span class="badge primary">${c.group}</span>` : ''}${(c.tags || []).map((t) => html`<span class="tag">${t}</span>`)}</div></div></div>
      <div class="kv">
        ${c.email ? html`<div class="k">Email</div><div class="v"><a href="${safeHref('mailto:' + c.email)}">${c.email}</a></div>` : ''}
        ${c.phone ? html`<div class="k">Phone</div><div class="v"><a href="${safeHref('tel:' + c.phone.replace(/[^\d+]/g, ''))}">${c.phone}</a></div>` : ''}
        ${c.address ? html`<div class="k">Address</div><div class="v">${c.address}</div>` : ''}
        ${web ? html`<div class="k">Website</div><div class="v"><a href="${web}" target="_blank" rel="noopener noreferrer">${web}</a></div>` : ''}
        ${c.notes ? html`<div class="k">Notes</div><div class="v">${c.notes}</div>` : ''}
        <div class="k">Added</div><div class="v">${fmtDate(c.createdAt)}</div>
      </div>
      <h4 class="mt-3 mb-1">Engagements (${meetings.length})</h4>
      ${meetings.length ? html`<div class="list">${meetings.map((x) => html`<a class="list-item clickable" href="#/meetings?open=${x.id}" style="padding:9px 0;color:inherit;text-decoration:none"><div class="main-text"><div class="title">${x.title}</div><div class="meta">${x.kind || 'Meeting'} · ${x.start ? fmtDate(x.start) : 'No date'}</div></div>${meetingBadge(x)}</a>`)}</div>` : html`<p class="faint small">No engagements linked yet.</p>`}`,
    footer: html`<div class="left"><button class="btn btn-sm" data-do="delete">${icon('trash', 'sm')} Delete</button></div><button class="btn btn-sm" data-do="meet">${icon('handshake', 'sm')} New engagement</button><button class="btn btn-sm btn-primary" data-do="edit">${icon('edit', 'sm')} Edit</button>`
  });
  m.dlg.addEventListener('click', async (e) => {
    if (e.target.closest('a[href^="#/meetings"]')) { m.close(); return; }
    const b = e.target.closest('[data-do]');
    if (!b) return;
    if (b.dataset.do === 'edit') { m.close(); editContact(id); }
    if (b.dataset.do === 'meet') { m.close(); ctx.navigate(`#/meetings?new=1&contact=${id}`); }
    if (b.dataset.do === 'delete') { m.close(); deleteContact(id).catch(toastError); }
  });
}

export { raw };
