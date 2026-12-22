// Reminder engine.
//
// Reminders come from schedules, meetings, activity deadlines, follow-ups, custom reminders
// and birthdays. While the app is open the engine checks every 30 seconds; when it opens again it
// catches up on anything missed in the last 48 hours. Each reminder becomes an in-app
// notification (users/{uid}/notifications, with a deterministic id so two open devices do
// not duplicate it) and, when allowed, a browser notification.
//
// Limitation (documented in SECURITY.md / README): the Spark plan has no server-side
// scheduler, so nothing is delivered while every MY P.A. tab is closed.
import { APP } from '../config.js';
import { F } from './firebase.js';
import * as store from './store.js';
import { occurrences, fmtTime, fmtDate, fmtRange, MIN, DAY, parseKey, fromParts } from './time.js';
import { birthdayAlerts, shownInBackground, rememberShown } from './birthdays.js';

export const TYPES = {
  schedule: { label: 'Schedule reminders', icon: 'calendar', tone: 'tone-primary' },
  meeting: { label: 'Appointment & meeting reminders', icon: 'handshake', tone: 'tone-accent' },
  deadline: { label: 'Activity deadlines', icon: 'flag', tone: 'tone-warning' },
  overdue: { label: 'Overdue activities', icon: 'alert', tone: 'tone-danger' },
  followup: { label: 'Meeting follow-ups', icon: 'repeat', tone: 'tone-info' },
  custom: { label: 'Custom reminders', icon: 'alarm', tone: 'tone-violet' },
  expiry: { label: 'Document expiry alerts', icon: 'idCard', tone: 'tone-pink' },
  important: { label: 'Important dates', icon: 'star', tone: 'tone-warning' },
  birthday: { label: 'Birthdays', icon: 'cake', tone: 'tone-pink' },
  password: { label: 'Password-change reminders', icon: 'key', tone: 'tone-violet' },
  system: { label: 'System notifications', icon: 'info', tone: 'tone-info' }
};

function prefs() {
  const p = (store.profile() && store.profile().prefs) || {};
  return { notify: p.notify || {}, activityLeadMinutes: p.activityLeadMinutes ?? APP.defaults.activityLeadMinutes };
}
function allowed(type, channel) {
  const n = prefs().notify[type];
  if (!n) return true;
  return n[channel] !== false;
}

const isClosedActivity = (a) => a.status === 'completed' || a.status === 'cancelled' || a.archived;

/** Every reminder firing in [from, to). */
export function collect(from, to) {
  const out = [];
  const push = (x) => { if (x.at >= from && x.at < to) out.push(x); };

  for (const ev of store.all('schedules')) {
    if (ev.status === 'cancelled' || !Array.isArray(ev.reminders) || !ev.reminders.length) continue;
    const maxLead = Math.max(...ev.reminders) * MIN;
    for (const occ of occurrences(ev, from, to + maxLead + 1, 200)) {
      if ((ev.doneDates || []).includes(occ.key)) continue;
      for (const m of ev.reminders) {
        push({
          key: `s_${ev.id}_${occ.start}_${m}`, type: 'schedule', at: occ.start - m * MIN,
          title: ev.title, body: (m ? `Starts ${fmtTime(occ.start)} · ` : 'Starting now · ') + fmtRange(occ.start, occ.end, ev.allDay) + (ev.location ? ` · ${ev.location}` : ''),
          link: `#/schedule?date=${occ.key}&open=${ev.id}`, sourceKind: 'schedules', sourceId: ev.id
        });
      }
    }
  }

  for (const mt of store.all('meetings')) {
    if (mt.status === 'cancelled') continue;
    if (mt.start && Array.isArray(mt.reminders) && mt.status !== 'completed') {
      for (const m of mt.reminders) {
        push({
          key: `m_${mt.id}_${mt.start}_${m}`, type: 'meeting', at: mt.start - m * MIN,
          title: mt.title, body: `${mt.kind || 'Meeting'} · ${fmtRange(mt.start, mt.end)}${mt.location ? ' · ' + mt.location : ''}`,
          link: `#/meetings?open=${mt.id}`, sourceKind: 'meetings', sourceId: mt.id
        });
      }
    }
    if (mt.followUpDate && !mt.followUpDone) {
      const { y, m, d } = parseKey(mt.followUpDate);
      push({
        key: `f_${mt.id}_${mt.followUpDate}`, type: 'followup', at: fromParts(y, m, d, 9, 0),
        title: `Follow up: ${mt.title}`, body: `Follow-up due ${fmtDate(mt.followUpDate)}`,
        link: `#/meetings?open=${mt.id}`, sourceKind: 'meetings', sourceId: mt.id
      });
    }
  }

  const lead = prefs().activityLeadMinutes * MIN;
  for (const a of store.all('activities')) {
    if (!a.deadline || isClosedActivity(a)) continue;
    if (lead > 0) push({
      key: `d_${a.id}_${a.deadline}`, type: 'deadline', at: a.deadline - lead,
      title: `Due soon: ${a.title}`, body: `Deadline ${fmtDate(a.deadline)}, ${fmtTime(a.deadline)} · ${a.progress || 0}% complete`,
      link: `#/activities?open=${a.id}`, sourceKind: 'activities', sourceId: a.id
    });
    push({
      key: `o_${a.id}_${a.deadline}`, type: 'overdue', at: a.deadline,
      title: `Overdue: ${a.title}`, body: `The deadline (${fmtDate(a.deadline)}, ${fmtTime(a.deadline)}) has passed.`,
      link: `#/activities?open=${a.id}`, sourceKind: 'activities', sourceId: a.id
    });
  }

  for (const r of store.all('reminders')) {
    if (r.status === 'done' || !r.dueAt) continue;
    const ev = { start: r.dueAt, end: r.dueAt, recurrence: r.repeat && r.repeat !== 'none' ? { freq: r.repeat, interval: 1 } : null };
    for (const occ of occurrences(ev, from - 1, to, 100)) {
      push({
        key: `r_${r.id}_${occ.start}`, type: r.type || 'custom', at: occ.start,
        title: r.title, body: r.notes ? r.notes.slice(0, 140) : `Reminder for ${fmtDate(occ.start)}, ${fmtTime(occ.start)}`,
        link: `#/reminders?open=${r.id}`, sourceKind: 'reminders', sourceId: r.id
      });
    }
    if (r.snoozedUntil && r.snoozedUntil > (r.dueAt || 0)) {
      push({
        key: `z_${r.id}_${r.snoozedUntil}`, type: r.type || 'custom', at: r.snoozedUntil,
        title: r.title, body: 'Snoozed reminder', link: `#/reminders?open=${r.id}`, sourceKind: 'reminders', sourceId: r.id
      });
    }
  }

  // Birthdays (week before, day before, 1 hour / 10 minutes before, and when it starts).
  for (const x of birthdayAlerts(from, to)) push(x);
  return out.sort((a, b) => a.at - b.at);
}

export function upcoming(days = 14) {
  const now = Date.now();
  return collect(now, now + days * DAY);
}

// ---------- engine ----------
let timer = null;
const tickKey = () => 'mypa.lastTick.' + store.currentUid();

export async function notify({ key, type = 'system', title, body = '', link = '', missed = false, celebrate = '' }) {
  const id = String(key).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 140);
  if (store.get('notifications', id)) return;
  if (allowed(type, 'inApp')) {
    await F.setDoc(store.docRef('notifications', id), {
      type, title: String(title).slice(0, 200), body: String(body).slice(0, 500), link: String(link).slice(0, 300),
      read: false, missed: Boolean(missed), createdAt: F.serverTimestamp()
    });
  }
  if (!allowed(type, 'browser')) return;
  // An installed app may already have shown this birthday alert while it was closed.
  if (type === 'birthday') {
    if (await shownInBackground(id)) return;
    rememberShown(id);
  }
  showBrowserNotification(title, (missed ? 'Missed · ' : '') + body, id, link,
    celebrate ? { celebrate, actions: [{ action: 'celebrate', title: 'Mark as celebrated' }] } : null);
}

/** True when the user allows browser pop-ups for this type of notification. */
export const browserAllowed = (type) => allowed(type, 'browser');

export function browserPermission() {
  return 'Notification' in window ? Notification.permission : 'unsupported';
}
export async function requestBrowserPermission() {
  if (!('Notification' in window)) return 'unsupported';
  return Notification.requestPermission();
}

async function showBrowserNotification(title, body, tag, link, extra = null) {
  if (browserPermission() !== 'granted') return;
  const opts = { body, tag, icon: 'assets/img/logo.svg', badge: 'assets/img/logo.svg', data: { link, celebrate: extra ? extra.celebrate : '' } };
  // Action buttons only exist on service-worker notifications (Chrome, Edge, Android).
  if (extra && extra.actions) opts.actions = extra.actions;
  try {
    const reg = navigator.serviceWorker && await navigator.serviceWorker.getRegistration();
    if (reg) { await reg.showNotification(title, opts); return; }
  } catch { /* fall back below */ }
  try {
    delete opts.actions;
    const n = new Notification(title, opts);
    n.onclick = () => { window.focus(); if (link) location.hash = link.replace(/^#/, ''); n.close(); };
  } catch { /* not allowed in this context */ }
}

async function tick() {
  if (!store.profile()) return;
  const now = Date.now();
  let since;
  try { since = parseInt(localStorage.getItem(tickKey()) || '0', 10); } catch { since = 0; }
  if (!since || since > now) since = now - 5 * MIN;
  since = Math.max(since, now - APP.reminderCatchUpHours * 3600000);
  const due = collect(since, now + 1);
  for (const item of due) {
    try { await notify({ ...item, missed: item.at < now - 2 * APP.reminderTickMs }); } catch (e) { console.warn('notify failed', e.code || e); }
  }
  try { localStorage.setItem(tickKey(), String(now)); } catch { /* ignore */ }
}

export async function startEngine() {
  stopEngine();
  await store.whenReady(['schedules', 'meetings', 'activities', 'reminders', 'notifications', 'birthdays']);
  await tick();
  timer = setInterval(tick, APP.reminderTickMs);
}
export function stopEngine() { if (timer) clearInterval(timer); timer = null; }
