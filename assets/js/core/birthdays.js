// Birthday calendar: date maths, friendly alert messages, "celebrated" tracking and the optional
// closed-app alerts that installed apps on supporting browsers can show.
//
// A birthday is stored in users/{uid}/birthdays/{id} as
//   { name, day, month, year|null, relationship, time 'HH:MM', alerts [minutes before], notes,
//     celebratedYears [yyyy, …] }
// and repeats every year. 29 February falls on 28 February in years that are not leap years.
import * as store from './store.js';
import { fromParts, keyFromYMD, parseKey, todayKey, daysBetween, dowOfKey, dayKey, MIN, DAY, HOUR, MONTHS, DAYS } from './time.js';

export const ALERTS = [
  { value: 10080, label: '1 week before' },
  { value: 1440, label: '1 day before' },
  { value: 60, label: '1 hour before' },
  { value: 10, label: '10 minutes before' },
  { value: 0, label: 'When the birthday starts (celebration time)' }
];
export const DEFAULT_ALERTS = [1440, 10, 0];
export const RELATIONS = ['Family', 'Friend', 'Partner', 'Colleague', 'Client', 'Other'];

const isLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
/** Days in a month; with no year, February has 29 so 29 February can be saved. */
export const daysInMonth = (m, y = 2024) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** True for a real calendar date. The year is optional and may not be in the future. */
export function validDate(day, month, year = null, thisYear = new Date().getFullYear()) {
  if (!Number.isInteger(month) || month < 1 || month > 12) return false;
  if (!Number.isInteger(day) || day < 1) return false;
  if (year === null || year === undefined) return day <= daysInMonth(month);
  if (!Number.isInteger(year) || year < 1900 || year > thisYear) return false;
  return day <= daysInMonth(month, year);
}

/** The calendar day ("YYYY-MM-DD") a birthday falls on in `year`. */
export function dateIn(b, year) {
  const d = b.month === 2 && b.day === 29 && !isLeap(year) ? 28 : b.day;
  return keyFromYMD(year, b.month, d);
}

/** Age reached on the birthday in `year`, when the birth year is known. */
export function ageIn(b, year) {
  if (!b.year) return null;
  const a = year - b.year;
  return a > 0 ? a : null;
}

/** The next birthday on or after `fromKey`: { key, year, age, days }. */
export function nextBirthday(b, fromKey = todayKey()) {
  let year = parseKey(fromKey).y;
  let key = dateIn(b, year);
  if (key < fromKey) { year += 1; key = dateIn(b, year); }
  return { key, year, age: ageIn(b, year), days: daysBetween(fromKey, key) };
}

/**
 * The occurrence the user is most likely acting on: today's or one in the last 7 days if there
 * is one (so it can still be marked as celebrated), otherwise the next one.
 */
export function currentOccurrence(b, fromKey = todayKey()) {
  const y = parseKey(fromKey).y;
  for (const year of [y, y - 1]) {
    const key = dateIn(b, year);
    const ago = daysBetween(key, fromKey);
    if (ago >= 0 && ago <= 7) return { key, year, age: ageIn(b, year), days: -ago };
  }
  return nextBirthday(b, fromKey);
}

export function parseTime(t) {
  const m = /^(\d{2}):(\d{2})$/.exec(t || '');
  return m && +m[1] < 24 && +m[2] < 60 ? { h: +m[1], mi: +m[2] } : { h: 0, mi: 0 };
}

/** The instant the birthday "starts" in `year`: its date at the celebration time, in the user's time zone. */
export function startsAt(b, year) {
  const { y, m, d } = parseKey(dateIn(b, year));
  const { h, mi } = parseTime(b.time);
  return fromParts(y, m, d, h, mi);
}

export const isCelebrated = (b, year) => Array.isArray(b.celebratedYears) && b.celebratedYears.includes(year);
export const alertsOf = (b) => (Array.isArray(b.alerts) ? b.alerts : DEFAULT_ALERTS).filter((m) => ALERTS.some((a) => a.value === m));

export function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'], v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

/** "27 December" or "27 December 1996". */
export function fmtBirthday(b) {
  return `${b.day} ${MONTHS[b.month - 1]}${b.year ? ' ' + b.year : ''}`;
}

/** "Saturday, 27 December" for a day key. */
export function fmtOccurrence(key) {
  const { m, d } = parseKey(key);
  return `${DAYS[dowOfKey(key)]}, ${d} ${MONTHS[m - 1]}`;
}

export function fmtWhen(days) {
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days === -1) return 'Yesterday';
  if (days < 0) return `${-days} days ago`;
  if (days < 14) return days === 7 ? 'In 1 week' : `In ${days} days`;
  if (days < 60) return `In ${Math.round(days / 7)} weeks`;
  return `In ${Math.round(days / 30.4)} months`;
}

const WISHES = [
  'Send your warmest wishes and make it a day to remember.',
  'A quick call or a kind message will make their day.',
  'Time to celebrate! Send your wishes.',
  'Raise a toast and send some birthday love.'
];
function pick(list, seed) {
  let h = 0;
  for (const ch of String(seed)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return list[h % list.length];
}

/** Title and body of the alert sent `minutes` before the birthday in `year`. */
export function alertText(b, minutes, year) {
  const name = b.name;
  const age = ageIn(b, year);
  const when = fmtOccurrence(dateIn(b, year));
  if (minutes === 0) {
    return {
      title: `🎉 It’s ${name}’s birthday today!`,
      body: `${age ? `${name} turns ${age} today. ` : ''}${pick(WISHES, b.id + year)} Mark it as celebrated when you have.`
    };
  }
  if (minutes === 10 || minutes === 60) {
    return {
      title: `🎂 ${name}’s birthday starts in ${minutes === 10 ? '10 minutes' : '1 hour'}`,
      body: `${age ? `${name} turns ${age}. ` : ''}Get your wishes ready!`
    };
  }
  if (minutes === 1440) {
    return {
      title: `🎂 ${name}’s birthday is tomorrow`,
      body: `${age ? `${name} turns ${age} tomorrow` : `Tomorrow (${when}) is ${name}’s birthday`}. Get your wishes — or a gift — ready!`
    };
  }
  return {
    title: `🎂 ${name}’s birthday is in a week`,
    body: `${when}${age ? ` — ${name} turns ${age}` : ''}. Plenty of time to plan something special.`
  };
}

/** Notification key for one alert; also the browser notification tag. */
export const alertKey = (id, year, minutes) => `b_${id}_${year}_${minutes}`;
/** Reads a birthday alert key back: { id, year, minutes } or null. */
export function parseAlertKey(key) {
  const m = /^b_([A-Za-z0-9]+)_(\d{4})_(\d+)$/.exec(String(key || ''));
  return m ? { id: m[1], year: +m[2], minutes: +m[3] } : null;
}

/** Every birthday alert firing in [from, to), in the shape the reminder engine uses. */
export function birthdayAlerts(from, to, list = store.all('birthdays')) {
  const out = [];
  const y0 = parseKey(dayKey(from)).y, y1 = parseKey(dayKey(to)).y + 1;
  for (const b of list) {
    if (!b || !b.name || !validDate(b.day, b.month)) continue;
    for (let year = y0; year <= y1; year++) {
      if (isCelebrated(b, year)) continue;
      const start = startsAt(b, year);
      for (const minutes of alertsOf(b)) {
        const at = start - minutes * MIN;
        if (at < from || at >= to) continue;
        const { title, body } = alertText(b, minutes, year);
        out.push({
          key: alertKey(b.id, year, minutes), type: 'birthday', at, title, body,
          link: `#/birthdays?open=${b.id}`, sourceKind: 'birthdays', sourceId: b.id,
          celebrate: `#/birthdays?celebrate=${b.id}&year=${year}`
        });
      }
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

/** Marks (or un-marks) the birthday in `year` as celebrated; its remaining alerts that year stop. */
export async function setCelebrated(id, year, on = true) {
  const b = store.get('birthdays', id);
  if (!b) return false;
  const years = new Set(Array.isArray(b.celebratedYears) ? b.celebratedYears : []);
  if (on) years.add(year); else years.delete(year);
  await store.update('birthdays', id, { celebratedYears: Array.from(years).sort((a, c) => a - c).slice(-30) });
  if (on) {
    // Its notifications for that year have done their job.
    for (const n of store.all('notifications')) {
      const k = parseAlertKey(n.id);
      if (k && k.id === id && k.year === year && !n.read) await store.update('notifications', n.id, { read: true });
    }
  }
  return true;
}

// ---------- closed-app alerts (installed app, Chrome / Edge) ----------
//
// Browsers do not run web pages while they are closed. Chromium browsers can wake an installed
// app's service worker now and then (Periodic Background Sync, roughly every few hours at the
// browser's discretion). When the user turns this on for a device, the next 8 days of birthday
// alerts (names and messages only) are kept on that device in IndexedDB so the service worker
// can show any that came due. Nothing is sent anywhere, and the list is deleted on sign-out or
// when the option is turned off.
const BG_TAG = 'mypa-birthdays';
const BG_PREF = 'mypa.birthdayAlertsClosed';
const BG_DAYS = 8;

function idb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('mypa-bg', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('kv');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function idbDo(mode, fn) {
  const db = await idb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('kv', mode);
      const r = fn(tx.objectStore('kv'));
      tx.oncomplete = () => resolve(r && r.result);
      tx.onerror = () => reject(tx.error);
    });
  } finally { db.close(); }
}
const idbGet = (k) => idbDo('readonly', (s) => s.get(k));
const idbSet = (k, v) => idbDo('readwrite', (s) => s.put(v, k));
const idbDel = (k) => idbDo('readwrite', (s) => s.delete(k));

async function swRegistration() {
  if (!('serviceWorker' in navigator)) return null;
  try {
    return await Promise.race([navigator.serviceWorker.getRegistration(), new Promise((r) => setTimeout(() => r(null), 3000))]);
  } catch { return null; }
}

export function bgEnabled() {
  try { return localStorage.getItem(BG_PREF) === store.currentUid(); } catch { return false; }
}

/**
 * What closed-app alerts can do on this device:
 * 'unsupported' (browser has no background wake-ups, e.g. Safari, Firefox, iPhone),
 * 'needs-notifications', 'needs-install' (Chrome/Edge, but not installed as an app),
 * 'ready' (can be turned on) or 'on'.
 */
export async function bgStatus() {
  const reg = await swRegistration();
  if (!reg || !('periodicSync' in reg) || !('indexedDB' in window)) return 'unsupported';
  if (!('Notification' in window) || Notification.permission !== 'granted') return 'needs-notifications';
  let perm = 'denied';
  try { perm = (await navigator.permissions.query({ name: 'periodic-background-sync' })).state; } catch { /* unknown name */ }
  if (perm !== 'granted') return 'needs-install';
  return bgEnabled() ? 'on' : 'ready';
}

/**
 * Writes the next few days of alerts for the service worker (only when turned on here).
 * `allowed` is false when the user switched off browser notifications for birthdays.
 */
export async function syncBackgroundPlan({ allowed = true } = {}) {
  if (!bgEnabled()) return;
  const now = Date.now();
  const alerts = (allowed ? birthdayAlerts(now - DAY, now + BG_DAYS * DAY) : [])
    .map((a) => ({ tag: a.key.replace(/[^A-Za-z0-9_-]/g, '_'), at: a.at, title: a.title, body: a.body, link: a.link, celebrate: a.celebrate }));
  try { await idbSet('plan', { uid: store.currentUid(), updatedAt: now, alerts }); } catch (e) { console.warn('birthday plan', e); }
}

export async function enableBackground(opts) {
  const reg = await swRegistration();
  if (!reg || !('periodicSync' in reg)) throw Object.assign(new Error('unsupported'), { userMessage: 'This browser cannot show alerts while MY P.A. is closed.' });
  try {
    await reg.periodicSync.register(BG_TAG, { minInterval: 6 * HOUR });
  } catch {
    throw Object.assign(new Error('periodic sync refused'), { userMessage: 'Your browser did not allow background checks. Install MY P.A. as an app (Chrome or Edge) and try again.' });
  }
  localStorage.setItem(BG_PREF, store.currentUid());
  await syncBackgroundPlan(opts);
}

/** Turns closed-app alerts off for this device and deletes the stored list. */
export async function disableBackground() {
  try { localStorage.removeItem(BG_PREF); } catch { /* ignore */ }
  try { const reg = await swRegistration(); if (reg && reg.periodicSync) await reg.periodicSync.unregister(BG_TAG); } catch { /* ignore */ }
  try { await idbDel('plan'); await idbDel('shown'); } catch { /* ignore */ }
}

/** Sign-out: remove everything this feature kept on the device (keeps nothing about the account). */
export async function clearBackgroundOnSignOut() {
  try { await idbDel('plan'); await idbDel('shown'); } catch { /* ignore */ }
  try { const reg = await swRegistration(); if (reg && reg.periodicSync) await reg.periodicSync.unregister(BG_TAG); } catch { /* ignore */ }
}

/** True when the service worker already showed this alert while the app was closed. */
export async function shownInBackground(tag) {
  if (!bgEnabled()) return false;
  try { const shown = await idbGet('shown'); return Array.isArray(shown) && shown.includes(tag); } catch { return false; }
}

/** Records an alert the open app has shown, so the service worker does not show it again later. */
export async function rememberShown(tag) {
  if (!bgEnabled()) return;
  try {
    const shown = (await idbGet('shown')) || [];
    if (!shown.includes(tag)) await idbSet('shown', [...shown, tag].slice(-200));
  } catch { /* ignore */ }
}

export const _test = { isLeap };
