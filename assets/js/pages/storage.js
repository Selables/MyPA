// Storage Management: quota and usage, usage by type, largest files, files in the recycle bin
// and clean-up of uploads that never finished.
import * as store from '../core/store.js';
import * as files from '../core/files.js';
import * as vault from '../core/crypto.js';
import { html, mount, formatBytes, pct, sortBy } from '../core/utils.js';
import { icon } from '../core/icons.js';
import { donut, legend, progressBar, toast, toastError, confirmDialog, emptyState } from '../core/ui.js';
import { fmtDate, fmtRelative } from '../core/time.js';
import { fileIcon } from './common.js';
import { vaultFileMeta } from './vault-common.js';

export async function render(ctx) {
  const { root } = ctx;
  await store.whenReady(['files']);

  ctx.actions({
    open: (el) => import('./viewer.js').then((v) => v.openViewer(el.dataset.id)),
    trash: async (el) => {
      const f = store.get('files', el.dataset.id);
      if (!(await confirmDialog({ title: 'Move to recycle bin?', message: 'The file moves to the recycle bin. Its space is released when the bin is emptied or the item is permanently deleted.', confirmLabel: 'Move to bin', danger: true }))) return;
      await files.trashFile(f.id);
      toast('Moved to the recycle bin.', 'success');
    },
    cleanup: async () => {
      const stale = incomplete();
      if (!stale.length) return;
      if (!(await confirmDialog({ title: `Remove ${stale.length} incomplete upload${stale.length === 1 ? '' : 's'}?`, message: 'These uploads were interrupted and cannot be opened. Removing them frees their reserved space.', confirmLabel: 'Remove', danger: true }))) return;
      for (const f of stale) await files.purgeFile(f.id);
      toast('Incomplete uploads removed.', 'success');
    }
  });

  function incomplete() {
    return store.all('files', { deleted: true }).filter((f) => f.status === 'uploading' && Date.now() - (f.createdAt || 0) > 15 * 60000);
  }

  async function draw() {
    const used = files.usedBytes(), quota = files.quotaBytes(), p = pct(used, quota);
    const br = files.storageBreakdown();
    const kinds = ['image', 'video', 'audio', 'document', 'vault'];
    const seg = kinds.map((k) => ({ label: files.KIND_META[k].label, value: br[k], color: files.KIND_META[k].color }));
    const all = store.all('files', { deleted: true });
    const largest = sortBy(all.filter((f) => !f.deletedAt), 'size', -1).slice(0, 15);
    const names = await Promise.all(largest.map(async (f) => (f.vault ? (vault.isUnlocked() ? (await vaultFileMeta(f)).name : 'Encrypted file (unlock vault to see name)') : f.name)));
    const stale = incomplete();
    const usage = store.usage() || {};
    const sum = all.reduce((s, f) => s + (f.size || 0), 0);
    mount(root, html`
      <div class="page-header"><div><h1>Storage Management</h1><div class="sub">Where your space goes, and how to free it up.</div></div>
        <div class="page-actions"><a class="btn" href="#/trash">${icon('trash')} Recycle bin</a><a class="btn btn-primary" href="#/documents">${icon('folder')} Open documents</a></div></div>
      <div class="grid cols-2" style="align-items:start">
        <div class="card"><div class="card-header"><h3>${icon('hardDrive')} Your storage</h3></div><div class="card-body">
          <div class="row between"><div class="stat-value">${formatBytes(used)}</div><div class="muted">of ${formatBytes(quota)}</div></div>
          <div class="mt-1">${progressBar(p, p > 90 ? 'danger' : p > 75 ? 'warning' : '')}</div>
          <div class="row between mt-1 small"><span class="muted">${p}% used · ${usage.files || 0} file${usage.files === 1 ? '' : 's'}</span><span class="muted">${formatBytes(Math.max(0, quota - used))} free</span></div>
          ${p > 90 ? html`<div class="banner danger mt-2">${icon('alert')}<div class="grow small">You're almost out of space. Delete large files you no longer need and empty the recycle bin.</div></div>` : ''}
          <div class="divider"></div>
          <div class="kv small">
            <div class="k">Per-file limit</div><div class="v">${formatBytes(50 * 1024 * 1024)}</div>
            <div class="k">In recycle bin</div><div class="v">${formatBytes(br.trash)} — counts towards your quota until it is permanently deleted</div>
            <div class="k">How files are stored</div><div class="v">Privately in your account's database, in 900 KB pieces readable only by you. Secret files are encrypted before upload.</div>
          </div>
          ${sum !== (usage.bytes || 0) ? html`<p class="faint xsmall mt-1">The storage counter differs from the sum of your files by ${formatBytes(Math.abs(sum - (usage.bytes || 0)))} because an upload or deletion is still in progress, or one was interrupted.</p>` : ''}
        </div></div>
        <div class="card"><div class="card-header"><h3>${icon('pie')} Usage by type</h3></div><div class="card-body">
          ${br.total ? html`<div class="row gap-lg wrap">${donut(seg, { center: formatBytes(br.total), sub: 'in files' })}<div class="grow col">${seg.map((s) => html`<div class="row between small"><span class="row gap-sm"><i class="legend-swatch" style="background:${s.color}"></i>${s.label}</span><b>${formatBytes(s.value)}</b></div>`)}</div></div>`
            : emptyState({ icon: 'hardDrive', title: 'No files yet', small: true })}
        </div></div>
      </div>
      ${stale.length ? html`<div class="banner warning mt-3">${icon('alert')}<div class="grow"><b>${stale.length} incomplete upload${stale.length === 1 ? '' : 's'}</b> (${formatBytes(stale.reduce((s, f) => s + f.size, 0))}) were interrupted and are holding space.</div><button class="btn btn-sm" data-action="cleanup">Clean up</button></div>` : ''}
      <div class="section-title"><h2>Largest files</h2></div>
      ${largest.length ? html`<div class="table-wrap"><table class="table"><thead><tr><th>Name</th><th>Size</th><th class="hide-sm">Share of quota</th><th class="hide-sm">Uploaded</th><th></th></tr></thead><tbody>
        ${largest.map((f, i) => html`<tr class="clickable" data-action="open" data-id="${f.id}"><td><div class="row">${f.vault ? html`<span class="file-ico tone-violet">${icon('fileLock')}</span>` : fileIcon(f)}<span class="truncate strong">${names[i]}</span></div></td>
          <td>${formatBytes(f.size)}</td><td class="hide-sm" style="width:160px">${progressBar(pct(f.size, quota), '', true)}</td><td class="hide-sm small">${fmtDate(f.createdAt)}</td>
          <td class="actions"><button class="btn btn-xs" data-action="trash" data-id="${f.id}">${icon('trash', 'sm')} Delete</button></td></tr>`)}
      </tbody></table></div>` : emptyState({ icon: 'folder', title: 'No files yet', text: 'Files you upload to Documents, Media Library, the vault or as attachments appear here.' })}
      <p class="faint small mt-2">Need more space? Storage limits are set by the administrator of this MY P.A. installation. Updated ${fmtRelative(Date.now())}.</p>`);
  }

  let pending = null;
  const redraw = () => { pending = (pending || Promise.resolve()).then(draw).catch(toastError).finally(() => { pending = null; }); };
  redraw();
  ctx.watch(['files', 'usage'], redraw);
  ctx.onCleanup(vault.onVaultChange(redraw));
}
