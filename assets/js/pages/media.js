// Media Library: photos, videos and audio from all folders, grouped by month, with a gallery
// viewer (previous / next), favourites and quick links into Memories.
import * as store from '../core/store.js';
import * as files from '../core/files.js';
import { html, raw, mount, sortBy, matches, formatBytes, formatDuration, groupBy } from '../core/utils.js';
import { icon } from '../core/icons.js';
import { toast, toastError, emptyState, menu, segmented, confirmDialog } from '../core/ui.js';
import { fmtDate, fmtMonthYear, parts } from '../core/time.js';
import { openViewer } from './viewer.js';
import { folderPicker } from './documents.js';

const TABS = [{ value: 'image', label: 'Photos', icon: 'image' }, { value: 'video', label: 'Videos', icon: 'video' }, { value: 'audio', label: 'Audio', icon: 'music' }, { value: 'all', label: 'All media', icon: 'layers' }];

export async function render(ctx) {
  const { root, params } = ctx;
  const ui = { tab: TABS.some((t) => t.value === params.tab) ? params.tab : 'image', q: '', fav: false };

  mount(root, html`
    <div class="page-header">
      <div><h1>Media Library</h1><div class="sub">Photos, videos and audio from all your folders, in private storage.</div></div>
      <div class="page-actions"><label class="btn btn-primary">${icon('upload')} Upload media<input type="file" multiple accept="${files.ACCEPT_MEDIA}" hidden data-upload></label></div>
    </div>
    <div class="toolbar">
      <div data-tabs>${segmented('tab', TABS, ui.tab)}</div>
      <div class="input-icon">${icon('search')}<input class="input" placeholder="Search by name or tag…" data-q aria-label="Search media"></div>
      <label class="check small"><input type="checkbox" data-fav> Favourites</label>
      <div class="grow"></div><span class="faint small" data-summary></span>
    </div>
    <div class="dropzone mb-2 hidden" data-drop>${icon('upload')} Drop photos, videos or audio to upload</div>
    <div data-body></div>`);

  const body = root.querySelector('[data-body]');
  root.querySelector('[data-upload]').addEventListener('change', (e) => { const l = Array.from(e.target.files || []); e.target.value = ''; upload(l); });
  root.querySelector('[data-q]').addEventListener('input', (e) => { ui.q = e.target.value; draw(); });
  root.querySelector('[data-fav]').addEventListener('change', (e) => { ui.fav = e.target.checked; draw(); });
  root.querySelector('[data-tabs]').addEventListener('click', (e) => {
    const b = e.target.closest('[data-seg]');
    if (!b) return;
    ui.tab = b.dataset.value;
    ctx.setQuery({ tab: ui.tab });
    mount(root.querySelector('[data-tabs]'), segmented('tab', TABS, ui.tab));
    draw();
  });
  const dz = root.querySelector('[data-drop]');
  let depth = 0;
  const isFiles = (e) => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
  root.addEventListener('dragenter', (e) => { if (isFiles(e)) { depth++; dz.classList.remove('hidden'); dz.classList.add('over'); } });
  root.addEventListener('dragleave', (e) => { if (isFiles(e)) { depth = Math.max(0, depth - 1); if (!depth) dz.classList.add('hidden'); } });
  root.addEventListener('dragover', (e) => { if (isFiles(e)) e.preventDefault(); });
  root.addEventListener('drop', (e) => { if (!isFiles(e)) return; e.preventDefault(); depth = 0; dz.classList.add('hidden'); upload(Array.from(e.dataTransfer.files || [])); });

  async function upload(list) {
    if (!list.length) return;
    const media = list.filter((f) => { const c = files.classify(f.name); return c && c.kind !== 'document'; });
    if (media.length < list.length) toast('Only photos, videos and audio can be added here. Use Documents for other files.', 'warning');
    if (!media.length) return;
    const { ids, failed } = await files.enqueueUploads(media, {});
    if (ids.length) toast(`${ids.length} item${ids.length === 1 ? '' : 's'} added to your library.`, 'success');
    if (failed.length) toast(failed.map((f) => f.error).join(' '), 'error', 9000);
  }

  function list() {
    const kinds = ui.tab === 'all' ? ['image', 'video', 'audio'] : [ui.tab];
    return sortBy(store.all('files').filter((f) => !f.vault && kinds.includes(f.kind) && (!ui.fav || f.favorite) && matches(ui.q, f.name, f.tags, f.description)), 'createdAt', -1);
  }

  ctx.actions({
    open: (el, e) => { if (e.target.closest('.menu-wrap')) return; openViewer(el.dataset.id, { list: list().map((f) => f.id) }); },
    fav: async (el) => { const f = store.get('files', el.dataset.id); await store.update('files', f.id, { favorite: !f.favorite }); },
    download: (el) => files.downloadFile(el.dataset.id),
    memory: (el) => ctx.navigate(`#/memories?new=1&file=${el.dataset.id}`),
    move: async (el) => { const t = await folderPicker({ title: 'Move to folder…', okLabel: 'Move here' }); if (t !== undefined) { await files.moveFiles([el.dataset.id], t); toast('Moved.', 'success'); } },
    trash: async (el) => {
      const f = store.get('files', el.dataset.id);
      if (!(await confirmDialog({ title: 'Move to recycle bin?', message: `"${f.name}" will move to the recycle bin.`, confirmLabel: 'Move to bin', danger: true }))) return;
      await files.trashFile(f.id);
      toast('Moved to the recycle bin.', 'success');
    }
  });

  const itemMenu = (f) => menu([
    { action: 'fav', id: f.id, label: f.favorite ? 'Remove from favourites' : 'Add to favourites', icon: 'star' },
    { action: 'memory', id: f.id, label: 'Create a memory', icon: 'heart' },
    { action: 'download', id: f.id, label: 'Download', icon: 'download' },
    { action: 'move', id: f.id, label: 'Move to folder…', icon: 'move' },
    '-', { action: 'trash', id: f.id, label: 'Delete', icon: 'trash', danger: true }
  ]);

  function draw() {
    const items = list();
    const bytes = items.reduce((s, f) => s + (f.size || 0), 0);
    root.querySelector('[data-summary]').textContent = `${items.length} item${items.length === 1 ? '' : 's'} · ${formatBytes(bytes)}`;
    if (!items.length) {
      mount(body, emptyState({ icon: TABS.find((t) => t.value === ui.tab).icon, title: ui.q || ui.fav ? 'Nothing found' : 'Your library is empty', text: 'Upload photos (JPG, PNG, WebP, GIF), videos (MP4, MOV, WebM) and audio (MP3, WAV, M4A, OGG, FLAC). Each file can be up to 50 MB.', action: html`<label class="btn btn-primary">${icon('upload')} Upload media<input type="file" multiple accept="${files.ACCEPT_MEDIA}" hidden data-upload2></label>` }));
      const u2 = body.querySelector('[data-upload2]');
      if (u2) u2.addEventListener('change', (e) => { const l = Array.from(e.target.files || []); e.target.value = ''; upload(l); });
      return;
    }
    const groups = groupBy(items, (f) => { const p = parts(f.createdAt || Date.now()); return `${p.y}-${String(p.m).padStart(2, '0')}`; });
    mount(body, html`${Array.from(groups.entries()).map(([k, g]) => {
      const [y, m] = k.split('-').map(Number);
      return html`<div class="section-title"><h3>${fmtMonthYear(y, m)}</h3><span class="faint small">${g.length}</span></div>
        ${ui.tab === 'audio' ? html`<div class="card"><div class="list">${g.map((f) => html`<div class="list-item clickable" data-action="open" data-id="${f.id}">
            <span class="file-ico tone-accent">${icon('music')}</span><div class="main-text"><div class="title truncate">${f.name} ${f.favorite ? html`<span class="warning-text">${icon('star', 'sm')}</span>` : ''}</div>
            <div class="meta">${f.duration ? formatDuration(f.duration) + ' · ' : ''}${formatBytes(f.size)} · ${fmtDate(f.createdAt)}</div></div>${itemMenu(f)}</div>`)}</div></div>`
        : html`<div class="file-grid">${g.map((f) => html`<div class="tile" data-action="open" data-id="${f.id}">
            <div class="tmenu">${itemMenu(f)}</div>
            <div class="thumb">${f.thumb && /^data:image\/(webp|jpeg|png);base64,/.test(f.thumb) ? html`<img src="${f.thumb}" alt="" loading="lazy">` : icon((files.KIND_META[f.kind] || files.KIND_META.other).icon)}
              ${f.kind === 'video' ? html`<span class="play">${icon('play')}</span>` : ''}${f.duration ? html`<span class="dur">${formatDuration(f.duration)}</span>` : ''}
              ${f.favorite ? html`<span style="position:absolute;left:8px;top:8px;color:#fbbf24">${icon('star', 'sm')}</span>` : ''}</div>
            <div class="tbody"><div class="tname" title="${f.name}">${f.name}</div><div class="tmeta">${f.width ? `${f.width}×${f.height} · ` : ''}${formatBytes(f.size)}</div></div></div>`)}</div>`}`;
    })}`);
  }

  draw();
  ctx.watch(['files'], draw);
  if (params.upload) setTimeout(() => root.querySelector('[data-upload]').click(), 50);
}

export { raw };
