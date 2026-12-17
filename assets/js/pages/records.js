// Personal Records: encrypted records built from templates (medical, vehicle, Wi-Fi, licences…)
// or from scratch with custom fields, plus encrypted attachments.
import * as vault from '../core/crypto.js';
import { html, raw, mount, sortBy, matches } from '../core/utils.js';
import { icon } from '../core/icons.js';
import { openModal, emptyState, menu } from '../core/ui.js';
import { fmtRelative } from '../core/time.js';
import { gate, unlockedHeader, wireLock, editEntry, showEntry, confirmTrash, vaultFiles, RECORD_TEMPLATES } from './vault-common.js';

const TEMPLATE_ICONS = { 'Secure note': 'notebook', 'Medical information': 'heart', 'Emergency information': 'alert', 'Vehicle': 'mapPin', 'Wi-Fi network': 'globe', 'Software licence': 'key', 'Membership': 'idCard', 'Education': 'fileText', 'Property': 'building', 'Custom': 'layers' };

export async function render(ctx) {
  const ui = { q: '', cat: '' };

  ctx.actions({
    new: () => chooseTemplate(),
    open: (el, e) => { if (e.target.closest('.menu-wrap')) return; showEntry(el.dataset.id); },
    edit: (el) => editEntry('record', el.dataset.id),
    delete: (el) => confirmTrash(el.dataset.id, 'this record')
  });

  function draw() {
    const body = ctx.root.querySelector('[data-body]');
    if (!body) return;
    const all = vault.entries('record');
    const list = sortBy(all.filter((e) => e.data && (!ui.cat || e.data.category === ui.cat) && matches(ui.q, e.data.title, e.data.category, e.data.tags, (e.data.fields || []).filter((f) => f.type !== 'secret').map((f) => f.label + ' ' + f.value))), (e) => (e.data.favorite ? '0' : '1') + e.data.title.toLowerCase());
    const cats = Object.keys(RECORD_TEMPLATES).filter((c) => all.some((e) => e.data && e.data.category === c));
    mount(body, html`
      <div class="toolbar">
        <div class="input-icon">${icon('search')}<input class="input" placeholder="Search records…" data-q value="${ui.q}" aria-label="Search records"></div>
        <select class="select sm" style="width:auto" data-cat aria-label="Category"><option value="">All categories</option>${cats.map((c) => html`<option ${c === ui.cat ? raw('selected') : ''}>${c}</option>`)}</select>
      </div>
      ${list.length ? html`<div class="grid auto">${list.map((e) => html`<div class="card hover" data-action="open" data-id="${e.id}"><div class="card-body">
          <div class="row between start"><div class="row" style="min-width:0"><div class="stat-icon tone-accent" style="width:40px;height:40px">${icon(TEMPLATE_ICONS[e.data.category] || 'notebook')}</div>
            <div style="min-width:0"><div class="strong truncate">${e.data.title} ${e.data.favorite ? html`<span class="warning-text">${icon('star', 'sm')}</span>` : ''}</div><div class="faint small">${e.data.category || 'Custom'}</div></div></div>
            ${menu([{ action: 'edit', id: e.id, label: 'Edit', icon: 'edit' }, '-', { action: 'delete', id: e.id, label: 'Delete', icon: 'trash', danger: true }])}</div>
          <div class="row wrap gap-sm mt-2"><span class="badge">${(e.data.fields || []).length} field${(e.data.fields || []).length === 1 ? '' : 's'}</span>
            ${vaultFiles({ ownerEntry: e.id }).length ? html`<span class="badge violet">${icon('paperclip', 'sm')} ${vaultFiles({ ownerEntry: e.id }).length}</span>` : ''}
            ${(e.data.tags || []).slice(0, 3).map((t) => html`<span class="tag">${t}</span>`)}</div>
          <div class="faint xsmall mt-1">Updated ${fmtRelative(e.updatedAt)}</div></div></div>`)}</div>`
        : emptyState({ icon: 'notebook', title: all.length ? 'No records match' : 'No personal records yet', text: 'Keep medical details, vehicle papers, Wi-Fi passwords, licence keys and anything else private — with your own fields — encrypted in your vault.', action: html`<button class="btn btn-primary" data-action="new">${icon('plus')} New record</button>` })}`);
    const q = body.querySelector('[data-q]');
    q.addEventListener('input', () => { ui.q = q.value; const pos = q.selectionStart; draw(); const nq = ctx.root.querySelector('[data-q]'); nq.focus(); nq.setSelectionRange(pos, pos); });
    body.querySelector('[data-cat]').addEventListener('change', (e) => { ui.cat = e.target.value; draw(); });
  }

  await gate(ctx, {
    title: 'Personal Records',
    sub: 'Private records with your own fields, encrypted with your vault key.',
    mountUnlocked(root) {
      mount(root, html`${unlockedHeader('Personal Records', 'Private records with your own fields, encrypted on this device.', html`<button class="btn btn-primary" data-action="new">${icon('plus')} New record</button>`)}<div data-body></div>`);
      wireLock(root);
      draw();
      if (ctx.params.open && vault.entry(ctx.params.open)) showEntry(ctx.params.open);
      if (ctx.params.new) chooseTemplate();
      ctx.setQuery({});
      return { refresh: draw };
    }
  });
  ctx.watch(['files'], () => { if (vault.isUnlocked()) draw(); });
}

function chooseTemplate() {
  const m = openModal({
    title: 'New personal record', icon: 'notebook',
    body: html`<p class="muted mb-2">Start from a template (you can add, rename or remove fields afterwards) or from a blank record.</p>
      <div class="grid auto-sm">${Object.keys(RECORD_TEMPLATES).map((t) => html`<button type="button" class="card hover pad" data-t="${t}" style="text-align:left;font:inherit;color:inherit">
        <div class="stat-icon tone-accent" style="width:36px;height:36px">${icon(TEMPLATE_ICONS[t] || 'notebook')}</div>
        <div class="strong mt-1">${t}</div><div class="faint xsmall">${RECORD_TEMPLATES[t].length ? `${RECORD_TEMPLATES[t].length} fields` : t === 'Custom' ? 'Your own fields' : 'Notes only'}</div></button>`)}</div>`
  });
  m.dlg.addEventListener('click', (e) => {
    const b = e.target.closest('[data-t]');
    if (!b) return;
    m.close();
    editEntry('record', null, { template: b.dataset.t });
  });
}
