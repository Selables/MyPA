// Documents: a private file manager with folders and sub-folders, upload (button or drag and
// drop), preview, rename, move, copy, delete to the recycle bin, search, filters, sorting,
// bulk actions and file details.
import * as store from '../core/store.js';
import * as files from '../core/files.js';
import { html, raw, mount, sortBy, matches, formatBytes, pct, parseTags, formatDuration } from '../core/utils.js';
import { icon } from '../core/icons.js';
import { toast, toastError, emptyState, menu, segmented, formModal, field, confirmDialog, promptDialog, openModal, progressBar } from '../core/ui.js';
import { fmtDate } from '../core/time.js';
import { fileIcon } from './common.js';
import { openViewer, propertiesList } from './viewer.js';

const KINDS = [{ value: '', label: 'All types' }, { value: 'document', label: 'Documents' }, { value: 'image', label: 'Images' }, { value: 'video', label: 'Videos' }, { value: 'audio', label: 'Audio' }];
const SORTS = [{ value: 'name', label: 'Name' }, { value: 'date', label: 'Newest first' }, { value: 'size', label: 'Largest first' }, { value: 'type', label: 'Type' }];

export async function render(ctx) {
  const { root, params } = ctx;
  const ui = {
    folder: params.folder && store.get('folders', params.folder) ? params.folder : null,
    q: '', kind: params.kind || '', sort: localStorage.getItem('mypa.docs.sort') || 'name', view: localStorage.getItem('mypa.docs.view') || 'grid',
    sel: new Set()
  };

  mount(root, html`
    <div class="page-header">
      <div><h1>Documents</h1><div class="sub">Your private files and folders. Nothing here has a public link.</div></div>
      <div class="page-actions">
        <button class="btn" data-action="new-folder">${icon('folderPlus')} New folder</button>
        <label class="btn btn-primary">${icon('upload')} Upload<input type="file" multiple accept="${files.ACCEPT}" hidden data-upload></label>
      </div>
    </div>
    <div data-storage class="mb-2"></div>
    <div class="toolbar">
      <div class="input-icon">${icon('search')}<input class="input" placeholder="Search all files and folders…" data-q aria-label="Search files"></div>
      <select class="select sm" style="width:auto" data-kind aria-label="File type">${KINDS.map((k) => html`<option value="${k.value}" ${k.value === ui.kind ? raw('selected') : ''}>${k.label}</option>`)}</select>
      <select class="select sm" style="width:auto" data-sort aria-label="Sort">${SORTS.map((k) => html`<option value="${k.value}" ${k.value === ui.sort ? raw('selected') : ''}>Sort: ${k.label}</option>`)}</select>
      <div class="grow"></div>
      <div data-view>${segmented('view', [{ value: 'grid', label: 'Grid', icon: 'grid' }, { value: 'list', label: 'List', icon: 'list' }], ui.view)}</div>
    </div>
    <div data-bulk></div>
    <div data-crumbs></div>
    <div class="dropzone mb-2 hidden" data-drop>${icon('upload')} Drop files to upload them to <b data-drop-target></b></div>
    <div data-body></div>`);

  const body = root.querySelector('[data-body]');
  const dz = root.querySelector('[data-drop]');

  // ----- events -----
  root.querySelector('[data-upload]').addEventListener('change', (e) => { const l = Array.from(e.target.files || []); e.target.value = ''; upload(l); });
  root.querySelector('[data-q]').addEventListener('input', (e) => { ui.q = e.target.value; draw(); });
  root.querySelector('[data-kind]').addEventListener('change', (e) => { ui.kind = e.target.value; draw(); });
  root.querySelector('[data-sort]').addEventListener('change', (e) => { ui.sort = e.target.value; try { localStorage.setItem('mypa.docs.sort', ui.sort); } catch { /* ignore */ } draw(); });
  root.querySelector('[data-view]').addEventListener('click', (e) => {
    const b = e.target.closest('[data-seg]');
    if (!b) return;
    ui.view = b.dataset.value;
    try { localStorage.setItem('mypa.docs.view', ui.view); } catch { /* ignore */ }
    mount(root.querySelector('[data-view]'), segmented('view', [{ value: 'grid', label: 'Grid', icon: 'grid' }, { value: 'list', label: 'List', icon: 'list' }], ui.view));
    draw();
  });
  let dragDepth = 0;
  const onDragEnter = (e) => { if (!hasFiles(e)) return; dragDepth++; dz.classList.remove('hidden'); dz.classList.add('over'); };
  const onDragLeave = (e) => { if (!hasFiles(e)) return; dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) { dz.classList.add('hidden'); dz.classList.remove('over'); } };
  const onDragOver = (e) => { if (hasFiles(e)) e.preventDefault(); };
  const onDrop = (e) => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth = 0; dz.classList.add('hidden'); dz.classList.remove('over'); upload(Array.from(e.dataTransfer.files || [])); };
  root.addEventListener('dragenter', onDragEnter);
  root.addEventListener('dragleave', onDragLeave);
  root.addEventListener('dragover', onDragOver);
  root.addEventListener('drop', onDrop);
  root.addEventListener('change', (e) => {
    const c = e.target.closest('[data-pick]');
    if (!c) return;
    if (c.checked) ui.sel.add(c.dataset.pick); else ui.sel.delete(c.dataset.pick);
    const tile = c.closest('.tile');
    if (tile) tile.classList.toggle('selected', c.checked);
    drawBulk();
  });

  ctx.actions({
    'new-folder': () => newFolder(ui.folder),
    folder: (el, e) => { if (e.target.closest('.menu-wrap')) return; go(el.dataset.id || null); },
    crumb: (el) => go(el.dataset.id || null),
    open: (el, e) => { if (e.target.closest('.menu-wrap, [data-pick], .tsel')) return; const list = visibleFiles().map((f) => f.id); openViewer(el.dataset.id, { list }); },
    download: (el) => files.downloadFile(el.dataset.id).catch(toastError),
    rename: (el) => renameFileDialog(el.dataset.id),
    details: (el) => editDetails(el.dataset.id),
    props: (el) => showProps(el.dataset.id),
    move: (el) => moveDialog([el.dataset.id], []),
    copy: (el) => copyDialog([el.dataset.id]),
    trash: (el) => trashFiles([el.dataset.id]),
    'folder-rename': (el) => renameFolder(el.dataset.id),
    'folder-move': (el) => moveDialog([], [el.dataset.id]),
    'folder-trash': (el) => trashFolderDialog(el.dataset.id),
    'bulk-move': () => moveDialog([...ui.sel], []),
    'bulk-copy': () => copyDialog([...ui.sel]),
    'bulk-download': async () => { for (const id of ui.sel) { await files.downloadFile(id).catch(toastError); } },
    'bulk-trash': () => trashFiles([...ui.sel]),
    'bulk-all': () => { visibleFiles().forEach((f) => ui.sel.add(f.id)); draw(); },
    'bulk-clear': () => { ui.sel.clear(); draw(); }
  });

  function hasFiles(e) { return e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files'); }

  function go(folderId) {
    ui.folder = folderId;
    ui.sel.clear();
    ctx.setQuery({ folder: folderId || '' });
    draw();
  }

  async function upload(list) {
    if (!list.length) return;
    const { ids, failed } = await files.enqueueUploads(list, { folderId: ui.folder });
    if (ids.length) toast(`${ids.length} file${ids.length === 1 ? '' : 's'} uploaded.`, 'success');
    if (failed.length) toast(failed.map((f) => f.error).join(' '), 'error', 9000);
  }

  // ----- data -----
  function visibleFolders() {
    if (ui.q) return sortBy(store.all('folders').filter((f) => matches(ui.q, f.name)), 'name');
    return sortBy(store.all('folders').filter((f) => (f.parentId || null) === ui.folder), 'name');
  }
  function visibleFiles() {
    let list = store.all('files').filter((f) => !f.vault && (!ui.kind || f.kind === ui.kind));
    list = ui.q ? list.filter((f) => matches(ui.q, f.name, f.tags, f.description, f.ext)) : list.filter((f) => (f.folderId || null) === ui.folder);
    if (ui.sort === 'date') return sortBy(list, 'createdAt', -1);
    if (ui.sort === 'size') return sortBy(list, 'size', -1);
    if (ui.sort === 'type') return sortBy(list, (f) => f.ext + ' ' + f.name.toLowerCase());
    return sortBy(list, (f) => f.name.toLowerCase());
  }

  // ----- drawing -----
  function drawStorage() {
    const used = files.usedBytes(), quota = files.quotaBytes(), p = pct(used, quota);
    mount(root.querySelector('[data-storage]'), html`<div class="row gap-lg wrap small"><div style="width:min(360px,100%)">${progressBar(p, p > 90 ? 'danger' : p > 75 ? 'warning' : '', true)}</div>
      <span class="muted">${formatBytes(used)} of ${formatBytes(quota)} used (${p}%)</span><a href="#/storage" class="small">Manage storage</a></div>`);
  }

  function drawCrumbs() {
    const path = files.folderPath(ui.folder);
    mount(root.querySelector('[data-crumbs]'), ui.q ? html`<div class="breadcrumbs"><span class="current">Search results for "${ui.q}"</span></div>` : html`<nav class="breadcrumbs" aria-label="Folder path">
      ${path.length ? html`<button type="button" data-action="crumb" data-id="">${icon('hardDrive', 'sm')} My Files</button>` : html`<span class="current">${icon('hardDrive', 'sm')} My Files</span>`}
      ${path.map((f, i) => html`${icon('chevronRight', 'sm')}${i === path.length - 1 ? html`<span class="current">${f.name}</span>` : html`<button type="button" data-action="crumb" data-id="${f.id}">${f.name}</button>`}`)}</nav>`);
    const t = root.querySelector('[data-drop-target]');
    t.textContent = path.length ? path[path.length - 1].name : 'My Files';
  }

  function drawBulk() {
    const el = root.querySelector('[data-bulk]');
    for (const id of [...ui.sel]) if (!store.get('files', id) || store.get('files', id).deletedAt) ui.sel.delete(id);
    if (!ui.sel.size) { el.replaceChildren(); return; }
    mount(el, html`<div class="banner info" style="align-items:center"><b>${ui.sel.size} selected</b><div class="grow"></div>
      <button class="btn btn-sm" data-action="bulk-all">Select all</button>
      <button class="btn btn-sm" data-action="bulk-move">${icon('move', 'sm')} Move</button>
      <button class="btn btn-sm" data-action="bulk-copy">${icon('copy', 'sm')} Copy</button>
      <button class="btn btn-sm" data-action="bulk-download">${icon('download', 'sm')} Download</button>
      <button class="btn btn-sm" data-action="bulk-trash">${icon('trash', 'sm')} Delete</button>
      <button class="icon-btn sm" data-action="bulk-clear" aria-label="Clear selection">${icon('x', 'sm')}</button></div>`);
  }

  const fileMenu = (f) => menu([
    { action: 'open', id: f.id, label: 'Open', icon: 'eye' }, { action: 'download', id: f.id, label: 'Download', icon: 'download' },
    { action: 'rename', id: f.id, label: 'Rename', icon: 'edit' }, { action: 'details', id: f.id, label: 'Description & tags', icon: 'tag' },
    { action: 'move', id: f.id, label: 'Move to…', icon: 'move' }, { action: 'copy', id: f.id, label: 'Copy to…', icon: 'copy' },
    { action: 'props', id: f.id, label: 'Properties', icon: 'info' }, '-', { action: 'trash', id: f.id, label: 'Delete', icon: 'trash', danger: true }
  ]);
  const folderMenu = (f) => menu([
    { action: 'folder-rename', id: f.id, label: 'Rename', icon: 'edit' }, { action: 'folder-move', id: f.id, label: 'Move to…', icon: 'move' },
    '-', { action: 'folder-trash', id: f.id, label: 'Delete', icon: 'trash', danger: true }
  ]);

  function folderStats(id) {
    const ids = [id, ...files.descendantFolderIds(id)];
    const list = store.all('files').filter((f) => ids.includes(f.folderId));
    return { n: list.length, bytes: list.reduce((s, f) => s + (f.size || 0), 0) };
  }

  function draw() {
    if (ui.folder && (!store.get('folders', ui.folder) || store.get('folders', ui.folder).deletedAt)) ui.folder = null;
    drawStorage();
    drawCrumbs();
    drawBulk();
    const folders = ui.kind ? [] : visibleFolders();
    const list = visibleFiles();
    if (!folders.length && !list.length) {
      mount(body, ui.q || ui.kind ? emptyState({ icon: 'search', title: 'Nothing found', text: 'Try another search or file type.' })
        : emptyState({ icon: 'folder', title: ui.folder ? 'This folder is empty' : 'No files yet', text: 'Upload documents, photos, videos or audio — or drag files onto this page. Supported: PDF, Word, Excel, PowerPoint, OpenDocument, text, CSV, images, video and audio, up to 50 MB each.', action: html`<label class="btn btn-primary">${icon('upload')} Upload files<input type="file" multiple accept="${files.ACCEPT}" hidden data-upload2></label>` }));
      const u2 = body.querySelector('[data-upload2]');
      if (u2) u2.addEventListener('change', (e) => { const l = Array.from(e.target.files || []); e.target.value = ''; upload(l); });
      return;
    }
    const folderBlock = folders.length ? html`<div class="section-title" style="margin-top:0"><h3>Folders</h3></div>
      <div class="grid auto-sm mb-3">${folders.map((f) => { const s = folderStats(f.id); return html`<div class="card hover folder-tile" data-action="folder" data-id="${f.id}">
        <div class="fi">${icon('folder')}</div><div class="grow" style="min-width:0"><div class="strong truncate">${f.name}</div><div class="faint xsmall">${s.n} file${s.n === 1 ? '' : 's'} · ${formatBytes(s.bytes)}${ui.q ? ' · ' + (files.folderPath(f.parentId).map((x) => x.name).join(' / ') || 'My Files') : ''}</div></div>${folderMenu(f)}</div>`; })}</div>` : '';
    const where = (f) => ui.q ? ' · ' + (files.folderPath(f.folderId).map((x) => x.name).join(' / ') || 'My Files') : '';
    const fileBlock = !list.length ? '' : ui.view === 'grid'
      ? html`${folders.length ? html`<div class="section-title"><h3>Files</h3></div>` : ''}<div class="file-grid">${list.map((f) => html`<div class="tile ${ui.sel.has(f.id) ? 'selected' : ''}" data-action="open" data-id="${f.id}">
          <label class="tsel" aria-label="Select ${f.name}"><input type="checkbox" data-pick="${f.id}" ${ui.sel.has(f.id) ? raw('checked') : ''}></label>
          <div class="tmenu">${fileMenu(f)}</div>
          <div class="thumb">${f.thumb && /^data:image\/(webp|jpeg|png);base64,/.test(f.thumb) ? html`<img src="${f.thumb}" alt="" loading="lazy">` : icon((files.KIND_META[f.kind] || files.KIND_META.other).icon)}
            ${f.kind === 'video' ? html`<span class="play">${icon('play')}</span>` : ''}${f.duration ? html`<span class="dur">${formatDuration(f.duration)}</span>` : ''}</div>
          <div class="tbody"><div class="tname" title="${f.name}">${f.name}</div><div class="tmeta">${formatBytes(f.size)} · ${fmtDate(f.createdAt)}${f.status !== 'ready' ? ' · incomplete' : ''}${where(f)}</div></div></div>`)}</div>`
      : html`${folders.length ? html`<div class="section-title"><h3>Files</h3></div>` : ''}<div class="table-wrap"><table class="table"><thead><tr><th style="width:34px"></th><th>Name</th><th class="hide-sm">Type</th><th>Size</th><th class="hide-sm">Uploaded</th><th></th></tr></thead><tbody>
          ${list.map((f) => html`<tr class="clickable" data-action="open" data-id="${f.id}">
            <td><input type="checkbox" data-pick="${f.id}" ${ui.sel.has(f.id) ? raw('checked') : ''} aria-label="Select ${f.name}" style="width:17px;height:17px;accent-color:var(--primary)"></td>
            <td><div class="row">${fileIcon(f)}<div style="min-width:0"><div class="strong truncate">${f.name}</div><div class="faint xsmall truncate">${(f.tags || []).join(', ')}${where(f)}${f.status !== 'ready' ? ' · upload incomplete' : ''}</div></div></div></td>
            <td class="hide-sm">.${f.ext}</td><td>${formatBytes(f.size)}</td><td class="hide-sm">${fmtDate(f.createdAt)}</td><td class="actions">${fileMenu(f)}</td></tr>`)}
        </tbody></table></div>`;
    mount(body, html`${folderBlock}${fileBlock}`);
  }

  // ----- dialogs -----
  async function renameFileDialog(id) {
    const f = store.get('files', id);
    const name = await promptDialog({ title: 'Rename file', label: 'File name', value: f.name, hint: `The .${f.ext} extension is kept.` });
    if (!name) return;
    await files.renameFile(id, name);
    toast('File renamed.', 'success');
  }

  function editDetails(id) {
    const f = store.get('files', id);
    return formModal({
      title: 'Description & tags', icon: 'tag', size: 'sm',
      body: html`${field({ label: 'Description', name: 'description', type: 'textarea', rows: 3, value: f.description || '', attrs: 'maxlength="2000"' })}${field({ label: 'Tags', name: 'tags', value: (f.tags || []).join(', '), hint: 'Separate tags with commas.' })}`,
      onSubmit: async (d) => { await store.update('files', id, { description: d.description.slice(0, 2000), tags: parseTags(d.tags) }); toast('Saved.', 'success'); }
    }).done;
  }

  function showProps(id) {
    const f = store.get('files', id);
    openModal({ title: 'Properties', icon: 'info', body: propertiesList(f, { name: f.name, ext: f.ext, mime: f.mime, kind: f.kind }) });
  }

  async function trashFiles(ids) {
    if (!ids.length) return;
    const one = ids.length === 1 ? store.get('files', ids[0]) : null;
    if (!(await confirmDialog({ title: 'Move to recycle bin?', message: one ? `"${one.name}" will move to the recycle bin.` : `${ids.length} files will move to the recycle bin.`, confirmLabel: 'Move to bin', danger: true }))) return;
    for (const id of ids) await files.trashFile(id);
    ids.forEach((id) => ui.sel.delete(id));
    toast(ids.length === 1 ? 'Moved to the recycle bin.' : `${ids.length} files moved to the recycle bin.`, 'success');
  }

  async function copyDialog(ids) {
    const target = await folderPicker({ title: ids.length === 1 ? 'Copy file to…' : `Copy ${ids.length} files to…`, exclude: [], current: ui.folder, okLabel: 'Copy here' });
    if (target === undefined) return;
    const total = ids.reduce((s, id) => s + ((store.get('files', id) || {}).size || 0), 0);
    if (files.usedBytes() + total > files.quotaBytes()) { toast('Not enough storage for these copies.', 'error'); return; }
    toast(`Copying ${ids.length} file${ids.length === 1 ? '' : 's'}…`, 'info');
    let ok = 0;
    for (const id of ids) { try { await files.copyFile(id, target); ok++; } catch (e) { toastError(e); } }
    if (ok) toast(`${ok} file${ok === 1 ? '' : 's'} copied.`, 'success');
  }

  async function moveDialog(fileIds, folderIds) {
    const exclude = folderIds.flatMap((id) => [id, ...files.descendantFolderIds(id)]);
    const target = await folderPicker({ title: 'Move to…', exclude, current: ui.folder, okLabel: 'Move here' });
    if (target === undefined) return;
    if (fileIds.length) await files.moveFiles(fileIds, target);
    for (const id of folderIds) await store.update('folders', id, { parentId: target });
    fileIds.forEach((id) => ui.sel.delete(id));
    toast('Moved.', 'success');
  }

  draw();
  ctx.watch(['files', 'folders', 'usage'], draw);
  if (params.upload) {
    ctx.setQuery({ folder: ui.folder || '' });
    setTimeout(() => root.querySelector('[data-upload]').click(), 50);
  }
  return () => {
    root.removeEventListener('dragenter', onDragEnter);
    root.removeEventListener('dragleave', onDragLeave);
    root.removeEventListener('dragover', onDragOver);
    root.removeEventListener('drop', onDrop);
  };
}

// ---------- folders ----------

export async function newFolder(parentId = null) {
  const name = await promptDialog({ title: 'New folder', label: 'Folder name', placeholder: 'e.g. Certificates', submitLabel: 'Create' });
  if (!name) return null;
  const clean = name.trim().slice(0, 120);
  if (store.all('folders').some((f) => (f.parentId || null) === parentId && f.name.toLowerCase() === clean.toLowerCase())) {
    toast('A folder with that name already exists here.', 'warning');
    return null;
  }
  const id = await store.create('folders', { name: clean, parentId: parentId || null });
  toast('Folder created.', 'success');
  return id;
}

async function renameFolder(id) {
  const f = store.get('folders', id);
  const name = await promptDialog({ title: 'Rename folder', label: 'Folder name', value: f.name });
  if (!name) return;
  await store.update('folders', id, { name: name.trim().slice(0, 120) });
  toast('Folder renamed.', 'success');
}

async function trashFolderDialog(id) {
  const f = store.get('folders', id);
  const sub = files.descendantFolderIds(id).length;
  const ids = [id, ...files.descendantFolderIds(id)];
  const n = store.all('files').filter((x) => ids.includes(x.folderId)).length;
  if (!(await confirmDialog({ title: `Delete "${f.name}"?`, message: `The folder${sub ? `, ${sub} sub-folder${sub === 1 ? '' : 's'}` : ''} and ${n} file${n === 1 ? '' : 's'} inside will move to the recycle bin. You can restore them together.`, confirmLabel: 'Move to bin', danger: true }))) return;
  await files.trashFolder(id);
  toast('Folder moved to the recycle bin.', 'success');
}

/** Resolves with a folder id, null for the root, or undefined when cancelled. */
export function folderPicker({ title, exclude = [], current = null, okLabel = 'Choose' }) {
  let chosen = current && !exclude.includes(current) ? current : null;
  const tree = (parent, depth) => sortBy(store.all('folders').filter((f) => (f.parentId || null) === parent && !exclude.includes(f.id)), 'name')
    .map((f) => html`<button type="button" class="list-item clickable" data-pick-folder="${f.id}" style="padding-left:${14 + depth * 20}px;border:0;background:none;width:100%;text-align:left;font:inherit;color:inherit">${icon('folder', 'sm')}<span class="grow truncate">${f.name}</span></button>${tree(f.id, depth + 1)}`);
  const m = openModal({
    title, icon: 'move', size: 'sm',
    body: html`<div class="list" style="max-height:50vh;overflow:auto;border:1px solid var(--border);border-radius:12px" data-tree>
        <button type="button" class="list-item clickable" data-pick-folder="" style="border:0;background:none;width:100%;text-align:left;font:inherit;color:inherit">${icon('hardDrive', 'sm')}<span class="grow">My Files</span></button>${tree(null, 1)}</div>
      <button type="button" class="btn btn-sm mt-2" data-new>${icon('folderPlus', 'sm')} New folder here</button>`,
    footer: html`<button class="btn" data-close>Cancel</button><button class="btn btn-primary" data-ok>${okLabel}</button>`,
    onMount: (api) => {
      const mark = () => api.dlg.querySelectorAll('[data-pick-folder]').forEach((b) => { b.style.background = (b.dataset.pickFolder || null) === chosen ? 'var(--primary-soft)' : 'none'; });
      mark();
      api.dlg.querySelector('[data-tree]').addEventListener('click', (e) => { const b = e.target.closest('[data-pick-folder]'); if (b) { chosen = b.dataset.pickFolder || null; mark(); } });
      api.dlg.querySelector('[data-new]').onclick = async () => {
        const id = await newFolder(chosen);
        if (id) { api.close('__new:' + id); }
      };
      api.dlg.querySelector('[data-ok]').onclick = () => api.close({ id: chosen });
    }
  });
  return m.done.then((v) => {
    if (v === null) return undefined;
    if (typeof v === 'string' && v.startsWith('__new:')) return v.slice(6);
    return v.id;
  });
}
