// Time-zone aware date helpers and recurrence expansion.
// All instants are stored as epoch milliseconds. Calendar maths happens on "day keys"
// (YYYY-MM-DD) in the user's chosen time zone, so a schedule shows on the right day
// even when the device is set to a different zone.

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTHS_SHORT = MONTHS.map((m) => m.slice(0, 3));
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DAYS_SHORT = DAYS.map((d) => d.slice(0, 3));
export { MONTHS, MONTHS_SHORT, DAYS, DAYS_SHORT };

export const MIN = 60000;
export const HOUR = 3600000;
export const DAY = 86400000;

export const deviceTz = (() => {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; }
})();

const prefs = { tz: deviceTz, dateFormat: 'D MMM YYYY', timeFormat: '12h', weekStart: 1 };
export function setTimePrefs(p = {}) {
  if (p.tz && isValidTz(p.tz)) prefs.tz = p.tz;
  if (p.dateFormat) prefs.dateFormat = p.dateFormat;
  if (p.timeFormat) prefs.timeFormat = p.timeFormat;
  if (p.weekStart === 0 || p.weekStart === 1) prefs.weekStart = p.weekStart;
  fmtCache.clear();
}
export function timePrefs() { return { ...prefs }; }

export function isValidTz(tz) {
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; }
}

export function allTimeZones() {
  try { return Intl.supportedValuesOf('timeZone'); } catch { return [deviceTz, 'UTC']; }
}

const fmtCache = new Map();
function partsFormatter(tz) {
  if (!fmtCache.has(tz)) {
    fmtCache.set(tz, new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
      hour: 'numeric', minute: 'numeric', second: 'numeric', weekday: 'short'
    }));
  }
  return fmtCache.get(tz);
}

/** Wall-clock parts of an instant in a time zone. m is 1-12, dow is 0 (Sun) - 6. */
export function parts(ms, tz = prefs.tz) {
  const out = {};
  for (const p of partsFormatter(tz).formatToParts(new Date(ms))) {
    if (p.type === 'weekday') out.dow = DAYS_SHORT.indexOf(p.value);
    else if (p.type !== 'literal') out[p.type] = parseInt(p.value, 10);
  }
  return { y: out.year, m: out.month, d: out.day, h: out.hour === 24 ? 0 : out.hour, mi: out.minute, s: out.second, dow: out.dow };
}

export function offsetAt(ms, tz = prefs.tz) {
  const p = parts(ms, tz);
  const asUtc = Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s);
  return asUtc - (ms - (ms % 1000 + 1000) % 1000);
}

/** The instant at which the wall clock in `tz` reads y-m-d h:mi. */
export function fromParts(y, m, d, h = 0, mi = 0, tz = prefs.tz) {
  const guess = Date.UTC(y, m - 1, d, h, mi);
  let ms = guess - offsetAt(guess, tz);
  const off2 = offsetAt(ms, tz);
  ms = guess - off2;
  return ms;
}

const pad = (n, w = 2) => String(n).padStart(w, '0');

export function keyFromYMD(y, m, d) { return `${y}-${pad(m)}-${pad(d)}`; }
export function dayKey(ms, tz = prefs.tz) { const p = parts(ms, tz); return keyFromYMD(p.y, p.m, p.d); }
export function todayKey() { return dayKey(Date.now()); }
export function parseKey(key) {
  const [y, m, d] = String(key).split('-').map((n) => parseInt(n, 10));
  return { y, m, d };
}
export function isKey(s) { return /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')); }
export function addDays(key, n) {
  const { y, m, d } = parseKey(key);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return keyFromYMD(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}
export function addMonthsClamped(y, m, d, n) {
  const total = (y * 12 + (m - 1)) + n;
  const ny = Math.floor(total / 12), nm = (total % 12) + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return { y: ny, m: nm, d: Math.min(d, last) };
}
export function dowOfKey(key) { const { y, m, d } = parseKey(key); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); }
export function daysBetween(a, b) {
  const pa = parseKey(a), pb = parseKey(b);
  return Math.round((Date.UTC(pb.y, pb.m - 1, pb.d) - Date.UTC(pa.y, pa.m - 1, pa.d)) / DAY);
}
export function startOfDay(keyOrMs) {
  const k = typeof keyOrMs === 'string' ? keyOrMs : dayKey(keyOrMs);
  const { y, m, d } = parseKey(k);
  return fromParts(y, m, d, 0, 0);
}
export function endOfDay(keyOrMs) {
  const k = typeof keyOrMs === 'string' ? keyOrMs : dayKey(keyOrMs);
  return startOfDay(addDays(k, 1));
}

export function monthGrid(y, m, weekStart = prefs.weekStart) {
  const first = keyFromYMD(y, m, 1);
  const lead = (dowOfKey(first) - weekStart + 7) % 7;
  const start = addDays(first, -lead);
  return Array.from({ length: 42 }, (_, i) => addDays(start, i));
}

export function weekKeys(key, weekStart = prefs.weekStart) {
  const lead = (dowOfKey(key) - weekStart + 7) % 7;
  const start = addDays(key, -lead);
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}

export function weekdayOrder(weekStart = prefs.weekStart) {
  return Array.from({ length: 7 }, (_, i) => (weekStart + i) % 7);
}

// ---------- formatting ----------

export function fmtDate(v, fmt = prefs.dateFormat) {
  if (v === null || v === undefined || v === '') return '';
  const p = typeof v === 'string' && isKey(v) ? { ...parseKey(v), dow: dowOfKey(v) } : parts(v);
  switch (fmt) {
    case 'DD/MM/YYYY': return `${pad(p.d)}/${pad(p.m)}/${p.y}`;
    case 'MM/DD/YYYY': return `${pad(p.m)}/${pad(p.d)}/${p.y}`;
    case 'YYYY-MM-DD': return `${p.y}-${pad(p.m)}-${pad(p.d)}`;
    case 'ddd, D MMM YYYY': return `${DAYS_SHORT[p.dow]}, ${p.d} ${MONTHS_SHORT[p.m - 1]} ${p.y}`;
    default: return `${p.d} ${MONTHS_SHORT[p.m - 1]} ${p.y}`;
  }
}

export function fmtTime(ms, fmt = prefs.timeFormat) {
  if (ms === null || ms === undefined || ms === '') return '';
  const p = parts(ms);
  if (fmt === '24h') return `${pad(p.h)}:${pad(p.mi)}`;
  const h12 = p.h % 12 || 12;
  return `${h12}:${pad(p.mi)} ${p.h < 12 ? 'AM' : 'PM'}`;
}

export function fmtDateTime(ms) {
  if (!ms) return '';
  return `${fmtDate(ms)}, ${fmtTime(ms)}`;
}

export function fmtDayLong(key) {
  const { y, m, d } = parseKey(key);
  return `${DAYS[dowOfKey(key)]}, ${d} ${MONTHS[m - 1]} ${y}`;
}

export function fmtMonthYear(y, m) { return `${MONTHS[m - 1]} ${y}`; }

export function fmtShortDay(key) {
  const { m, d } = parseKey(key);
  return `${DAYS_SHORT[dowOfKey(key)]} ${d} ${MONTHS_SHORT[m - 1]}`;
}

export function fmtRelative(ms, now = Date.now()) {
  if (!ms) return '';
  const diff = ms - now;
  const abs = Math.abs(diff);
  const fut = diff > 0;
  if (abs < 45 * 1000) return 'just now';
  if (abs < 60 * MIN) { const n = Math.round(abs / MIN); return fut ? `in ${n} min` : `${n} min ago`; }
  if (abs < 24 * HOUR) { const n = Math.round(abs / HOUR); return fut ? `in ${n} h` : `${n} h ago`; }
  const dk = daysBetween(todayKey(), dayKey(ms));
  if (dk === 1) return 'tomorrow';
  if (dk === -1) return 'yesterday';
  if (Math.abs(dk) < 7) return fut ? `in ${dk} days` : `${-dk} days ago`;
  return fmtDate(ms);
}

export function fmtRange(start, end, allDay) {
  if (!start) return '';
  if (allDay) {
    const lastKey = end ? addDays(dayKey(end - 1), 0) : dayKey(start);
    const sk = dayKey(start);
    return sk === lastKey ? `${fmtDate(sk)} · All day` : `${fmtDate(sk)} – ${fmtDate(lastKey)} · All day`;
  }
  if (!end || end === start) return fmtDateTime(start);
  if (dayKey(start) === dayKey(end)) return `${fmtDate(start)}, ${fmtTime(start)} – ${fmtTime(end)}`;
  return `${fmtDateTime(start)} – ${fmtDateTime(end)}`;
}

export function fmtMinutes(m) {
  if (m === 0) return 'At start time';
  if (m < 60) return `${m} min before`;
  if (m < 1440) return `${m / 60} h before`;
  if (m % 10080 === 0) return `${m / 10080} week${m === 10080 ? '' : 's'} before`;
  return `${m / 1440} day${m === 1440 ? '' : 's'} before`;
}

// ---------- form inputs (interpreted in the user's zone) ----------

export function toInputDateTime(ms) {
  if (!ms) return '';
  const p = parts(ms);
  return `${p.y}-${pad(p.m)}-${pad(p.d)}T${pad(p.h)}:${pad(p.mi)}`;
}
export function fromInputDateTime(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(String(s || ''));
  if (!m) return null;
  return fromParts(+m[1], +m[2], +m[3], +m[4], +m[5]);
}
export function toInputDate(v) {
  if (!v) return '';
  return typeof v === 'string' && isKey(v) ? v : dayKey(v);
}
export function toInputTime(ms) {
  if (!ms && ms !== 0) return '';
  const p = parts(ms);
  return `${pad(p.h)}:${pad(p.mi)}`;
}
export function combineDateTime(dateKey, time) {
  if (!isKey(dateKey)) return null;
  const { y, m, d } = parseKey(dateKey);
  const t = /^(\d{2}):(\d{2})/.exec(time || '00:00');
  return fromParts(y, m, d, t ? +t[1] : 0, t ? +t[2] : 0);
}

// ---------- recurrence ----------
// rec = { freq: 'none'|'daily'|'weekly'|'monthly'|'yearly', interval: n, days: [0-6] (weekly),
//         until: 'YYYY-MM-DD' | null, count: n | null }

export function describeRecurrence(rec) {
  if (!rec || !rec.freq || rec.freq === 'none') return 'Does not repeat';
  const n = Math.max(1, rec.interval || 1);
  const unit = { daily: 'day', weekly: 'week', monthly: 'month', yearly: 'year' }[rec.freq];
  let s = n === 1 ? `Every ${unit}` : `Every ${n} ${unit}s`;
  if (rec.freq === 'weekly' && rec.days && rec.days.length) s += ' on ' + rec.days.slice().sort().map((d) => DAYS_SHORT[d]).join(', ');
  if (rec.until) s += `, until ${fmtDate(rec.until)}`;
  else if (rec.count) s += `, ${rec.count} times`;
  return s;
}

/**
 * Occurrences of an event that overlap [from, to).
 * ev = { start, end, allDay, recurrence, exceptions: [dayKey] }
 * Returns [{ start, end, key, index }].
 */
export function occurrences(ev, from, to, limit = 1000) {
  const out = [];
  if (!ev || !ev.start) return out;
  const dur = Math.max(0, (ev.end || ev.start) - ev.start);
  const rec = ev.recurrence;
  const skip = new Set(ev.exceptions || []);
  const overlaps = (s) => s < to && (s + dur > from || (dur === 0 && s >= from));
  if (!rec || !rec.freq || rec.freq === 'none') {
    if (overlaps(ev.start)) out.push({ start: ev.start, end: ev.start + dur, key: dayKey(ev.start), index: 0 });
    return out;
  }
  const base = parts(ev.start);
  const interval = Math.max(1, rec.interval || 1);
  const until = rec.until && isKey(rec.until) ? endOfDay(rec.until) : Infinity;
  const count = rec.count && rec.count > 0 ? rec.count : Infinity;
  const baseKey = keyFromYMD(base.y, base.m, base.d);
  let index = 0;

  const emit = (key) => {
    const { y, m, d } = parseKey(key);
    const s = fromParts(y, m, d, base.h, base.mi);
    if (s > until || index >= count) return false;
    const i = index++;
    if (s >= to) return false;
    if (!skip.has(key) && overlaps(s)) out.push({ start: s, end: s + dur, key, index: i });
    return out.length < limit;
  };

  let guard = 0;
  if (rec.freq === 'daily') {
    // Jump close to the range when the series has no count limit (counts need every index).
    let n = 0;
    if (count === Infinity) {
      const gap = Math.floor((from - dur - ev.start) / (DAY * interval)) - 2;
      if (gap > 0) n = gap;
    }
    index = n;
    for (; guard < 20000; n++, guard++) {
      if (emit(addDays(baseKey, n * interval)) === false) break;
    }
  } else if (rec.freq === 'weekly') {
    const days = (rec.days && rec.days.length ? rec.days : [base.dow]).slice().sort((a, b) => a - b);
    const weekStartKey = addDays(baseKey, -base.dow); // Sunday of the first week
    let w = 0;
    if (count === Infinity) {
      const gap = Math.floor((from - dur - ev.start) / (7 * DAY * interval)) - 2;
      if (gap > 0) w = gap;
    }
    let stop = false;
    for (; guard < 5000 && !stop; w++, guard++) {
      const wk = addDays(weekStartKey, w * 7 * interval);
      for (const d of days) {
        const key = addDays(wk, d);
        if (key < baseKey) continue;
        if (emit(key) === false) { stop = true; break; }
      }
    }
  } else if (rec.freq === 'monthly' || rec.freq === 'yearly') {
    const step = rec.freq === 'monthly' ? interval : interval * 12;
    for (let n = 0; guard < 3000; n++, guard++) {
      const p = addMonthsClamped(base.y, base.m, base.d, n * step);
      if (emit(keyFromYMD(p.y, p.m, p.d)) === false) break;
    }
  }
  return out;
}

/** Next occurrence starting at or after `after`. */
export function nextOccurrence(ev, after = Date.now(), horizonDays = 800) {
  const list = occurrences(ev, after, after + horizonDays * DAY, 4);
  return list.find((o) => o.start >= after) || null;
}
