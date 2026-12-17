// File preview: images, video, audio, PDF, text and CSV. Content is decoded from Firestore
// chunks into a Blob in memory and shown through a short-lived blob: URL that is revoked when
// the viewer closes. Formats the browser cannot render safely show their properties instead.
import * as store from '../core/store.js';
import * as files from '../core/files.js';
import * as vault from '../core/crypto.js';
import { html, raw, mount, formatBytes, formatDuration, parseCSV, downloadBlob } from '../core/utils.js';
import { icon } from '../core/icons.js';
import { openModal, toastError, toast, confirmDialog, promptDialog } from '../core/ui.js';
import { fmtDateTime } from '../core/time.js';
import { audit } from '../core/audit.js';

const PREVIEWABLE_TEXT = ['txt', 'md', 'csv'];

export async function fileDisplayMeta(f) {
  if (!f.vault) return { name: f.name, ext: f.ext, mime: f.mime, kind: f.kind };
  try { return await vault.decryptFileMeta(f); } catch { return { name: 'Encrypted file', ext: 'bin', mime: 'application/octet-stream', kind: 'other' }; }
}

export function propertiesList(f, meta) {
  const folder = f.folderId ? store.get('folders', f.folderId) : null;
  return html`<dl class="props">
    <dt>Name</dt><dd>${meta.name}</dd>
    <dt>Type</dt><dd>${meta.mime} (.${meta.ext})</dd>
    <dt>Size</dt><dd>${formatBytes(f.size)} (${f.size.toLocaleString()} bytes)</dd>
    ${f.width ? html`<dt>Dimensions</dt><dd>${f.width} × ${f.height} px</dd>` : ''}
    ${f.duration ? html`<dt>Duration</dt><dd>${formatDuration(f.duration)}</dd>` : ''}
    <dt>Location</dt><dd>${f.vault ? 'Personal Vault (encrypted)' : folder ? folder.name : 'My Files (root)'}</dd>
    <dt>Uploaded</dt><dd>${fmtDateTime(f.createdAt)}</dd>
    <dt>Modified</dt><dd>${fmtDateTime(f.updatedAt)}</dd>
    ${f.tags && f.tags.length ? html`<dt>Tags</dt><dd>${f.tags.join(', ')}</dd>` : ''}
    ${f.description ? html`<dt>Description</dt><dd class="pre">${f.description}</dd>` : ''}
    <dt>Storage</dt><dd>${f.chunkCount} chunk${f.chunkCount === 1 ? '' : 's'} in private storage${f.vault ? ', each AES-256-GCM encrypted with your vault key' : ''}</dd>
  </dl>`;
}

/** Opens a file in the viewer. `list` enables previous/next navigation (gallery). */
export async function openViewer(fileId, { list = null } = {}) {
  let idx = list ? list.indexOf(fileId) : -1;
  let url = null;
  let current = fileId;

  const m = openModal({
    title: 'Loading…', size: 'xl', icon: 'eye',
    body: html`<div data-stage class="viewer"><div class="spinner"></div></div><div data-props class="mt-2 hidden"></div>`,
    footer: html`<div class="left">
        ${list && list.length > 1 ? html`<button class="btn btn-sm" data-prev>${icon('chevronLeft', 'sm')} Previous</button><button class="btn btn-sm" data-next>Next ${icon('chevronRight', 'sm')}</button>` : ''}
      </div>
      <button class="btn btn-sm" data-info>${icon('info', 'sm')} Properties</button>
      <button class="btn btn-sm" data-rename>${icon('edit', 'sm')} Rename</button>
      <button class="btn btn-sm" data-del>${icon('trash', 'sm')} Delete</button>
      <button class="btn btn-sm btn-primary" data-dl>${icon('download', 'sm')} Download</button>`
  });
  const stage = m.dlg.querySelector('[data-stage]');
  const props = m.dlg.querySelector('[data-props]');
  const title = m.dlg.querySelector('.modal-head h2');
  m.done.then(() => { if (url) URL.revokeObjectURL(url); });

  async function load(id) {
    current = id;
    if (url) { URL.revokeObjectURL(url); url = null; }
    const f = store.get('files', id);
    if (!f) { mount(stage, html`<div class="no-preview">This file no longer exists.</div>`); return; }
    const meta = await fileDisplayMeta(f);
    title.textContent = meta.name;
    mount(props, propertiesList(f, meta));
    mount(stage, html`<div class="spinner"></div>`);
    let res;
    try {
      res = await files.getFile(id);
    } catch (e) {
      mount(stage, html`<div class="no-preview">${icon('alert', 'lg')}<p>${e.userMessage || 'This file could not be loaded.'}</p></div>`);
      return;
    }
    if (current !== id) return;
    const blob = res.blob;
    url = URL.createObjectURL(blob);
    const kind = res.kind;
    if (kind === 'image') mount(stage, html`<img src="${url}" alt="${meta.name}">`);
    else if (kind === 'video') mount(stage, html`<video src="${url}" controls autoplay playsinline></video>`);
    else if (kind === 'audio') mount(stage, html`<div style="text-align:center;color:#cbd5e1;width:100%"><div style="margin-top:30px">${icon('music', 'lg')}</div><audio src="${url}" controls autoplay></audio></div>`);
    else if (meta.ext === 'pdf') mount(stage, html`<iframe src="${url}" title="${meta.name}"></iframe>`);
    else if (PREVIEWABLE_TEXT.includes(meta.ext)) {
      const text = await blob.slice(0, 2 * 1024 * 1024).text();
      if (meta.ext === 'csv') {
        const rows = parseCSV(text).slice(0, 500);
        mount(stage, html`<div class="csv-wrap"><table class="table">${rows.length ? html`<thead><tr>${rows[0].map((c) => html`<th>${c}</th>`)}</tr></thead>` : ''}<tbody>${rows.slice(1).map((r) => html`<tr>${r.map((c) => html`<td>${c}</td>`)}</tr>`)}</tbody></table></div>`);
      } else {
        mount(stage, html`<pre>${text}</pre>`);
      }
    } else {
      mount(stage, html`<div class="no-preview">${icon('fileText', 'lg')}<p class="mt-1">Preview isn't available for .${meta.ext} files in the browser.<br>Download the file to open it in its app.</p></div>`);
      props.classList.remove('hidden');
    }
  }

  m.dlg.querySelector('[data-info]').onclick = () => props.classList.toggle('hidden');
  m.dlg.querySelector('[data-dl]').onclick = async () => {
    try {
      const res = await files.getFile(current);
      downloadBlob(res.blob, res.name);
      const f = store.get('files', current);
      audit('file.downloaded', f && f.vault ? 'vault-file' : 'file', current);
    } catch (e) { toastError(e); }
  };
  m.dlg.querySelector('[data-rename]').onclick = async () => {
    const f = store.get('files', current);
    const meta = await fileDisplayMeta(f);
    const name = await promptDialog({ title: 'Rename file', label: 'File name', value: meta.name, hint: `The .${meta.ext} extension is kept.` });
    if (!name) return;
    try { await files.renameFile(current, name); title.textContent = (await fileDisplayMeta(store.get('files', current))).name; toast('File renamed.', 'success'); } catch (e) { toastError(e); }
  };
  m.dlg.querySelector('[data-del]').onclick = async () => {
    const f = store.get('files', current);
    const meta = await fileDisplayMeta(f);
    if (!(await confirmDialog({ title: 'Move to recycle bin?', message: `"${meta.name}" will be moved to the recycle bin. You can restore it until it is permanently deleted.`, confirmLabel: 'Move to bin', danger: true }))) return;
    try { await files.trashFile(current); toast('Moved to the recycle bin.', 'success'); m.close(); } catch (e) { toastError(e); }
  };
  const step = (d) => { if (!list) return; idx = (idx + d + list.length) % list.length; load(list[idx]).catch(toastError); };
  const prev = m.dlg.querySelector('[data-prev]');
  const next = m.dlg.querySelector('[data-next]');
  if (prev) prev.onclick = () => step(-1);
  if (next) next.onclick = () => step(1);
  m.dlg.addEventListener('keydown', (e) => {
    if (!list || e.target.closest('input,textarea,video,audio')) return;
    if (e.key === 'ArrowLeft') step(-1);
    if (e.key === 'ArrowRight') step(1);
  });
  await load(fileId).catch(toastError);
  return m;
}

export { raw };
