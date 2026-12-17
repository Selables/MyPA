// Activity management: list and board views, progress tracking, history, archive and analytics.
import * as store from '../core/store.js';
import { html, raw, mount, sortBy, matches, pct } from '../core/utils.js';
import { icon } from '../core/icons.js';
import { formModal, field, openModal, confirmDialog, toast, toastError, segmented, badge, priorityBadge, PRIORITIES, emptyState, progressBar, menu } from '../core/ui.js';
import { fmtDate, fmtTime, fmtDateTime, fmtRelative, combineDateTime, toInputDate, toInputTime, todayKey, isKey, startOfDay } from '../core/time.js';
import { categories, ACTIVITY_STATUSES, STATUS_COLORS, activityStatus, activityBadge, attachmentField, wireAttachmentField, attachmentChips, openFileAction } from './common.js';

const EDITABLE_STATUSES = ACTIVITY_STATUSES.filter((s) => s.value !== 'overdue');
const PRIORITY_RANK = { urgent: 0, high: 1, medium: 2, low: 3 };

export async function render(ctx) {
  const { root, params } = ctx;
  const ui = { q: '', status: '', priority: '', category: '', sort: 'deadline', view: params.view === 'board' ? 'board' : 'list', archived: false };

  mount(root, html`
    <div class="page-header">
      <div><h1>My Activities</h1><div class="sub">Track responsibilities, deadlines and progress.</div></div>
      <div class="page-actions"><button class="btn btn-primary" data-action="new">${icon('plus')} New activity</button></div>
    </div>
    <div class="grid cols-4 mb-3" data-stats></div>
    <div class="toolbar">
      <div class="input-icon">${icon('search')}<input class="input" placeholder="Search activities" data-q aria-label="Search activities"></div>
      <select class="select sm" style="width:auto" data-f="status" aria-label="Status"><option value="">All statuses</option>${ACTIVITY_STATUSES.map((s) => html`<option value="${s.value}">${s.label}</option>`)}</select>
      <select class="select sm" style="width:auto" data-f="priority" aria-label="Priority"><option value="">All priorities</option>${PRIORITIES.map((p) => html`<option value="${p.value}">${p.label}</option>`)}</select>
      <select class="select sm" style="width:auto" data-f="category" aria-label="Category"><option value="">All categories</option>${categories('activity').map((c) => html`<option>${c}</option>`)}</select>
      <select class="select sm" style="width:auto" data-f="sort" aria-label="Sort"><option value="deadline">Sort: deadline</option><option value="priority">Sort: priority</option><option value="created">Sort: newest</option><option value="title">Sort: title</option><option value="progress">Sort: progress</option></select>
      <label class="check small"><input type="checkbox" data-archived> Show archived</label>
      <div class="grow"></div>
      <div data-views></div>
    </div>
    <div data-list></div>`);

  const listEl = root.querySelector('[data-list]');
  root.querySelector('[data-q]').addEventListener('input', (e) => { ui.q = e.target.value; draw(); });
  root.querySelectorAll('[data-f]').forEach((s) => s.addEventListener('change', (e) => { ui[e.target.dataset.f] = e.target.value; draw(); }));
  root.querySelector('[data-archived]').addEventListener('change', (e) => { ui.archived = e.target.checked; draw(); });
  root.addEventListener('click', (e) => { const s = e.target.closest('[data-seg="view"]'); if (s) { ui.view = s.dataset.value; draw(); } });

  function filtered() {
    const now = Date.now();
    let list = store.all('activities').filter((a) => (ui.archived ? a.archived : !a.archived));
    list = list.filter((a) => (!ui.status || activityStatus(a, now) === ui.status) && (!ui.priority || a.priority === ui.priority) && (!ui.category || a.category === ui.category) && matches(ui.q, a.title, a.description, a.notes, a.category));
    if (ui.sort === 'deadline') list = sortBy(list, (a) => a.deadline || Infinity);
    else if (ui.sort === 'priority') list = sortBy(list, (a) => PRIORITY_RANK[a.priority] ?? 9);
    else if (ui.sort === 'created') list = sortBy(list, 'createdAt', -1);
    else if (ui.sort === 'progress') list = sortBy(list, (a) => a.progress || 0, -1);
    else list = sortBy(list, 'title');
    return list;
  }

  function drawStats() {
    const now = Date.now();
    const acts = store.all('activities').filter((a) => !a.archived);
    const count = (s) => acts.filter((a) => activityStatus(a, now) === s).length;
    const done = count('completed');
    const total = acts.filter((a) => a.status !== 'cancelled').length;
    mount(root.querySelector('[data-stats]'), html`
      <div class="card stat"><div class="stat-icon tone-info">${icon('target')}</div><div><div class="stat-value">${count('not_started') + count('pending')}</div><div class="stat-label">Not started / pending</div></div></div>
      <div class="card stat"><div class="stat-icon tone-primary">${icon('activity')}</div><div><div class="stat-value">${count('in_progress')}</div><div class="stat-label">In progress</div></div></div>
      <div class="card stat"><div class="stat-icon tone-danger">${icon('alert')}</div><div><div class="stat-value">${count('overdue')}</div><div class="stat-label">Overdue</div></div></div>
      <div class="card stat"><div class="stat-icon tone-success">${icon('checkCircle')}</div><div class="grow"><div class="stat-value">${pct(done, total)}%</div><div class="stat-label">Completion rate (${done}/${total})</div></div></div>`);
  }

  function draw() {
    drawStats();
    mount(root.querySelector('[data-views]'), segmented('view', [{ value: 'list', label: 'List', icon: 'list' }, { value: 'board', label: 'Board', icon: 'kanban' }], ui.view));
    const list = filtered();
    if (!list.length) {
      mount(listEl, emptyState({ icon: 'checkSquare', title: store.all('activities').length ? 'No activities match your filters' : 'No activities yet', text: 'Create activities to track tasks, responsibilities and goals with deadlines and progress.', action: html`<button class="btn btn-primary" data-action="new">${icon('plus')} New activity</button>` }));
      return;
    }
    if (ui.view === 'board') {
      const cols = ['not_started', 'pending', 'in_progress', 'overdue', 'completed'];
      mount(listEl, html`<div class="kanban">${cols.map((c) => {
        const items = list.filter((a) => activityStatus(a) === c);
        const meta = ACTIVITY_STATUSES.find((s) => s.value === c);
        return html`<div class="kcol" data-drop="${c}"><div class="kcol-head"><span class="row gap-sm"><span class="color-dot" style="background:${STATUS_COLORS[c]}"></span>${meta.label}</span><span class="badge">${items.length}</span></div>
          ${items.map((a) => html`<div class="kcard" draggable="true" data-drag="${a.id}" data-action="open" data-id="${a.id}">
            <div class="k-title">${a.title}</div>${progressBar(a.progress || 0, c === 'overdue' ? 'danger' : c === 'completed' ? 'success' : '', true)}
            <div class="k-meta">${priorityBadge(a.priority)}${a.deadline ? html`<span>${icon('flag', 'sm')} ${fmtDate(a.deadline)}</span>` : ''}${a.category ? html`<span class="tag">${a.category}</span>` : ''}</div></div>`)}
          ${c === 'overdue' ? html`<div class="faint xsmall" style="padding:4px">Open activities past their deadline appear here automatically.</div>` : ''}</div>`;
      })}</div>`);
      wireDnD();
      return;
    }
    mount(listEl, html`<div class="table-wrap"><table class="table">
      <thead><tr><th>Activity</th><th>Status</th><th class="hide-sm">Priority</th><th>Deadline</th><th class="hide-sm" style="width:160px">Progress</th><th></th></tr></thead>
      <tbody>${list.map((a) => html`<tr class="clickable" data-action="open" data-id="${a.id}">
        <td><div class="strong">${a.title}</div><div class="faint small">${a.category || 'Uncategorised'}${(a.attachments || []).length ? html` · ${icon('paperclip', 'sm')} ${a.attachments.length}` : ''}</div></td>
        <td>${activityBadge(a)}</td>
        <td class="hide-sm">${priorityBadge(a.priority)}</td>
        <td>${a.deadline ? html`<div>${fmtDate(a.deadline)}</div><div class="faint xsmall">${fmtRelative(a.deadline)}</div>` : html`<span class="faint">—</span>`}</td>
        <td class="hide-sm"><div class="row">${progressBar(a.progress || 0, activityStatus(a) === 'overdue' ? 'danger' : activityStatus(a) === 'completed' ? 'success' : '', true)}<span class="small strong" style="width:38px;text-align:right">${a.progress || 0}%</span></div></td>
        <td class="actions">${menu([
          { action: 'edit', id: a.id, label: 'Edit', icon: 'edit' },
          a.status !== 'completed' ? { action: 'complete', id: a.id, label: 'Mark completed', icon: 'checkCircle' } : { action: 'reopen', id: a.id, label: 'Reopen', icon: 'restore' },
          { action: 'archive', id: a.id, label: a.archived ? 'Unarchive' : 'Archive', icon: 'archive' },
          '-', { action: 'delete', id: a.id, label: 'Delete', icon: 'trash', danger: true }
        ])}</td></tr>`)}</tbody></table></div>`);
  }

  function wireDnD() {
    listEl.querySelectorAll('[data-drag]').forEach((c) => c.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/plain', c.dataset.drag); e.dataTransfer.effectAllowed = 'move'; }));
    listEl.querySelectorAll('[data-drop]').forEach((col) => {
      col.addEventListener('dragover', (e) => { e.preventDefault(); col.style.outline = '2px dashed var(--primary)'; });
      col.addEventListener('dragleave', () => { col.style.outline = ''; });
      col.addEventListener('drop', async (e) => {
        e.preventDefault(); col.style.outline = '';
        const id = e.dataTransfer.getData('text/plain');
        const target = col.dataset.drop;
        if (!id || target === 'overdue') { if (target === 'overdue') toast('Overdue is set automatically from the deadline.', 'info'); return; }
        try { await setStatus(id, target); } catch (err) { toastError(err); }
      });
    });
  }

  ctx.actions({
    new: () => editActivity(null),
    open: (el, e) => { if (e.target.closest('.menu-wrap')) return; showActivity(el.dataset.id); },
    edit: (el) => editActivity(el.dataset.id),
    complete: (el) => setStatus(el.dataset.id, 'completed'),
    reopen: (el) => setStatus(el.dataset.id, 'in_progress'),
    archive: async (el) => { const a = store.get('activities', el.dataset.id); await store.update('activities', a.id, { archived: !a.archived }); toast(a.archived ? 'Activity restored from archive.' : 'Activity archived.', 'success'); },
    delete: (el) => deleteActivity(el.dataset.id),
    'open-file': openFileAction
  });

  draw();
  ctx.watch(['activities', 'profile'], draw);
  const tick = setInterval(draw, 60000); // overdue status changes with time
  ctx.onCleanup(() => clearInterval(tick));
  if (params.new) editActivity(null);
  if (params.open && store.get('activities', params.open)) showActivity(params.open);
}

function historyEntry(status, progress, note = '') {
  return { at: Date.now(), status, progress, ...(note ? { note } : {}) };
}

export async function setStatus(id, status) {
  const a = store.get('activities', id);
  const patch = { status };
  if (status === 'completed') { patch.progress = 100; patch.completedAt = Date.now(); }
  else { patch.completedAt = null; if (a.status === 'completed' && (a.progress || 0) === 100) patch.progress = 90; }
  patch.history = [...(a.history || []), historyEntry(status, patch.progress ?? a.progress ?? 0)].slice(-60);
  await store.update('activities', id, patch);
  toast(`Status set to ${ACTIVITY_STATUSES.find((s) => s.value === status).label}.`, 'success');
}

async function deleteActivity(id) {
  if (!(await confirmDialog({ title: 'Delete this activity?', message: 'It will move to the recycle bin, where you can restore it.', confirmLabel: 'Delete', danger: true }))) return;
  await store.softDelete('activities', id);
  toast('Moved to the recycle bin.', 'success');
}

export function editActivity(id) {
  const a = id ? store.get('activities', id) : null;
  return formModal({
    title: a ? 'Edit activity' : 'New activity', size: 'lg', icon: 'checkSquare', submitLabel: a ? 'Save changes' : 'Create activity',
    body: html`
      ${field({ label: 'Title', name: 'title', required: true, value: a ? a.title : '', attrs: 'maxlength="200" autofocus', placeholder: 'What needs to be done?' })}
      ${field({ label: 'Description', name: 'description', type: 'textarea', rows: 3, value: a ? a.description : '', attrs: 'maxlength="5000"' })}
      <div class="form-row three">
        ${field({ label: 'Category', name: 'category', type: 'select', options: categories('activity'), value: a ? a.category : categories('activity')[0] })}
        ${field({ label: 'Priority', name: 'priority', type: 'select', options: PRIORITIES.map((p) => ({ value: p.value, label: p.label })), value: a ? a.priority : 'medium' })}
        ${field({ label: 'Status', name: 'status', type: 'select', options: EDITABLE_STATUSES.map((s) => ({ value: s.value, label: s.label })), value: a ? a.status : 'not_started' })}
      </div>
      <div class="form-row three">
        ${field({ label: 'Start date', name: 'startDate', type: 'date', value: a && a.startDate ? a.startDate : todayKey() })}
        ${field({ label: 'Deadline date', name: 'deadlineDate', type: 'date', value: a && a.deadline ? toInputDate(a.deadline) : '' })}
        ${field({ label: 'Deadline time', name: 'deadlineTime', type: 'time', value: a && a.deadline ? toInputTime(a.deadline) : '17:00' })}
      </div>
      <div class="field"><label>Progress: <b data-pv>${a ? a.progress || 0 : 0}%</b></label><input type="range" name="progress" min="0" max="100" step="5" value="${a ? a.progress || 0 : 0}"></div>
      ${field({ label: 'Notes', name: 'notes', type: 'textarea', rows: 3, value: a ? a.notes : '', attrs: 'maxlength="10000"' })}
      ${attachmentField(a ? a.attachments : [])}`,
    onMount: (api) => {
      const f = api.form;
      f.progress.addEventListener('input', () => { api.dlg.querySelector('[data-pv]').textContent = f.progress.value + '%'; });
      f.status.addEventListener('change', () => { if (f.status.value === 'completed') { f.progress.value = 100; api.dlg.querySelector('[data-pv]').textContent = '100%'; } });
      wireAttachmentField(api.dlg);
    },
    onSubmit: async (d) => {
      const deadline = d.deadlineDate ? combineDateTime(d.deadlineDate, d.deadlineTime || '17:00') : null;
      if (deadline && d.startDate && isKey(d.startDate) && deadline < startOfDay(d.startDate)) throw Object.assign(new Error('order'), { userMessage: 'The deadline cannot be before the start date.' });
      let progress = Math.max(0, Math.min(100, parseInt(d.progress, 10) || 0));
      let status = d.status;
      if (progress === 100 && status !== 'cancelled') status = 'completed';
      if (status === 'completed') progress = 100;
      const data = {
        title: d.title.slice(0, 200), description: d.description.slice(0, 5000), category: d.category, priority: d.priority,
        status, progress, startDate: isKey(d.startDate) ? d.startDate : null, deadline, notes: d.notes.slice(0, 10000),
        attachments: (d.attachments || '').split(',').filter(Boolean)
      };
      if (a) {
        if (a.status !== status || (a.progress || 0) !== progress) data.history = [...(a.history || []), historyEntry(status, progress)].slice(-60);
        data.completedAt = status === 'completed' ? a.completedAt || Date.now() : null;
        await store.update('activities', id, data);
        toast('Activity updated.', 'success');
      } else {
        await store.create('activities', { ...data, archived: false, completedAt: status === 'completed' ? Date.now() : null, history: [historyEntry(status, progress, 'Created')] });
        toast('Activity created.', 'success');
      }
    }
  });
}

export function showActivity(id) {
  const a = store.get('activities', id);
  if (!a) { toast('That activity no longer exists.', 'warning'); return; }
  const st = activityStatus(a);
  const m = openModal({
    title: a.title, size: 'lg', icon: 'checkSquare',
    body: html`
      <div class="row wrap gap-sm mb-2">${activityBadge(a)}${priorityBadge(a.priority)}${a.category ? badge(a.category, 'primary') : ''}${a.archived ? badge('Archived', '') : ''}</div>
      <div class="card pad mb-2" style="background:var(--surface-2)">
        <div class="row between mb-1"><b>Progress</b><b data-pv>${a.progress || 0}%</b></div>
        <input type="range" min="0" max="100" step="5" value="${a.progress || 0}" data-progress aria-label="Progress">
        <div class="row wrap gap-sm mt-2">${EDITABLE_STATUSES.map((s) => html`<button class="btn btn-xs ${a.status === s.value ? 'btn-primary' : ''}" data-status="${s.value}">${s.label}</button>`)}</div>
      </div>
      <div class="kv">
        ${a.description ? html`<div class="k">Description</div><div class="v">${a.description}</div>` : ''}
        <div class="k">Start date</div><div class="v">${a.startDate ? fmtDate(a.startDate) : '—'}</div>
        <div class="k">Deadline</div><div class="v">${a.deadline ? html`${fmtDateTime(a.deadline)} <span class="${st === 'overdue' ? 'danger-text' : 'faint'}">(${fmtRelative(a.deadline)})</span>` : '—'}</div>
        ${a.completedAt ? html`<div class="k">Completed</div><div class="v">${fmtDateTime(a.completedAt)}</div>` : ''}
        ${a.notes ? html`<div class="k">Notes</div><div class="v">${a.notes}</div>` : ''}
        ${(a.attachments || []).length ? html`<div class="k">Attachments</div><div class="v">${attachmentChips(a.attachments)}</div>` : ''}
      </div>
      <h4 class="mt-3 mb-1">History</h4>
      <div class="list">${(a.history || []).slice().reverse().map((h) => html`<div class="list-item" style="padding:7px 0"><span class="color-dot" style="background:${STATUS_COLORS[h.status] || '#94a3b8'}"></span>
        <div class="main-text"><span class="strong">${(ACTIVITY_STATUSES.find((s) => s.value === h.status) || {}).label || h.status}</span> · ${h.progress}%${h.note ? ` · ${h.note}` : ''}</div><span class="faint small">${fmtDateTime(h.at)}</span></div>`)}
        ${(a.history || []).length ? '' : html`<div class="faint small">No changes recorded yet.</div>`}</div>`,
    footer: html`<div class="left"><button class="btn btn-sm" data-do="delete">${icon('trash', 'sm')} Delete</button><button class="btn btn-sm" data-do="archive">${icon('archive', 'sm')} ${a.archived ? 'Unarchive' : 'Archive'}</button></div>
      <button class="btn btn-sm" data-do="edit">${icon('edit', 'sm')} Edit</button><button class="btn btn-sm btn-primary" data-do="close">Done</button>`
  });
  const range = m.dlg.querySelector('[data-progress]');
  range.addEventListener('input', () => { m.dlg.querySelector('[data-pv]').textContent = range.value + '%'; });
  range.addEventListener('change', async () => {
    const progress = parseInt(range.value, 10);
    const cur = store.get('activities', id);
    const status = progress === 100 ? 'completed' : cur.status === 'completed' ? 'in_progress' : cur.status === 'not_started' && progress > 0 ? 'in_progress' : cur.status;
    try {
      await store.update('activities', id, { progress, status, completedAt: status === 'completed' ? Date.now() : null, history: [...(cur.history || []), historyEntry(status, progress)].slice(-60) });
      toast(`Progress updated to ${progress}%.`, 'success');
    } catch (e) { toastError(e); }
  });
  m.dlg.addEventListener('click', async (e) => {
    const s = e.target.closest('[data-status]');
    const d = e.target.closest('[data-do]');
    const f = e.target.closest('[data-action="open-file"]');
    try {
      if (f) { openFileAction(f); return; }
      if (s) { await setStatus(id, s.dataset.status); m.close(); showActivity(id); return; }
      if (!d) return;
      if (d.dataset.do === 'edit') { m.close(); editActivity(id); }
      else if (d.dataset.do === 'close') m.close();
      else if (d.dataset.do === 'archive') { await store.update('activities', id, { archived: !a.archived }); toast(a.archived ? 'Unarchived.' : 'Archived.', 'success'); m.close(); }
      else if (d.dataset.do === 'delete') { m.close(); await deleteActivity(id); }
    } catch (err) { toastError(err); }
  });
}

export { fmtTime, raw };
