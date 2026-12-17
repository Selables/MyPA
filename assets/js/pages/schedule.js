// Schedule management: day / week / month calendars, upcoming list and history, with
// recurrence, reminders, attachments, completion and conflict warnings.
import * as store from '../core/store.js';
import { audit } from '../core/audit.js';
import { html, raw, mount, sortBy, groupBy } from '../core/utils.js';
import { icon } from '../core/icons.js';
import { formModal, field, openModal, confirmDialog, toast, toastError, segmented, badge, priorityBadge, PRIORITIES, emptyState } from '../core/ui.js';
import {
  todayKey, parseKey, keyFromYMD, addDays, addMonthsClamped, monthGrid, weekKeys, weekdayOrder, startOfDay, endOfDay, dayKey,
  fmtMonthYear, fmtDayLong, fmtShortDay, fmtTime, fmtDate, fmtRange, describeRecurrence, combineDateTime, toInputDate, toInputTime,
  DAYS_SHORT, parts, fmtMinutes, HOUR, DAY, isKey
} from '../core/time.js';
import { APP } from '../config.js';
import { agenda, categories, conflicts, confirmOverlap, attachmentField, wireAttachmentField, attachmentChips, reminderChecks, eventColor, openFileAction } from './common.js';

const VIEWS = [
  { value: 'day', label: 'Day' }, { value: 'week', label: 'Week' }, { value: 'month', label: 'Month' },
  { value: 'list', label: 'Upcoming', icon: 'list' }, { value: 'history', label: 'History', icon: 'history' }
];

export async function render(ctx) {
  const { root, params } = ctx;
  let view = VIEWS.some((v) => v.value === params.view) ? params.view : (window.innerWidth < 760 ? 'list' : 'month');
  let cursor = isKey(params.date) ? params.date : todayKey();
  let category = '';

  mount(root, html`
    <div class="page-header">
      <div><h1>My Schedule</h1><div class="sub">Plan your days, set reminders and keep track of what's coming up.</div></div>
      <div class="page-actions"><button class="btn btn-primary" data-action="new">${icon('plus')} New schedule</button></div>
    </div>
    <div class="cal-toolbar">
      <div class="row gap-xs">
        <button class="icon-btn bordered" data-action="prev" aria-label="Previous">${icon('chevronLeft')}</button>
        <button class="btn btn-sm" data-action="today">Today</button>
        <button class="icon-btn bordered" data-action="next" aria-label="Next">${icon('chevronRight')}</button>
      </div>
      <div class="cal-title" data-title></div>
      <div class="grow"></div>
      <select class="select sm" style="width:auto" data-cat aria-label="Filter by category"><option value="">All categories</option>${categories('schedule').map((c) => html`<option>${c}</option>`)}</select>
      <div data-views></div>
    </div>
    <div data-cal></div>`);

  const calEl = root.querySelector('[data-cal]');
  const titleEl = root.querySelector('[data-title]');
  root.querySelector('[data-cat]').onchange = (e) => { category = e.target.value; draw(); };

  const filterCat = (list) => (category ? list.filter((x) => (x.category || '') === category) : list);

  function draw() {
    mount(root.querySelector('[data-views]'), segmented('view', VIEWS, view));
    ctx.setQuery({ view, date: cursor });
    const tk = todayKey();
    if (view === 'month') {
      const { y, m } = parseKey(cursor);
      titleEl.textContent = fmtMonthYear(y, m);
      const days = monthGrid(y, m);
      const items = filterCat(agenda(startOfDay(days[0]), endOfDay(days[41])));
      const byDay = new Map();
      for (const it of items) {
        let k = dayKey(it.start);
        const last = dayKey(Math.max(it.start, it.end - 1));
        let guard = 0;
        while (k <= last && guard++ < 42) { if (!byDay.has(k)) byDay.set(k, []); byDay.get(k).push(it); k = addDays(k, 1); }
      }
      mount(calEl, html`<div class="month">
        ${weekdayOrder().map((d) => html`<div class="dow">${DAYS_SHORT[d]}</div>`)}
        ${days.map((k) => {
          const list = byDay.get(k) || [];
          return html`<div class="cell ${parseKey(k).m !== m ? 'other' : ''} ${k === tk ? 'today' : ''}" data-action="day" data-key="${k}">
            <div class="dnum">${parseKey(k).d}</div>
            ${list.slice(0, 3).map((it) => chip(it))}
            ${list.length > 3 ? html`<div class="ev-more">+${list.length - 3} more</div>` : ''}
          </div>`;
        })}</div>`);
    } else if (view === 'week') {
      const keys = weekKeys(cursor);
      titleEl.textContent = `${fmtShortDay(keys[0])} – ${fmtShortDay(keys[6])} ${parseKey(keys[6]).y}`;
      const items = filterCat(agenda(startOfDay(keys[0]), endOfDay(keys[6])));
      mount(calEl, html`<div class="week">${keys.map((k) => {
        const s = startOfDay(k), e = endOfDay(k);
        const list = items.filter((it) => it.start < e && it.end > s || (it.start >= s && it.start < e));
        return html`<div class="wday ${k === tk ? 'today' : ''}">
          <div class="whead" data-action="goto-day" data-key="${k}"><span class="faint small strong">${DAYS_SHORT[parseKey(k) && new Date(Date.UTC(parseKey(k).y, parseKey(k).m - 1, parseKey(k).d)).getUTCDay()]}</span><b>${parseKey(k).d}</b></div>
          <div class="wbody" data-action="day" data-key="${k}">${list.length ? list.map((it) => card(it)) : html`<div class="faint xsmall" style="padding:4px">Free</div>`}</div></div>`;
      })}</div>`);
    } else if (view === 'day') {
      titleEl.textContent = fmtDayLong(cursor);
      const s = startOfDay(cursor), e = endOfDay(cursor);
      const items = filterCat(agenda(s, e));
      const allDay = items.filter((x) => x.allDay || x.start < s);
      const timed = items.filter((x) => !x.allDay && x.start >= s);
      const nowH = cursor === tk ? parts(Date.now()).h : -1;
      mount(calEl, html`<div class="day-view">
        ${allDay.length ? html`<div class="allday"><span class="faint small strong" style="margin-right:6px">All day</span>${allDay.map((it) => chip(it))}</div>` : ''}
        ${Array.from({ length: 24 }, (_, h) => {
          const list = timed.filter((x) => parts(x.start).h === h);
          return html`<div class="day-hour ${h === nowH ? 'now' : ''}"><div class="h">${fmtTime(combineDateTime(cursor, String(h).padStart(2, '0') + ':00'))}</div>
            <div class="slot" data-action="day" data-key="${cursor}" data-hour="${h}">${list.map((it) => card(it, true))}</div></div>`;
        })}</div>`);
      const nowEl = calEl.querySelector('.day-hour.now') || calEl.querySelectorAll('.day-hour')[8];
      if (nowEl && nowEl.scrollIntoView) setTimeout(() => nowEl.scrollIntoView({ block: 'center', behavior: 'instant' }), 30);
    } else {
      const history = view === 'history';
      titleEl.textContent = history ? 'Past 90 days' : 'Next 60 days';
      const now = Date.now();
      const items = filterCat(history ? agenda(now - 90 * DAY, now, { includeCancelled: true }).filter((x) => x.end <= now || x.start < now).reverse() : agenda(now, now + 60 * DAY));
      const groups = groupBy(items, (x) => dayKey(x.start));
      mount(calEl, items.length ? html`${Array.from(groups.entries()).map(([k, list]) => html`
        <div class="section-title" style="margin-top:18px"><h3>${fmtDayLong(k)}</h3><span class="faint small">${list.length} item${list.length > 1 ? 's' : ''}</span></div>
        <div class="card"><div class="list">${list.map((it) => html`<div class="list-item clickable" data-action="open" data-type="${it.type}" data-id="${it.id}" data-key="${it.key || ''}">
          <div class="time-col">${it.allDay ? 'All day' : fmtTime(it.start)}</div><span class="color-dot" style="background:${it.color}"></span>
          <div class="main-text"><div class="title truncate">${it.title}</div><div class="meta">${it.type === 'meeting' ? it.category : it.category || 'Schedule'}${it.location ? html`<span class="dot-sep">${it.location}</span>` : ''}${it.recurring ? html`<span class="dot-sep">${icon('repeat', 'sm')} Repeats</span>` : ''}</div></div>
          ${it.done ? badge('Completed', 'success', true) : history ? (it.src && it.src.status === 'cancelled' ? badge('Cancelled', '') : badge('Not marked done', 'warning')) : it.src && it.src.priority ? priorityBadge(it.src.priority) : ''}
        </div>`)}</div></div>`)}`
        : emptyState({ icon: history ? 'history' : 'calendarClock', title: history ? 'No past schedules' : 'Nothing coming up', text: history ? 'Schedules from the last 90 days will appear here.' : 'Add a schedule to see it here.', action: history ? '' : html`<button class="btn btn-primary" data-action="new">${icon('plus')} New schedule</button>` }));
    }
  }

  function chip(it) {
    return html`<div class="ev-chip ${it.done ? 'done' : ''}" style="border-left-color:${it.color}" data-action="open" data-type="${it.type}" data-id="${it.id}" data-key="${it.key || ''}" title="${it.title}">
      ${it.allDay ? '' : html`<span class="t">${fmtTime(it.start)}</span>`}${it.title}</div>`;
  }
  function card(it, compact = false) {
    return html`<div class="ev-card ${it.done ? 'done' : ''}" style="border-left-color:${it.color}" data-action="open" data-type="${it.type}" data-id="${it.id}" data-key="${it.key || ''}">
      <div class="ev-t">${it.title}</div><div class="ev-s">${it.allDay ? 'All day' : `${fmtTime(it.start)} – ${fmtTime(it.end)}`}${!compact && it.location ? ` · ${it.location}` : ''}</div></div>`;
  }

  function shift(dir) {
    if (view === 'month') { const p = parseKey(cursor); const n = addMonthsClamped(p.y, p.m, 1, dir); cursor = keyFromYMD(n.y, n.m, 1); }
    else if (view === 'week') cursor = addDays(cursor, 7 * dir);
    else if (view === 'day') cursor = addDays(cursor, dir);
    else cursor = todayKey();
    draw();
  }

  ctx.actions({
    new: () => editSchedule(null, { date: cursor }),
    prev: () => shift(-1),
    next: () => shift(1),
    today: () => { cursor = todayKey(); draw(); },
    'goto-day': (el) => { cursor = el.dataset.key; view = 'day'; draw(); },
    day: (el, e) => {
      if (e.target.closest('[data-action="open"]')) return;
      const hour = el.dataset.hour ? parseInt(el.dataset.hour, 10) : 9;
      editSchedule(null, { date: el.dataset.key, hour });
    },
    open: (el, e) => {
      e.stopPropagation();
      if (el.dataset.type === 'meeting') { ctx.navigate(`#/meetings?open=${el.dataset.id}`); return; }
      showSchedule(el.dataset.id, el.dataset.key || null);
    },
    'open-file': openFileAction
  });
  root.addEventListener('click', (e) => {
    const s = e.target.closest('[data-seg="view"]');
    if (s) { view = s.dataset.value; draw(); }
  });

  draw();
  ctx.watch(['schedules', 'meetings', 'profile'], draw);
  if (params.new) editSchedule(null, { date: cursor });
  if (params.open && store.get('schedules', params.open)) showSchedule(params.open, isKey(params.date) ? params.date : null);
}

// ---------- form ----------
export function editSchedule(id, { date = todayKey(), hour = 9 } = {}) {
  const ev = id ? store.get('schedules', id) : null;
  const prefs = (store.profile() && store.profile().prefs) || {};
  const defStart = combineDateTime(date, String(Math.min(hour, 22)).padStart(2, '0') + ':00');
  const start = ev ? ev.start : defStart;
  const end = ev ? ev.end : defStart + HOUR;
  const rec = (ev && ev.recurrence) || { freq: 'none', interval: 1, days: [], until: '', count: '' };
  const endsMode = rec.until ? 'until' : rec.count ? 'count' : 'never';
  const lastDay = ev && ev.allDay ? addDays(dayKey(end - 1), 0) : dayKey(end);
  const rems = ev ? ev.reminders || [] : [prefs.defaultReminderMinutes ?? APP.defaults.defaultReminderMinutes];

  const m = formModal({
    title: ev ? 'Edit schedule' : 'New schedule', size: 'lg', icon: 'calendar', submitLabel: ev ? 'Save changes' : 'Create schedule',
    body: html`
      ${field({ label: 'Title', name: 'title', value: ev ? ev.title : '', required: true, attrs: 'maxlength="200" autofocus', placeholder: 'e.g. Dentist appointment' })}
      <div class="form-row three">
        ${field({ label: 'Category', name: 'category', type: 'select', options: categories('schedule'), value: ev ? ev.category : categories('schedule')[0] })}
        ${field({ label: 'Priority', name: 'priority', type: 'select', options: PRIORITIES.map((p) => ({ value: p.value, label: p.label })), value: ev ? ev.priority : 'medium' })}
        ${field({ label: 'Status', name: 'status', type: 'select', options: [{ value: 'scheduled', label: 'Scheduled' }, { value: 'completed', label: 'Completed' }, { value: 'cancelled', label: 'Cancelled' }], value: ev ? ev.status : 'scheduled' })}
      </div>
      ${field({ label: 'All-day event', name: 'allDay', type: 'switch', value: ev ? ev.allDay : false })}
      <div class="form-row">
        <div class="form-row" style="gap:8px">${field({ label: 'Start date', name: 'startDate', type: 'date', value: toInputDate(start), required: true })}<div data-time>${field({ label: 'Start time', name: 'startTime', type: 'time', value: toInputTime(start) })}</div></div>
        <div class="form-row" style="gap:8px">${field({ label: 'End date', name: 'endDate', type: 'date', value: ev && ev.allDay ? lastDay : toInputDate(end), required: true })}<div data-time>${field({ label: 'End time', name: 'endTime', type: 'time', value: toInputTime(end) })}</div></div>
      </div>
      ${field({ label: 'Location', name: 'location', value: ev ? ev.location : '', attrs: 'maxlength="200"', placeholder: 'Address, room or meeting link' })}
      ${field({ label: 'Description', name: 'description', type: 'textarea', value: ev ? ev.description : '', rows: 3, attrs: 'maxlength="5000"' })}
      <div class="fieldset">
        <div class="fieldset-title">${icon('repeat', 'sm')} Repeat</div>
        <div class="form-row three">
          ${field({ label: 'Frequency', name: 'freq', type: 'select', options: [{ value: 'none', label: 'Does not repeat' }, { value: 'daily', label: 'Daily' }, { value: 'weekly', label: 'Weekly' }, { value: 'monthly', label: 'Monthly' }, { value: 'yearly', label: 'Yearly' }], value: rec.freq || 'none' })}
          ${field({ label: 'Every', name: 'interval', type: 'number', value: rec.interval || 1, min: 1, max: 99 })}
          ${field({ label: 'Ends', name: 'ends', type: 'select', options: [{ value: 'never', label: 'Never' }, { value: 'until', label: 'On a date' }, { value: 'count', label: 'After a number of times' }], value: endsMode })}
        </div>
        <div data-weekdays class="row wrap" style="gap:6px 14px">${DAYS_SHORT.map((d, i) => html`<label class="check small"><input type="checkbox" name="days[]" value="${i}" ${(rec.days || []).includes(i) ? raw('checked') : ''}>${d}</label>`)}</div>
        <div class="form-row">
          <div data-until>${field({ label: 'Until', name: 'until', type: 'date', value: rec.until || '' })}</div>
          <div data-count>${field({ label: 'Occurrences', name: 'count', type: 'number', value: rec.count || 10, min: 1, max: 999 })}</div>
        </div>
      </div>
      ${reminderChecks(rems)}
      ${attachmentField(ev ? ev.attachments : [])}`,
    onMount: (api) => {
      const f = api.form;
      const sync = () => {
        const allDay = f.allDay.checked;
        api.dlg.querySelectorAll('[data-time]').forEach((x) => x.classList.toggle('hidden', allDay));
        const freq = f.freq.value;
        api.dlg.querySelector('[data-weekdays]').classList.toggle('hidden', freq !== 'weekly');
        f.interval.closest('.field').classList.toggle('hidden', freq === 'none');
        f.ends.closest('.field').classList.toggle('hidden', freq === 'none');
        api.dlg.querySelector('[data-until]').classList.toggle('hidden', freq === 'none' || f.ends.value !== 'until');
        api.dlg.querySelector('[data-count]').classList.toggle('hidden', freq === 'none' || f.ends.value !== 'count');
      };
      ['allDay', 'freq', 'ends'].forEach((n) => f[n].addEventListener('change', sync));
      f.startDate.addEventListener('change', () => { if (f.endDate.value < f.startDate.value) f.endDate.value = f.startDate.value; });
      sync();
      wireAttachmentField(api.dlg);
    },
    onSubmit: async (d) => {
      const allDay = d.allDay;
      let s, e;
      if (allDay) {
        s = startOfDay(d.startDate);
        e = endOfDay(d.endDate || d.startDate);
      } else {
        s = combineDateTime(d.startDate, d.startTime || '09:00');
        e = combineDateTime(d.endDate || d.startDate, d.endTime || d.startTime || '10:00');
      }
      if (!s || !e) throw Object.assign(new Error('dates'), { userMessage: 'Enter valid dates and times.' });
      if (e < s) throw Object.assign(new Error('order'), { userMessage: 'The end must be after the start.' });
      const freq = d.freq;
      const recurrence = freq === 'none' ? { freq: 'none' } : {
        freq, interval: Math.max(1, Math.min(99, parseInt(d.interval, 10) || 1)),
        days: freq === 'weekly' ? (d.days || []).map(Number) : [],
        until: d.ends === 'until' && d.until ? d.until : null,
        count: d.ends === 'count' ? Math.max(1, parseInt(d.count, 10) || 1) : null
      };
      if (freq === 'weekly' && !recurrence.days.length) recurrence.days = [new Date(Date.UTC(parseKey(dayKey(s)).y, parseKey(dayKey(s)).m - 1, parseKey(dayKey(s)).d)).getUTCDay()];
      const data = {
        title: d.title.slice(0, 200), category: d.category, priority: d.priority, status: d.status,
        allDay, start: s, end: e, location: d.location.slice(0, 200), description: d.description.slice(0, 5000),
        recurrence, reminders: (d.reminders || []).map(Number).sort((a, b) => a - b),
        attachments: (d.attachments || '').split(',').filter(Boolean),
        completedAt: d.status === 'completed' ? (ev && ev.completedAt) || Date.now() : null
      };
      if (!allDay && d.status !== 'cancelled') {
        const clash = conflicts(s, e, { ignoreType: 'schedule', ignoreId: id });
        if (clash.length && !(await confirmOverlap(clash))) return false;
      }
      if (ev) { await store.update('schedules', id, data); toast('Schedule updated.', 'success'); }
      else { await store.create('schedules', { ...data, doneDates: [], exceptions: [] }); toast('Schedule created.', 'success'); }
    }
  });
  return m;
}

// ---------- details ----------
export function showSchedule(id, occKey = null) {
  const ev = store.get('schedules', id);
  if (!ev) { toast('That schedule no longer exists.', 'warning'); return; }
  const recurring = ev.recurrence && ev.recurrence.freq && ev.recurrence.freq !== 'none';
  const key = occKey || dayKey(ev.start);
  const occStart = recurring && occKey ? combineDateTime(occKey, toInputTime(ev.start)) : ev.start;
  const occEnd = occStart + (ev.end - ev.start);
  const occDone = ev.status === 'completed' || (ev.doneDates || []).includes(key);

  const m = openModal({
    title: ev.title, size: 'lg', icon: 'calendar',
    body: html`
      <div class="row wrap gap-sm mb-2">${badge(ev.category || 'Schedule', 'primary')}${priorityBadge(ev.priority)}
        ${ev.status === 'cancelled' ? badge('Cancelled', '') : occDone ? badge('Completed', 'success', true) : badge('Scheduled', 'info', true)}
        ${recurring ? badge(describeRecurrence(ev.recurrence), 'violet') : ''}</div>
      <div class="kv">
        <div class="k">When</div><div class="v">${fmtRange(occStart, occEnd, ev.allDay)}</div>
        ${ev.location ? html`<div class="k">Location</div><div class="v">${ev.location}</div>` : ''}
        <div class="k">Reminders</div><div class="v">${(ev.reminders || []).length ? ev.reminders.map(fmtMinutes).join(', ') : 'None'}</div>
        ${ev.description ? html`<div class="k">Description</div><div class="v">${ev.description}</div>` : ''}
        ${(ev.attachments || []).length ? html`<div class="k">Attachments</div><div class="v">${attachmentChips(ev.attachments)}</div>` : ''}
        ${ev.completedAt ? html`<div class="k">Completed</div><div class="v">${fmtDate(ev.completedAt)}</div>` : ''}
        <div class="k">Created</div><div class="v">${fmtDate(ev.createdAt)}</div>
      </div>`,
    footer: html`<div class="left">
        <button class="btn btn-sm" data-do="delete">${icon('trash', 'sm')} Delete</button>
        <button class="btn btn-sm" data-do="duplicate">${icon('copy', 'sm')} Duplicate</button>
        ${recurring ? html`<button class="btn btn-sm" data-do="skip">Skip this date</button>` : ''}
      </div>
      <button class="btn btn-sm" data-do="cancel">${ev.status === 'cancelled' ? 'Reactivate' : 'Cancel event'}</button>
      <button class="btn btn-sm" data-do="reschedule">${icon('calendarClock', 'sm')} Reschedule</button>
      <button class="btn btn-sm" data-do="edit">${icon('edit', 'sm')} Edit</button>
      <button class="btn btn-sm btn-primary" data-do="done">${icon('check', 'sm')} ${occDone ? 'Mark not done' : recurring ? 'Done for this date' : 'Mark completed'}</button>`
  });
  m.dlg.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-do]');
    const fileBtn = e.target.closest('[data-action="open-file"]');
    if (fileBtn) { openFileAction(fileBtn); return; }
    if (!b) return;
    try {
      const act = b.dataset.do;
      if (act === 'edit') { m.close(); editSchedule(id); }
      else if (act === 'done') {
        if (recurring && ev.status !== 'completed') {
          const set = new Set(ev.doneDates || []);
          occDone ? set.delete(key) : set.add(key);
          await store.update('schedules', id, { doneDates: Array.from(set).slice(-500) });
        } else {
          await store.update('schedules', id, { status: occDone ? 'scheduled' : 'completed', completedAt: occDone ? null : Date.now() });
        }
        toast(occDone ? 'Marked as not done.' : 'Marked as completed.', 'success');
        m.close();
      } else if (act === 'skip') {
        await store.update('schedules', id, { exceptions: Array.from(new Set([...(ev.exceptions || []), key])).slice(-500) });
        toast(`Skipped ${fmtDate(key)}.`, 'success');
        m.close();
      } else if (act === 'cancel') {
        await store.update('schedules', id, { status: ev.status === 'cancelled' ? 'scheduled' : 'cancelled' });
        toast(ev.status === 'cancelled' ? 'Event reactivated.' : 'Event cancelled.', 'success');
        m.close();
      } else if (act === 'duplicate') {
        const { id: _id, createdAt, updatedAt, deletedAt, ...rest } = ev;
        await store.create('schedules', { ...rest, title: ev.title + ' (copy)', doneDates: [], exceptions: [], status: 'scheduled', completedAt: null });
        toast('Schedule duplicated.', 'success');
        m.close();
      } else if (act === 'reschedule') {
        m.close();
        reschedule(ev);
      } else if (act === 'delete') {
        if (!(await confirmDialog({ title: 'Delete this schedule?', message: recurring ? 'The whole series will move to the recycle bin.' : 'It will move to the recycle bin, where you can restore it.', confirmLabel: 'Delete', danger: true }))) return;
        await store.softDelete('schedules', id);
        toast('Moved to the recycle bin.', 'success');
        m.close();
      }
    } catch (err) { toastError(err); }
  });
}

function reschedule(ev) {
  formModal({
    title: 'Reschedule', size: 'sm', icon: 'calendarClock', submitLabel: 'Reschedule',
    body: html`<p class="muted">Pick a new start. The duration (${Math.round((ev.end - ev.start) / 60000)} min) stays the same${ev.recurrence && ev.recurrence.freq !== 'none' ? ' and the whole series moves' : ''}.</p>
      <div class="form-row">${field({ label: 'New date', name: 'date', type: 'date', value: toInputDate(ev.start), required: true })}${ev.allDay ? '' : field({ label: 'New time', name: 'time', type: 'time', value: toInputTime(ev.start), required: true })}</div>`,
    onSubmit: async (d) => {
      const s = ev.allDay ? startOfDay(d.date) : combineDateTime(d.date, d.time);
      const e = s + (ev.end - ev.start);
      if (!ev.allDay) {
        const clash = conflicts(s, e, { ignoreType: 'schedule', ignoreId: ev.id });
        if (clash.length && !(await confirmOverlap(clash))) return false;
      }
      await store.update('schedules', ev.id, { start: s, end: e, rescheduledFrom: ev.start });
      toast(`Moved to ${fmtRange(s, e, ev.allDay)}.`, 'success');
    }
  });
}

export { audit, sortBy };
