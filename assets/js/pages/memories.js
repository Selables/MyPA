// Memories & History: a personal timeline of moments, milestones, experiences and records,
// with photos, videos and documents attached, favourites, archive and "on this day".
import * as store from '../core/store.js';
import { html, raw, mount, sortBy, matches, parseTags, groupBy, uniq } from '../core/utils.js';
import { icon } from '../core/icons.js';
import { formModal, field, openModal, toast, toastError, emptyState, menu, confirmDialog } from '../core/ui.js';
import { fmtDate, fmtDayLong, todayKey, parseKey, isKey, MONTHS } from '../core/time.js';
import { categories, attachmentField, wireAttachmentField, attachmentChips, ensureArray } from './common.js';
import { openViewer } from './viewer.js';

const MOODS = ['', 'Happy', 'Grateful', 'Proud', 'Excited', 'Calm', 'Nostalgic', 'Sad', 'Reflective'];

export async function render(ctx) {
  const { root, params } = ctx;
  const ui = { q: '', cat: '', year: '', fav: false, archived: false };

  mount(root, html`
    <div class="page-header">
      <div><h1>Memories & History</h1><div class="sub">Moments, milestones and experiences worth keeping — with the photos and files that go with them.</div></div>
      <div class="page-actions"><button class="btn btn-primary" data-action="new">${icon('plus')} New memory</button></div>
    </div>
    <div data-onthisday></div>
    <div class="toolbar">
      <div class="input-icon">${icon('search')}<input class="input" placeholder="Search memories, places, people…" data-q aria-label="Search memories"></div>
      <select class="select sm" style="width:auto" data-cat aria-label="Category"><option value="">All categories</option>${categories('memory').map((c) => html`<option>${c}</option>`)}</select>
      <select class="select sm" style="width:auto" data-year aria-label="Year"></select>
      <label class="check small"><input type="checkbox" data-fav> Favourites</label>
      <label class="check small"><input type="checkbox" data-arch> Show archived</label>
    </div>
    <div data-body></div>`);

  const body = root.querySelector('[data-body]');
  root.querySelector('[data-q]').addEventListener('input', (e) => { ui.q = e.target.value; draw(); });
  root.querySelector('[data-cat]').addEventListener('change', (e) => { ui.cat = e.target.value; draw(); });
  root.querySelector('[data-year]').addEventListener('change', (e) => { ui.year = e.target.value; draw(); });
  root.querySelector('[data-fav]').addEventListener('change', (e) => { ui.fav = e.target.checked; draw(); });
  root.querySelector('[data-arch]').addEventListener('change', (e) => { ui.archived = e.target.checked; draw(); });

  ctx.actions({
    new: () => editMemory(null),
    open: (el, e) => { if (e.target.closest('.menu-wrap, .memory-media')) return; showMemory(el.dataset.id); },
    edit: (el) => editMemory(el.dataset.id),
    fav: async (el) => { const m = store.get('memories', el.dataset.id); await store.update('memories', m.id, { favorite: !m.favorite }); },
    archive: async (el) => { const m = store.get('memories', el.dataset.id); await store.update('memories', m.id, { archived: !m.archived }); toast(m.archived ? 'Memory restored to the timeline.' : 'Memory archived.', 'success'); },
    delete: (el) => deleteMemory(el.dataset.id),
    media: (el) => { const m = store.get('memories', el.dataset.mem); openViewer(el.dataset.id, { list: liveFiles(m).map((f) => f.id) }); }
  });

  function drawYears() {
    const years = uniq(store.all('memories').map((m) => (m.date || '').slice(0, 4)).filter(Boolean)).sort().reverse();
    const sel = root.querySelector('[data-year]');
    if (ui.year && !years.includes(ui.year)) ui.year = '';
    mount(sel, html`<option value="">All years</option>${years.map((y) => html`<option ${y === ui.year ? raw('selected') : ''}>${y}</option>`)}`);
  }

  function drawOnThisDay() {
    const t = todayKey().slice(5);
    const year = todayKey().slice(0, 4);
    const list = store.all('memories').filter((m) => !m.archived && isKey(m.date) && m.date.slice(5) === t && m.date.slice(0, 4) !== year);
    const el = root.querySelector('[data-onthisday]');
    if (!list.length) { el.replaceChildren(); return; }
    mount(el, html`<div class="card pad mb-3" style="background:linear-gradient(135deg,var(--primary-soft),var(--accent-soft))">
      <h3>${icon('sparkles')} On this day</h3>
      <div class="list mt-1">${list.map((m) => html`<div class="list-item clickable" data-action="open" data-id="${m.id}" style="padding:8px 0"><div class="main-text"><div class="title">${m.title}</div><div class="meta">${Number(year) - Number(m.date.slice(0, 4))} year(s) ago · ${fmtDate(m.date)}</div></div></div>`)}</div></div>`);
  }

  function draw() {
    drawYears();
    drawOnThisDay();
    const all = store.all('memories');
    const list = sortBy(all.filter((m) => (ui.archived || !m.archived) && (!ui.cat || m.category === ui.cat) && (!ui.year || (m.date || '').startsWith(ui.year)) && (!ui.fav || m.favorite)
      && matches(ui.q, m.title, m.description, m.location, m.people, m.tags, m.category, m.mood)), (m) => m.date || '', -1);
    if (!list.length) {
      mount(body, emptyState({ icon: 'heart', title: all.length ? 'No memories match' : 'Start your timeline', text: 'Record moments, experiences, milestones and achievements. Attach photos, videos and documents to keep them together.', action: html`<button class="btn btn-primary" data-action="new">${icon('plus')} New memory</button>` }));
      return;
    }
    const byYear = groupBy(list, (m) => (m.date || '').slice(0, 4) || 'Undated');
    mount(body, html`<div class="timeline">${Array.from(byYear.entries()).map(([y, items]) => html`<div class="tl-year">${y}</div>
      ${Array.from(groupBy(items, (m) => (m.date || '').slice(5, 7)).entries()).map(([mo, ms]) => html`<div class="tl-month">${mo ? MONTHS[Number(mo) - 1] : ''}</div>
        ${ms.map((m) => memoryCard(m))}`)}`)}</div>`);
  }

  function memoryCard(m) {
    const media = liveFiles(m);
    return html`<div class="tl-item ${m.favorite ? 'fav' : ''}"><div class="card hover" data-action="open" data-id="${m.id}"><div class="card-body">
      <div class="row between start"><div style="min-width:0"><div class="strong">${m.title} ${m.favorite ? html`<span class="warning-text">${icon('star', 'sm')}</span>` : ''}</div>
        <div class="faint small">${isKey(m.date) ? fmtDayLong(m.date) : ''}${m.endDate && m.endDate !== m.date ? ` – ${fmtDate(m.endDate)}` : ''}${m.location ? ` · ${m.location}` : ''}</div></div>
        ${menu([{ action: 'edit', id: m.id, label: 'Edit', icon: 'edit' }, { action: 'fav', id: m.id, label: m.favorite ? 'Remove favourite' : 'Mark favourite', icon: 'star' }, { action: 'archive', id: m.id, label: m.archived ? 'Unarchive' : 'Archive', icon: 'archive' }, '-', { action: 'delete', id: m.id, label: 'Delete', icon: 'trash', danger: true }])}</div>
      <div class="tags mt-1"><span class="badge primary">${m.category || 'Moment'}</span>${m.mood ? html`<span class="badge pink">${m.mood}</span>` : ''}${m.archived ? html`<span class="badge">Archived</span>` : ''}${(m.tags || []).map((t) => html`<span class="tag">${t}</span>`)}</div>
      ${m.description ? html`<p class="mt-1 clamp-2 muted">${m.description}</p>` : ''}
      ${media.length ? html`<div class="memory-media">${media.slice(0, 6).map((f) => html`<div class="mm" data-action="media" data-mem="${m.id}" data-id="${f.id}" title="${f.name}">${f.thumb && /^data:image\/(webp|jpeg|png);base64,/.test(f.thumb) ? html`<img src="${f.thumb}" alt="">` : icon(f.kind === 'video' ? 'video' : f.kind === 'audio' ? 'music' : 'fileText')}</div>`)}${media.length > 6 ? html`<div class="mm small strong">+${media.length - 6}</div>` : ''}</div>` : ''}
    </div></div></div>`;
  }

  draw();
  ctx.watch(['memories', 'files'], draw);
  if (params.new) editMemory(null, { fileId: params.file && store.get('files', params.file) ? params.file : null });
  if (params.open && store.get('memories', params.open)) showMemory(params.open);
  if (params.new || params.open) ctx.setQuery({});
}

function liveFiles(m) {
  return ensureArray(m && m.attachments).map((id) => store.get('files', id)).filter((f) => f && !f.deletedAt && !f.vault);
}

export function editMemory(id, { fileId = null } = {}) {
  const m = id ? store.get('memories', id) : null;
  const att = m ? ensureArray(m.attachments) : fileId ? [fileId] : [];
  return formModal({
    title: m ? 'Edit memory' : 'New memory', size: 'lg', icon: 'heart', submitLabel: m ? 'Save changes' : 'Save memory',
    body: html`
      ${field({ label: 'Title', name: 'title', required: true, value: m ? m.title : '', placeholder: 'e.g. Graduation day', attrs: 'maxlength="200" autofocus' })}
      <div class="form-row three">${field({ label: 'Date', name: 'date', type: 'date', required: true, value: m ? m.date : todayKey() })}${field({ label: 'Until (optional)', name: 'endDate', type: 'date', value: m ? m.endDate || '' : '' })}${field({ label: 'Category', name: 'category', type: 'select', options: categories('memory'), value: m ? m.category : 'Moment' })}</div>
      <div class="form-row">${field({ label: 'Place', name: 'location', value: m ? m.location : '', attrs: 'maxlength="200"' })}${field({ label: 'People', name: 'people', value: m ? m.people : '', placeholder: 'Who was there', attrs: 'maxlength="300"' })}</div>
      ${field({ label: 'Story', name: 'description', type: 'textarea', rows: 5, value: m ? m.description : '', placeholder: 'What happened, how it felt, what you want to remember…', attrs: 'maxlength="20000"' })}
      <div class="form-row">${field({ label: 'Mood', name: 'mood', type: 'select', options: MOODS.map((x) => ({ value: x, label: x || '—' })), value: m ? m.mood || '' : '' })}${field({ label: 'Tags', name: 'tags', value: m ? (m.tags || []).join(', ') : '', hint: 'Separate tags with commas.' })}</div>
      ${attachmentField(att)}
      ${field({ label: 'Favourite', name: 'favorite', type: 'switch', value: m ? m.favorite : false })}`,
    onMount: (api) => wireAttachmentField(api.dlg),
    onSubmit: async (d) => {
      if (d.endDate && d.endDate < d.date) { toast('The end date is before the start date.', 'warning'); return false; }
      const data = {
        title: d.title.slice(0, 200), date: d.date, endDate: d.endDate || '', category: d.category, location: d.location.slice(0, 200), people: d.people.slice(0, 300),
        description: d.description.slice(0, 20000), mood: MOODS.includes(d.mood) ? d.mood : '', tags: parseTags(d.tags),
        attachments: d.attachments.split(',').filter(Boolean).slice(0, 100), favorite: Boolean(d.favorite)
      };
      if (m) { await store.update('memories', id, data); toast('Memory updated.', 'success'); }
      else { await store.create('memories', { ...data, archived: false }); toast('Memory saved to your timeline.', 'success'); }
    }
  }).done;
}

async function deleteMemory(id) {
  if (!(await confirmDialog({ title: 'Delete this memory?', message: 'It moves to the recycle bin. Attached files stay in your library.', confirmLabel: 'Move to bin', danger: true }))) return;
  await store.softDelete('memories', id);
  toast('Moved to the recycle bin.', 'success');
}

function showMemory(id) {
  const m = store.get('memories', id);
  if (!m) return;
  const media = liveFiles(m);
  const dlg = openModal({
    title: m.title, size: 'lg', icon: 'heart',
    body: html`<div class="tags mb-2"><span class="badge primary">${m.category || 'Moment'}</span>${m.mood ? html`<span class="badge pink">${m.mood}</span>` : ''}${m.favorite ? html`<span class="badge warning">${icon('star', 'sm')} Favourite</span>` : ''}${(m.tags || []).map((t) => html`<span class="tag">${t}</span>`)}</div>
      <div class="kv">
        <div class="k">When</div><div class="v">${isKey(m.date) ? fmtDayLong(m.date) : '—'}${m.endDate && m.endDate !== m.date ? ` – ${fmtDayLong(m.endDate)}` : ''}</div>
        ${m.location ? html`<div class="k">Place</div><div class="v">${m.location}</div>` : ''}
        ${m.people ? html`<div class="k">People</div><div class="v">${m.people}</div>` : ''}
      </div>
      ${m.description ? html`<div class="pre mt-2" style="line-height:1.6">${m.description}</div>` : ''}
      ${media.length ? html`<h4 class="mt-3 mb-1">Photos, videos & files</h4><div class="memory-media">${media.map((f) => html`<div class="mm" data-media="${f.id}" title="${f.name}">${f.thumb && /^data:image\/(webp|jpeg|png);base64,/.test(f.thumb) ? html`<img src="${f.thumb}" alt="">` : icon(f.kind === 'video' ? 'video' : f.kind === 'audio' ? 'music' : 'fileText')}</div>`)}</div>` : ''}`,
    footer: html`<div class="left"><button class="btn btn-sm" data-do="delete">${icon('trash', 'sm')} Delete</button></div>
      <button class="btn btn-sm" data-do="archive">${icon('archive', 'sm')} ${m.archived ? 'Unarchive' : 'Archive'}</button>
      <button class="btn btn-sm btn-primary" data-do="edit">${icon('edit', 'sm')} Edit</button>`
  });
  dlg.dlg.addEventListener('click', async (e) => {
    const mm = e.target.closest('[data-media]');
    if (mm) { openViewer(mm.dataset.media, { list: media.map((f) => f.id) }); return; }
    const b = e.target.closest('[data-do]');
    if (!b) return;
    try {
      if (b.dataset.do === 'edit') { dlg.close(); editMemory(id); }
      if (b.dataset.do === 'archive') { await store.update('memories', id, { archived: !m.archived }); dlg.close(); toast(m.archived ? 'Memory restored to the timeline.' : 'Memory archived.', 'success'); }
      if (b.dataset.do === 'delete') { dlg.close(); await deleteMemory(id); }
    } catch (err) { toastError(err); }
  });
}

export { attachmentChips, parseKey };
