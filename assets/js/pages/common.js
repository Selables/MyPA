// Shared module helpers: categories, statuses, the combined agenda, attachments and file chips.
import * as store from '../core/store.js';
import * as files from '../core/files.js';
import { html, raw, colorFor, formatBytes, matches, sortBy, esc } from '../core/utils.js';
import { icon } from '../core/icons.js';
import { badge, openModal, toast, toastError } from '../core/ui.js';
import { occurrences, fmtDate } from '../core/time.js';

export const DEFAULT_CATEGORIES = {
  schedule: ['Personal', 'Work', 'Health', 'Family', 'Education', 'Finance', 'Social', 'Travel', 'Other'],
  activity: ['Personal', 'Work', 'Study', 'Health', 'Home', 'Finance', 'Errands', 'Projects', 'Other'],
  meeting: ['Meeting', 'Appointment', 'Engagement', 'Call', 'Interview', 'Event', 'Other'],
  memory: ['Moment', 'Experience', 'Milestone', 'Event', 'Achievement', 'Travel', 'Family', 'Note', 'Historical record', 'Other'],
  contact: ['Family', 'Friend', 'Work', 'Business', 'Service provider', 'Emergency', 'Other']
};
export function categories(module) {
  const p = (store.profile() && store.profile().prefs) || {};
  const c = p.categories && Array.isArray(p.categories[module]) && p.categories[module].length ? p.categories[module] : DEFAULT_CATEGORIES[module];
  return c || [];
}

export const ACTIVITY_STATUSES = [
  { value: 'not_started', label: 'Not Started', tone: '' },
  { value: 'pending', label: 'Pending', tone: 'info' },
  { value: 'in_progress', label: 'In Progress', tone: 'primary' },
  { value: 'completed', label: 'Completed', tone: 'success' },
  { value: 'cancelled', label: 'Cancelled', tone: '' },
  { value: 'overdue', label: 'Overdue', tone: 'danger' }
];
export const STATUS_COLORS = { not_started: '#94a3b8', pending: '#0284c7', in_progress: '#4f46e5', completed: '#16a34a', cancelled: '#64748b', overdue: '#dc2626' };

/** Overdue is derived: an open activity whose deadline has passed. */
export function activityStatus(a, now = Date.now()) {
  if (a.status === 'completed' || a.status === 'cancelled') return a.status;
  if (a.deadline && a.deadline < now) return 'overdue';
  return a.status || 'not_started';
}
export function activityBadge(a) {
  const s = ACTIVITY_STATUSES.find((x) => x.value === activityStatus(a)) || ACTIVITY_STATUSES[0];
  return badge(s.label, s.tone, true);
}

export const MEETING_STATUSES = [
  { value: 'scheduled', label: 'Scheduled', tone: 'primary' },
  { value: 'completed', label: 'Completed', tone: 'success' },
  { value: 'cancelled', label: 'Cancelled', tone: '' },
  { value: 'postponed', label: 'Postponed', tone: 'warning' }
];
export function meetingBadge(m) {
  const s = MEETING_STATUSES.find((x) => x.value === m.status) || MEETING_STATUSES[0];
  return badge(s.label, s.tone, true);
}

export const eventColor = (ev) => ev.color || colorFor(ev.category || 'Other');

/** Schedule occurrences and meetings that overlap [from, to), sorted by start. */
export function agenda(from, to, { includeCancelled = false } = {}) {
  const out = [];
  for (const ev of store.all('schedules')) {
    if (!includeCancelled && ev.status === 'cancelled') continue;
    for (const o of occurrences(ev, from, to, 500)) {
      out.push({
        type: 'schedule', id: ev.id, title: ev.title, start: o.start, end: o.end, allDay: !!ev.allDay, key: o.key,
        category: ev.category, priority: ev.priority, location: ev.location, color: eventColor(ev),
        done: ev.status === 'completed' || (ev.doneDates || []).includes(o.key), recurring: !!(ev.recurrence && ev.recurrence.freq && ev.recurrence.freq !== 'none'), src: ev
      });
    }
  }
  for (const m of store.all('meetings')) {
    if (!m.start) continue;
    if (!includeCancelled && m.status === 'cancelled') continue;
    const end = m.end || m.start + 3600000;
    if (m.start < to && end > from) {
      out.push({ type: 'meeting', id: m.id, title: m.title, start: m.start, end, allDay: false, key: null, category: m.kind || 'Meeting', location: m.location, color: '#0d9488', done: m.status === 'completed', src: m });
    }
  }
  return out.sort((a, b) => a.start - b.start || (b.allDay ? 1 : 0) - (a.allDay ? 1 : 0));
}

/** Other schedule/meeting items that overlap [start, end), for conflict warnings. */
export function conflicts(start, end, { ignoreType = null, ignoreId = null } = {}) {
  if (!start || !end || end <= start) return [];
  return agenda(start, end).filter((x) => !x.allDay && !(x.type === ignoreType && x.id === ignoreId) && !x.done);
}

// ---------- files & attachments ----------
export function fileIcon(f, size = '') {
  const meta = files.KIND_META[f && f.kind] || files.KIND_META.other;
  if (f && f.thumb && /^data:image\/(webp|jpeg|png);base64,/.test(f.thumb)) return html`<span class="file-ico ${size}"><img src="${f.thumb}" alt=""></span>`;
  return html`<span class="file-ico tone-${meta.tone || 'info'}">${icon(meta.icon)}</span>`;
}

export function attachmentChips(ids = [], { removable = false } = {}) {
  const list = (ids || []).map((id) => store.get('files', id)).filter((f) => f && !f.deletedAt);
  if (!list.length) return removable ? html`<div class="faint small">No attachments yet.</div>` : '';
  return html`<div class="tags">${list.map((f) => html`<span class="tag" style="padding:4px 8px">
    <button type="button" class="btn btn-ghost btn-xs" style="padding:0;height:auto" data-action="open-file" data-id="${f.id}">${icon(files.KIND_META[f.kind] ? files.KIND_META[f.kind].icon : 'file', 'sm')} ${f.name}</button>
    ${removable ? html`<button type="button" data-remove-att="${f.id}" aria-label="Remove ${f.name}">${icon('x', 'sm')}</button>` : ''}</span>`)}</div>`;
}

/**
 * An attachments editor inside a form. Keeps the selected file ids in a hidden input called
 * `attachments` (comma-separated), with buttons to pick existing files or upload new ones.
 */
export function attachmentField(ids = []) {
  return html`<div class="field" data-att-field>
    <label>Attachments</label>
    <input type="hidden" name="attachments" value="${(ids || []).join(',')}">
    <div data-att-list>${attachmentChips(ids, { removable: true })}</div>
    <div class="row wrap gap-sm"><button type="button" class="btn btn-sm" data-att-pick>${icon('paperclip', 'sm')} Choose from my files</button>
      <label class="btn btn-sm">${icon('upload', 'sm')} Upload new<input type="file" multiple accept="${files.ACCEPT}" hidden data-att-upload></label></div>
  </div>`;
}

export function wireAttachmentField(root) {
  const box = root.querySelector('[data-att-field]');
  if (!box) return;
  const input = box.querySelector('input[name=attachments]');
  const get = () => input.value.split(',').filter(Boolean);
  const set = (ids) => {
    input.value = Array.from(new Set(ids)).join(',');
    box.querySelector('[data-att-list]').innerHTML = attachmentChips(get(), { removable: true }).s;
  };
  box.addEventListener('click', (e) => {
    const rm = e.target.closest('[data-remove-att]');
    if (rm) { e.preventDefault(); set(get().filter((x) => x !== rm.dataset.removeAtt)); }
    const op = e.target.closest('[data-action="open-file"]');
    if (op) { e.preventDefault(); e.stopPropagation(); import('./viewer.js').then((v) => v.openViewer(op.dataset.id)); }
  });
  box.querySelector('[data-att-pick]').onclick = async () => {
    const picked = await pickFiles({ selected: get() });
    if (picked) set(picked);
  };
  box.querySelector('[data-att-upload]').onchange = async (e) => {
    const list = Array.from(e.target.files || []);
    e.target.value = '';
    if (!list.length) return;
    toast(`Uploading ${list.length} file(s)…`, 'info');
    const { ids, failed } = await files.enqueueUploads(list);
    if (ids.length) set([...get(), ...ids]);
    if (failed.length) toast(failed.map((f) => f.error).join(' '), 'error', 8000);
  };
}

/** Modal to choose existing (non-vault) files. Resolves with the selected ids, or null. */
export function pickFiles({ selected = [], kinds = null, title = 'Choose files' } = {}) {
  const chosen = new Set(selected);
  const m = openModal({
    title, size: 'lg', icon: 'paperclip',
    body: html`<div class="input-icon mb-2">${icon('search')}<input class="input" placeholder="Search your files" data-q></div><div data-list style="max-height:52vh;overflow:auto"></div>`,
    footer: html`<span class="faint small" data-count style="margin-right:auto"></span><button class="btn" data-close>Cancel</button><button class="btn btn-primary" data-ok>Attach selected</button>`,
    onMount: (api) => {
      const draw = () => {
        const q = api.body.querySelector('[data-q]').value;
        const list = sortBy(store.all('files').filter((f) => !f.vault && f.status === 'ready' && (!kinds || kinds.includes(f.kind)) && matches(q, f.name, f.tags)), 'createdAt', -1);
        api.body.querySelector('[data-list]').innerHTML = (list.length ? html`<div class="list">${list.map((f) => html`<label class="list-item clickable">
            <input type="checkbox" value="${f.id}" ${chosen.has(f.id) ? raw('checked') : ''} style="width:17px;height:17px;accent-color:var(--primary)">
            ${fileIcon(f)}<div class="main-text"><div class="title truncate">${f.name}</div><div class="meta">${formatBytes(f.size)} · ${fmtDate(f.createdAt)}</div></div></label>`)}</div>`
          : html`<div class="empty sm"><div class="empty-icon">${icon('folder')}</div><h3>No files found</h3><p class="small">Upload files in Documents or Media Library, or use "Upload new".</p></div>`).s;
        api.dlg.querySelector('[data-count]').textContent = `${chosen.size} selected`;
      };
      api.body.addEventListener('change', (e) => {
        if (e.target.type === 'checkbox') { e.target.checked ? chosen.add(e.target.value) : chosen.delete(e.target.value); api.dlg.querySelector('[data-count]').textContent = `${chosen.size} selected`; }
      });
      api.body.querySelector('[data-q]').addEventListener('input', draw);
      api.dlg.querySelector('[data-ok]').onclick = () => api.close(Array.from(chosen));
      draw();
    }
  });
  return m.done;
}

export function reminderOptions() {
  return [
    { value: '0', label: 'At start time' }, { value: '5', label: '5 minutes before' }, { value: '10', label: '10 minutes before' },
    { value: '15', label: '15 minutes before' }, { value: '30', label: '30 minutes before' }, { value: '60', label: '1 hour before' },
    { value: '120', label: '2 hours before' }, { value: '1440', label: '1 day before' }, { value: '2880', label: '2 days before' }, { value: '10080', label: '1 week before' }
  ];
}

export function reminderChecks(selected = []) {
  const sel = (selected || []).map(String);
  return html`<div class="field"><label>Reminders</label><div class="row wrap" style="gap:8px 16px">
    ${reminderOptions().map((o) => html`<label class="check small"><input type="checkbox" name="reminders[]" value="${o.value}" ${sel.includes(o.value) ? raw('checked') : ''}>${o.label}</label>`)}
  </div></div>`;
}

export function openFileAction(el) {
  return import('./viewer.js').then((v) => v.openViewer(el.dataset.id));
}

export function ensureArray(v) { return Array.isArray(v) ? v : v ? [v] : []; }

export function confirmOverlap(list) {
  if (!list.length) return Promise.resolve(true);
  return new Promise((resolve) => {
    const m = openModal({
      title: 'Scheduling conflict', size: 'sm', icon: 'alert',
      body: html`<p class="muted">This time overlaps with:</p><div class="list mt-1">${list.slice(0, 6).map((x) => html`<div class="list-item" style="padding:8px 0"><span class="color-dot" style="background:${x.color}"></span><div class="main-text"><div class="title">${x.title}</div><div class="meta">${x.type === 'meeting' ? 'Meeting' : 'Schedule'} · ${fmtDate(x.start)}</div></div></div>`)}</div>`,
      footer: html`<button class="btn" data-close>Go back</button><button class="btn btn-primary" data-ok>Save anyway</button>`,
      onMount: (api) => { api.dlg.querySelector('[data-ok]').onclick = () => api.close(true); }
    });
    m.done.then((v) => resolve(v === true));
  });
}

export { esc, toastError };
