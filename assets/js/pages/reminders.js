// Reminders: custom and important-date reminders (one-off or repeating, with snooze), plus
// the combined list of everything that will remind you in the coming days.
import * as store from '../core/store.js';
import * as engine from '../core/reminders.js';
import { html, mount, sortBy, matches } from '../core/utils.js';
import { icon } from '../core/icons.js';
import { formModal, field, toast, emptyState, menu, confirmDialog, badge } from '../core/ui.js';
import { fmtDate, fmtTime, fmtDateTime, fmtRelative, toInputDateTime, fromInputDateTime, nextOccurrence, dayKey, fmtDayLong, startOfDay, addDays, todayKey, combineDateTime, HOUR, MIN } from '../core/time.js';
import { groupBy } from '../core/utils.js';

const REPEAT = [{ value: 'none', label: 'Does not repeat' }, { value: 'daily', label: 'Every day' }, { value: 'weekly', label: 'Every week' }, { value: 'monthly', label: 'Every month' }, { value: 'yearly', label: 'Every year (birthdays, anniversaries)' }];
const KINDS = [{ value: 'custom', label: 'Reminder' }, { value: 'important', label: 'Important date' }];

export async function render(ctx) {
  const { root, params } = ctx;
  const ui = { tab: ['upcoming', 'mine', 'done'].includes(params.tab) ? params.tab : 'upcoming', days: 14, q: '' };

  mount(root, html`
    <div class="page-header">
      <div><h1>Reminders</h1><div class="sub">Custom reminders and important dates, plus everything else that will remind you soon.</div></div>
      <div class="page-actions"><a class="btn" href="#/settings?tab=notifications">${icon('settings')} Notification settings</a><button class="btn btn-primary" data-action="new">${icon('plus')} New reminder</button></div>
    </div>
    <div data-perm></div>
    <div class="tabs" data-tabs>
      <button type="button" data-tab="upcoming">${icon('calendarClock', 'sm')} Coming up</button>
      <button type="button" data-tab="mine">${icon('alarm', 'sm')} My reminders <span class="n" data-n-mine></span></button>
      <button type="button" data-tab="done">${icon('checkCircle', 'sm')} Completed</button>
    </div>
    <div data-body></div>`);

  const body = root.querySelector('[data-body]');
  root.querySelector('[data-tabs]').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tab]');
    if (!b) return;
    ui.tab = b.dataset.tab;
    ctx.setQuery({ tab: ui.tab });
    draw();
  });

  ctx.actions({
    new: () => editReminder(null),
    open: (el, e) => { if (e.target.closest('.menu-wrap')) return; editReminder(el.dataset.id); },
    edit: (el) => editReminder(el.dataset.id),
    done: (el) => completeReminder(el.dataset.id),
    reopen: async (el) => { await store.update('reminders', el.dataset.id, { status: 'active', snoozedUntil: null }); toast('Reminder reactivated.', 'success'); },
    snooze: (el) => snooze(el.dataset.id, Number(el.dataset.min)),
    delete: async (el) => {
      if (!(await confirmDialog({ title: 'Delete this reminder?', message: 'It moves to the recycle bin.', confirmLabel: 'Delete', danger: true }))) return;
      await store.softDelete('reminders', el.dataset.id);
      toast('Moved to the recycle bin.', 'success');
    },
    go: (el) => ctx.navigate(el.dataset.link),
    perm: async () => {
      const r = await engine.requestBrowserPermission();
      toast(r === 'granted' ? 'Browser notifications are on for this device.' : 'Browser notifications were not allowed. You can change this in your browser settings.', r === 'granted' ? 'success' : 'warning');
      drawPerm();
    },
    range: (el) => { ui.days = Number(el.dataset.days); draw(); }
  });

  function drawPerm() {
    const p = engine.browserPermission();
    const el = root.querySelector('[data-perm]');
    if (p === 'granted' || p === 'unsupported') {
      mount(el, html`<div class="banner info">${icon('info')}<div class="grow small">Reminders are checked while MY P.A. is open in a tab on any of your devices (the free hosting plan has no server-side scheduler). Anything that came due while it was closed appears as <b>missed</b> the next time you open it, for up to 48 hours.</div></div>`);
    } else {
      mount(el, html`<div class="banner warning">${icon('bell')}<div class="grow small">${p === 'denied' ? 'Browser notifications are blocked for this site. Reminders still appear inside MY P.A.; to get pop-up alerts, allow notifications in your browser’s site settings.' : 'Turn on browser notifications to get pop-up alerts on this device while MY P.A. is open.'}</div>${p === 'default' ? html`<button class="btn btn-sm btn-primary" data-action="perm">Turn on</button>` : ''}</div>`);
    }
  }

  function drawUpcoming() {
    const now = Date.now();
    const list = engine.collect(now, now + ui.days * 86400000);
    const groups = groupBy(list, (x) => dayKey(x.at));
    mount(body, html`<div class="toolbar"><span class="faint small">Showing the next</span>
        ${[7, 14, 30].map((d) => html`<button class="btn btn-sm ${ui.days === d ? 'btn-soft' : ''}" data-action="range" data-days="${d}">${d} days</button>`)}</div>
      ${list.length ? Array.from(groups.entries()).map(([k, items]) => html`<div class="section-title"><h3>${k === todayKey() ? 'Today' : k === addDays(todayKey(), 1) ? 'Tomorrow' : fmtDayLong(k)}</h3></div>
        <div class="card"><div class="list">${items.map((x) => { const t = engine.TYPES[x.type] || engine.TYPES.system; return html`<div class="list-item clickable" data-action="go" data-link="${x.link}">
          <div class="time-col">${fmtTime(x.at)}</div><div class="stat-icon ${t.tone}" style="width:34px;height:34px">${icon(t.icon, 'sm')}</div>
          <div class="main-text"><div class="title truncate">${x.title}</div><div class="meta">${t.label} · ${x.body}</div></div></div>`; })}</div></div>`)
        : emptyState({ icon: 'calendarClock', title: 'Nothing coming up', text: `No reminders in the next ${ui.days} days. Add reminders to schedule items and meetings, set activity deadlines, or create a custom reminder.`, action: html`<button class="btn btn-primary" data-action="new">${icon('plus')} New reminder</button>` })}`);
  }

  function reminderMenu(r) {
    return menu([
      { action: 'edit', id: r.id, label: 'Edit', icon: 'edit' },
      r.status === 'done' ? { action: 'reopen', id: r.id, label: 'Reactivate', icon: 'refresh' } : { action: 'done', id: r.id, label: r.repeat && r.repeat !== 'none' ? 'Done — move to next' : 'Mark as done', icon: 'check' },
      r.status !== 'done' ? { action: 'snooze', id: r.id, label: 'Snooze 10 minutes', icon: 'clock', extra: 'data-min="10"' } : null,
      r.status !== 'done' ? { action: 'snooze', id: r.id, label: 'Snooze 1 hour', icon: 'clock', extra: 'data-min="60"' } : null,
      r.status !== 'done' ? { action: 'snooze', id: r.id, label: 'Snooze until tomorrow 9:00', icon: 'clock', extra: 'data-min="-1"' } : null,
      '-', { action: 'delete', id: r.id, label: 'Delete', icon: 'trash', danger: true }
    ]);
  }

  function drawMine(done) {
    const all = store.all('reminders');
    root.querySelector('[data-n-mine]').textContent = all.filter((r) => r.status !== 'done').length;
    const list = sortBy(all.filter((r) => (done ? r.status === 'done' : r.status !== 'done') && matches(ui.q, r.title, r.notes)), (r) => r.dueAt || 0, done ? -1 : 1);
    const now = Date.now();
    mount(body, html`<div class="toolbar"><div class="input-icon">${icon('search')}<input class="input" placeholder="Search reminders…" data-q value="${ui.q}" aria-label="Search reminders"></div></div>
      ${list.length ? html`<div class="card"><div class="list">${list.map((r) => { const next = upcomingAt(r); const overdue = r.status !== 'done' && next && next < now; return html`<div class="list-item clickable" data-action="open" data-id="${r.id}">
          <div class="stat-icon ${r.type === 'important' ? 'tone-warning' : 'tone-violet'}" style="width:34px;height:34px">${icon(r.type === 'important' ? 'star' : 'alarm', 'sm')}</div>
          <div class="main-text"><div class="title truncate">${r.title}</div>
            <div class="meta">${next ? fmtDateTime(next) : 'No date'} ${r.repeat && r.repeat !== 'none' ? html`· ${icon('repeat', 'sm')} ${REPEAT.find((x) => x.value === r.repeat).label.toLowerCase()}` : ''}
              ${r.snoozedUntil && r.snoozedUntil > now ? badge(`Snoozed until ${fmtTime(r.snoozedUntil)}`, 'info') : ''}${overdue ? badge('Past due', 'danger') : ''}${r.status === 'done' ? badge('Done', 'success') : ''}</div>
            ${r.notes ? html`<div class="small muted clamp-2">${r.notes}</div>` : ''}</div>
          ${r.status !== 'done' ? html`<button class="btn btn-xs" data-action="done" data-id="${r.id}">${icon('check', 'sm')} Done</button>` : ''}${reminderMenu(r)}</div>`; })}</div></div>`
        : emptyState({ icon: done ? 'checkCircle' : 'alarm', title: done ? 'No completed reminders' : 'No reminders yet', text: done ? 'Reminders you mark as done appear here.' : 'Create reminders for anything — bills, calls, birthdays, renewals — once or on a repeating schedule.', action: done ? '' : html`<button class="btn btn-primary" data-action="new">${icon('plus')} New reminder</button>` })}`);
    const q = body.querySelector('[data-q]');
    q.addEventListener('input', () => { ui.q = q.value; const pos = q.selectionStart; drawMine(done); const nq = body.querySelector('[data-q]'); nq.focus(); nq.setSelectionRange(pos, pos); });
  }

  function draw() {
    root.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('active', b.dataset.tab === ui.tab));
    root.querySelector('[data-n-mine]').textContent = store.all('reminders').filter((r) => r.status !== 'done').length;
    drawPerm();
    if (ui.tab === 'upcoming') drawUpcoming();
    else drawMine(ui.tab === 'done');
  }

  draw();
  ctx.watch(['reminders', 'schedules', 'meetings', 'activities', 'birthdays', 'profile'], draw);
  if (params.new) editReminder(null);
  if (params.open && store.get('reminders', params.open)) editReminder(params.open);
  if (params.new || params.open) ctx.setQuery({ tab: ui.tab });
}

function upcomingAt(r) {
  if (!r.dueAt) return null;
  if (r.snoozedUntil && r.snoozedUntil > Date.now()) return r.snoozedUntil;
  if (!r.repeat || r.repeat === 'none') return r.dueAt;
  const n = nextOccurrence({ start: r.dueAt, end: r.dueAt, recurrence: { freq: r.repeat, interval: 1 } }, Date.now());
  return n ? n.start : r.dueAt;
}

export function editReminder(id) {
  const r = id ? store.get('reminders', id) : null;
  const def = Date.now() + HOUR - (Date.now() % (15 * MIN));
  return formModal({
    title: r ? 'Edit reminder' : 'New reminder', icon: 'alarm', submitLabel: r ? 'Save changes' : 'Create reminder',
    body: html`
      ${field({ label: 'What should we remind you about?', name: 'title', required: true, value: r ? r.title : '', attrs: 'maxlength="200" autofocus' })}
      <div class="form-row">${field({ label: 'When', name: 'dueAt', type: 'datetime-local', required: true, value: toInputDateTime(r ? r.dueAt : def) })}${field({ label: 'Repeat', name: 'repeat', type: 'select', options: REPEAT, value: r ? r.repeat || 'none' : 'none' })}</div>
      ${field({ label: 'Type', name: 'type', type: 'select', options: KINDS, value: r ? r.type || 'custom' : 'custom' })}
      ${field({ label: 'Notes', name: 'notes', type: 'textarea', rows: 3, value: r ? r.notes : '', attrs: 'maxlength="2000"' })}`,
    onSubmit: async (d) => {
      const dueAt = fromInputDateTime(d.dueAt);
      if (!dueAt) { toast('Choose a valid date and time.', 'warning'); return false; }
      const data = { title: d.title.slice(0, 200), dueAt, repeat: REPEAT.some((x) => x.value === d.repeat) ? d.repeat : 'none', type: KINDS.some((x) => x.value === d.type) ? d.type : 'custom', notes: d.notes.slice(0, 2000), snoozedUntil: null };
      if (r) { await store.update('reminders', id, { ...data, status: r.status === 'done' && dueAt > Date.now() ? 'active' : r.status || 'active' }); toast('Reminder updated.', 'success'); }
      else { await store.create('reminders', { ...data, status: 'active' }); toast(`Reminder set for ${fmtDateTime(dueAt)}.`, 'success'); }
    }
  }).done;
}

async function completeReminder(id) {
  const r = store.get('reminders', id);
  if (r.repeat && r.repeat !== 'none') {
    const n = nextOccurrence({ start: r.dueAt, end: r.dueAt, recurrence: { freq: r.repeat, interval: 1 } }, Math.max(Date.now(), r.dueAt) + 1000);
    if (n) {
      await store.update('reminders', id, { dueAt: n.start, snoozedUntil: null });
      toast(`Done. Next reminder: ${fmtDateTime(n.start)}.`, 'success');
      return;
    }
  }
  await store.update('reminders', id, { status: 'done', snoozedUntil: null, completedAt: Date.now() });
  toast('Reminder marked as done.', 'success');
}

async function snooze(id, minutes) {
  let until;
  if (minutes === -1) until = combineDateTime(addDays(todayKey(), 1), '09:00');
  else until = Date.now() + minutes * MIN;
  await store.update('reminders', id, { snoozedUntil: until });
  toast(`Snoozed until ${fmtDate(until)}, ${fmtTime(until)}.`, 'success');
}

export { fmtRelative, startOfDay };
