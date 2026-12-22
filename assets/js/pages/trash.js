// Recycle Bin: everything you delete lands here first. Restore it, or delete it permanently.
// Items older than the retention period (Settings) are removed automatically.
import * as store from '../core/store.js';
import * as vault from '../core/crypto.js';
import { binItems, restoreItem, purgeItem, emptyBin, retentionDays, BIN_LABELS } from '../core/bin.js';
import { html, raw, mount, formatBytes } from '../core/utils.js';
import { icon } from '../core/icons.js';
import { toast, emptyState, confirmDialog } from '../core/ui.js';
import { fmtRelative, fmtDateTime } from '../core/time.js';
import { vaultFileMeta } from './vault-common.js';

const ICONS = { schedules: 'calendar', activities: 'checkSquare', meetings: 'handshake', contacts: 'contact', memories: 'heart', reminders: 'alarm', folders: 'folder', files: 'file', vault: 'shield' };

export async function render(ctx) {
  const { root } = ctx;
  const ui = { col: '', sel: new Set() };
  await store.whenReady();

  async function title(it) {
    const d = it.doc;
    if (it.col === 'vault') { const e = vault.entry(it.id); return e && e.data ? e.data.title : 'Encrypted vault item'; }
    if (it.col === 'files' && d.vault) return vault.isUnlocked() ? (await vaultFileMeta(d)).name : 'Encrypted file';
    return d.title || d.name || 'Untitled';
  }

  async function draw() {
    const days = retentionDays();
    const all = binItems();
    const items = all.filter((i) => !ui.col || i.col === ui.col);
    const titles = await Promise.all(items.map(title));
    for (const id of [...ui.sel]) if (!all.some((i) => i.col + ':' + i.id === id)) ui.sel.delete(id);
    const bytes = all.filter((i) => i.col === 'files').reduce((s, i) => s + (i.doc.size || 0), 0);
    const cols = [...new Set(all.map((i) => i.col))];
    const left = (t) => { if (!days) return ''; const ms = t + days * 86400000 - Date.now(); return ms <= 0 ? 'removed soon' : `${Math.ceil(ms / 86400000)} day${Math.ceil(ms / 86400000) === 1 ? '' : 's'} left`; };
    mount(root, html`
      <div class="page-header"><div><h1>Recycle Bin</h1><div class="sub">${days ? `Deleted items are kept for ${days} days, then removed permanently.` : 'Deleted items are kept until you remove them.'} <a href="#/settings?tab=data">Change</a></div></div>
        <div class="page-actions">${all.length ? html`<button class="btn btn-danger" data-action="empty">${icon('trash')} Empty recycle bin</button>` : ''}</div></div>
      ${all.length ? html`<div class="toolbar">
        <select class="select sm" style="width:auto" data-col aria-label="Type"><option value="">All items (${all.length})</option>${cols.map((c) => html`<option value="${c}" ${c === ui.col ? raw('selected') : ''}>${BIN_LABELS[c]}s (${all.filter((i) => i.col === c).length})</option>`)}</select>
        <span class="faint small">${formatBytes(bytes)} of files in the bin</span><div class="grow"></div>
        ${ui.sel.size ? html`<b class="small">${ui.sel.size} selected</b><button class="btn btn-sm" data-action="restore-sel">${icon('restore', 'sm')} Restore</button><button class="btn btn-sm" data-action="purge-sel">${icon('trash', 'sm')} Delete permanently</button>` : ''}
      </div>` : ''}
      ${items.length ? html`<div class="table-wrap"><table class="table"><thead><tr><th style="width:34px"><input type="checkbox" data-all aria-label="Select all" style="width:17px;height:17px;accent-color:var(--primary)"></th><th>Item</th><th class="hide-sm">Type</th><th>Deleted</th><th class="hide-sm">Removal</th><th></th></tr></thead><tbody>
        ${items.map((it, i) => html`<tr>
          <td><input type="checkbox" data-sel="${it.col}:${it.id}" ${ui.sel.has(it.col + ':' + it.id) ? raw('checked') : ''} aria-label="Select" style="width:17px;height:17px;accent-color:var(--primary)"></td>
          <td><div class="row"><span class="file-ico tone-${it.col === 'vault' || (it.col === 'files' && it.doc.vault) ? 'violet' : 'info'}">${icon(it.col === 'files' && it.doc.vault ? 'fileLock' : ICONS[it.col])}</span><div style="min-width:0"><div class="strong truncate">${titles[i]}</div>${it.col === 'files' ? html`<div class="faint xsmall">${formatBytes(it.doc.size)}</div>` : ''}</div></div></td>
          <td class="hide-sm">${BIN_LABELS[it.col]}</td><td class="small" title="${fmtDateTime(it.deletedAt)}">${fmtRelative(it.deletedAt)}</td><td class="hide-sm small faint">${left(it.deletedAt)}</td>
          <td class="actions"><button class="btn btn-xs" data-action="restore" data-col="${it.col}" data-id="${it.id}">${icon('restore', 'sm')} Restore</button> <button class="btn btn-xs btn-ghost" data-action="purge" data-col="${it.col}" data-id="${it.id}" aria-label="Delete permanently" title="Delete permanently">${icon('trash', 'sm')}</button></td></tr>`)}
      </tbody></table></div>` : emptyState({ icon: 'trash', title: 'The recycle bin is empty', text: 'Things you delete appear here, so you can restore them if you change your mind.' })}`);
    const sc = root.querySelector('[data-col]');
    if (sc) sc.addEventListener('change', () => { ui.col = sc.value; redraw(); });
    const allBox = root.querySelector('[data-all]');
    if (allBox) allBox.addEventListener('change', () => { items.forEach((it) => (allBox.checked ? ui.sel.add(it.col + ':' + it.id) : ui.sel.delete(it.col + ':' + it.id))); redraw(); });
    root.querySelectorAll('[data-sel]').forEach((c) => c.addEventListener('change', () => { if (c.checked) ui.sel.add(c.dataset.sel); else ui.sel.delete(c.dataset.sel); redraw(); }));
  }

  const parseSel = () => [...ui.sel].map((s) => { const i = s.indexOf(':'); return { col: s.slice(0, i), id: s.slice(i + 1) }; });

  ctx.actions({
    restore: async (el) => { await restoreItem(el.dataset.col, el.dataset.id); toast('Restored.', 'success'); },
    purge: async (el) => {
      if (!(await confirmDialog({ title: 'Delete permanently?', message: 'This cannot be undone.', confirmLabel: 'Delete permanently', danger: true }))) return;
      await purgeItem(el.dataset.col, el.dataset.id);
      toast('Deleted permanently.', 'success');
    },
    'restore-sel': async () => { const s = parseSel(); for (const it of s) await restoreItem(it.col, it.id); ui.sel.clear(); toast(`${s.length} item${s.length === 1 ? '' : 's'} restored.`, 'success'); },
    'purge-sel': async () => {
      const s = parseSel();
      if (!(await confirmDialog({ title: `Delete ${s.length} item${s.length === 1 ? '' : 's'} permanently?`, message: 'This cannot be undone.', confirmLabel: 'Delete permanently', danger: true }))) return;
      const n = await emptyBin(s.map((x) => ({ ...x, doc: store.get(x.col, x.id) })).filter((x) => x.doc));
      ui.sel.clear();
      toast(`${n} item${n === 1 ? '' : 's'} deleted permanently.`, 'success');
    },
    empty: async () => {
      const all = binItems();
      if (!(await confirmDialog({ title: 'Empty the recycle bin?', message: `${all.length} item${all.length === 1 ? '' : 's'} will be deleted permanently. This cannot be undone.`, confirmLabel: 'Empty recycle bin', danger: true, requireText: 'EMPTY' }))) return;
      const n = await emptyBin(all);
      toast(`Recycle bin emptied (${n} item${n === 1 ? '' : 's'}).`, 'success');
    }
  });

  let busy = null;
  const redraw = () => { busy = (busy || Promise.resolve()).then(draw).catch((e) => console.error(e)); };
  redraw();
  ctx.watch(['schedules', 'activities', 'meetings', 'contacts', 'memories', 'reminders', 'folders', 'files', 'vault', 'birthdays', 'profile'], redraw);
  ctx.onCleanup(vault.onVaultChange(redraw));
}
