// Birthdays: a yearly birthday calendar with reminders before and on the day.
// Birthdays repeat every year; alerts go through the shared reminder engine, so they also appear
// in Reminders → Coming up, the Notifications centre, the dashboard and as browser pop-ups.
import * as store from '../core/store.js';
import * as engine from '../core/reminders.js';
import * as B from '../core/birthdays.js';
import { html, raw, mount, sortBy, matches, groupBy } from '../core/utils.js';
import { icon } from '../core/icons.js';
import { formModal, field, openModal, confirmDialog, toast, toastError, emptyState, menu, badge, avatar } from '../core/ui.js';
import { todayKey, parseKey, keyFromYMD, addMonthsClamped, monthGrid, weekdayOrder, fmtMonthYear, fmtTime, daysBetween, isKey, MONTHS, DAYS_SHORT } from '../core/time.js';
import { promptInstall, isInstalled } from '../core/install.js';

export async function render(ctx) {
  const { root, params } = ctx;
  const tk = todayKey();
  const ui = {
    tab: ['upcoming', 'calendar', 'all'].includes(params.tab) ? params.tab : 'upcoming',
    month: isKey(params.date) ? params.date.slice(0, 8) + '01' : tk.slice(0, 8) + '01',
    q: '', sort: 'date'
  };

  mount(root, html`
    <div class="page-header">
      <div><h1>Birthdays</h1><div class="sub">A birthday calendar that repeats every year, with reminders before and on the day.</div></div>
      <div class="page-actions"><a class="btn" href="#/settings?tab=notifications">${icon('settings')} Notification settings</a><button class="btn btn-primary" data-action="new">${icon('plus')} Add birthday</button></div>
    </div>
    <div data-perm></div>
    <div data-today></div>
    <div class="tabs" data-tabs>
      <button type="button" data-tab="upcoming">${icon('calendarClock', 'sm')} Upcoming</button>
      <button type="button" data-tab="calendar">${icon('calendar', 'sm')} Calendar</button>
      <button type="button" data-tab="all">${icon('cake', 'sm')} All birthdays <span class="n" data-n></span></button>
    </div>
    <div data-body></div>
    <div data-bg></div>`);

  const body = root.querySelector('[data-body]');
  root.querySelector('[data-tabs]').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tab]');
    if (!b) return;
    ui.tab = b.dataset.tab;
    ctx.setQuery({ tab: ui.tab === 'upcoming' ? '' : ui.tab });
    draw();
  });

  ctx.actions({
    new: () => editBirthday(null),
    open: (el, e) => { if (e.target.closest('.menu-wrap, [data-action="celebrate"]')) return; showBirthday(el.dataset.id); },
    edit: (el) => editBirthday(el.dataset.id),
    delete: (el) => deleteBirthday(el.dataset.id).catch(toastError),
    celebrate: async (el) => { await toggleCelebrated(el.dataset.id, Number(el.dataset.year), el.dataset.on !== '0'); },
    'add-on': (el) => { if (!el.dataset.key) return; const { m, d } = parseKey(el.dataset.key); editBirthday(null, { day: d, month: m }); },
    prev: () => { const { y, m } = parseKey(ui.month); const n = addMonthsClamped(y, m, 1, -1); ui.month = keyFromYMD(n.y, n.m, 1); draw(); },
    next: () => { const { y, m } = parseKey(ui.month); const n = addMonthsClamped(y, m, 1, 1); ui.month = keyFromYMD(n.y, n.m, 1); draw(); },
    'this-month': () => { ui.month = tk.slice(0, 8) + '01'; draw(); },
    sort: (el) => { ui.sort = el.dataset.sort; draw(); },
    perm: async () => {
      const r = await engine.requestBrowserPermission();
      toast(r === 'granted' ? 'Browser notifications are on for this device.' : 'Browser notifications were not allowed. You can change this in your browser settings.', r === 'granted' ? 'success' : 'warning');
      drawPerm(); drawBackground();
    },
    'bg-on': async () => {
      try { await B.enableBackground({ allowed: engine.browserAllowed('birthday') }); toast('Birthday alerts will also come while MY P.A. is closed on this device.', 'success', 6000); }
      catch (e) { toastError(e); }
      drawBackground();
    },
    'bg-off': async () => { await B.disableBackground(); toast('Closed-app birthday alerts are off for this device.', 'success'); drawBackground(); },
    install: () => promptInstall()
  });

  const list = () => store.all('birthdays').filter((b) => b.name && B.validDate(b.day, b.month));

  function drawPerm() {
    const p = engine.browserPermission();
    const el = root.querySelector('[data-perm]');
    if (p === 'default') {
      mount(el, html`<div class="banner warning">${icon('bell')}<div class="grow small">Turn on browser notifications to get birthday pop-ups on this device.</div><button class="btn btn-sm btn-primary" data-action="perm">Turn on</button></div>`);
    } else if (p === 'denied') {
      mount(el, html`<div class="banner warning">${icon('bell')}<div class="grow small">Browser notifications are blocked for this site, so birthday alerts appear only inside MY P.A. To get pop-ups, allow notifications in your browser’s site settings.</div></div>`);
    } else mount(el, html``);
  }

  function drawToday() {
    const el = root.querySelector('[data-today]');
    const today = list().filter((b) => B.dateIn(b, parseKey(tk).y) === tk);
    if (!today.length) { mount(el, html``); return; }
    const y = parseKey(tk).y;
    mount(el, html`<div class="bday-today">${today.map((b) => {
      const age = B.ageIn(b, y);
      const done = B.isCelebrated(b, y);
      return html`<div class="bday-today-card">
        <div class="bday-today-icon">${icon('cake')}</div>
        <div class="grow"><div class="bday-today-title">It’s ${b.name}’s birthday today${age ? html` — turning <b>${age}</b>` : ''}!</div>
          <div class="small muted">${done ? 'Marked as celebrated. 🎉' : 'Send your wishes, then mark it as celebrated.'}</div></div>
        ${done ? html`<button class="btn btn-sm" data-action="celebrate" data-id="${b.id}" data-year="${y}" data-on="0">${icon('checkCircle', 'sm')} Celebrated</button>`
          : html`<button class="btn btn-sm btn-primary" data-action="celebrate" data-id="${b.id}" data-year="${y}">${icon('sparkles', 'sm')} Mark as celebrated</button>`}
      </div>`;
    })}</div>`);
  }

  function row(b, occ = B.nextBirthday(b, tk)) {
    const { m, d } = parseKey(occ.key);
    const done = B.isCelebrated(b, occ.year);
    return html`<div class="list-item clickable" data-action="open" data-id="${b.id}">
      <div class="bday-tile ${occ.days === 0 ? 'today' : ''}"><b>${d}</b><span>${MONTHS[m - 1].slice(0, 3)}</span></div>
      <div class="main-text"><div class="title truncate">${b.name} ${b.relationship ? badge(b.relationship, 'pink') : ''}</div>
        <div class="meta">${B.fmtOccurrence(occ.key)} · ${B.fmtWhen(occ.days)}${occ.age ? ` · turns ${occ.age}` : ''}</div></div>
      ${done ? badge('Celebrated', 'success') : ''}
      ${menu([{ action: 'edit', id: b.id, label: 'Edit', icon: 'edit' }, '-', { action: 'delete', id: b.id, label: 'Delete', icon: 'trash', danger: true }])}
    </div>`;
  }

  function empty() {
    return emptyState({ icon: 'cake', title: 'No birthdays yet', text: 'Add the birthdays of the people who matter to you. MY P.A. reminds you every year — the day before, just before it starts, and on the day.', action: html`<button class="btn btn-primary" data-action="new">${icon('plus')} Add birthday</button>` });
  }

  function drawUpcoming() {
    const items = sortBy(list().map((b) => ({ b, occ: B.nextBirthday(b, tk) })), (x) => x.occ.days);
    if (!items.length) { mount(body, empty()); return; }
    const groups = groupBy(items, (x) => x.occ.key.slice(0, 7));
    mount(body, html`${Array.from(groups.entries()).map(([ym, xs]) => {
      const { y, m } = parseKey(ym + '-01');
      return html`<div class="section-title"><h3>${ym === tk.slice(0, 7) ? 'This month' : fmtMonthYear(y, m)}</h3><span class="faint small">${xs.length} birthday${xs.length === 1 ? '' : 's'}</span></div>
        <div class="card"><div class="list">${xs.map((x) => row(x.b, x.occ))}</div></div>`;
    })}`);
  }

  function drawCalendar() {
    const { y, m } = parseKey(ui.month);
    const days = monthGrid(y, m);
    const all = list();
    const byDay = new Map();
    for (const k of days) {
      const ky = parseKey(k).y;
      const hits = all.filter((b) => B.dateIn(b, ky) === k);
      if (hits.length) byDay.set(k, sortBy(hits, (b) => b.name.toLowerCase()));
    }
    const inMonth = Array.from(byDay.entries()).filter(([k]) => parseKey(k).m === m);
    const count = inMonth.reduce((n, [, xs]) => n + xs.length, 0);
    mount(body, html`
      <div class="cal-toolbar">
        <div class="row gap-xs">
          <button class="icon-btn bordered" data-action="prev" aria-label="Previous month">${icon('chevronLeft')}</button>
          <button class="btn btn-sm" data-action="this-month">This month</button>
          <button class="icon-btn bordered" data-action="next" aria-label="Next month">${icon('chevronRight')}</button>
        </div>
        <div class="cal-title">${fmtMonthYear(y, m)}</div>
        <div class="grow"></div><span class="faint small">${count === 1 ? '1 birthday' : `${count} birthdays`} in ${MONTHS[m - 1]}</span>
      </div>
      <div class="month bday-month">
        ${weekdayOrder().map((d) => html`<div class="dow">${DAYS_SHORT[d]}</div>`)}
        ${days.map((k) => {
          const xs = byDay.get(k) || [];
          return html`<div class="cell ${parseKey(k).m !== m ? 'other' : ''} ${k === tk ? 'today' : ''}" data-action="add-on" data-key="${k}" title="Add a birthday on ${parseKey(k).d} ${MONTHS[parseKey(k).m - 1]}">
            <div class="dnum">${parseKey(k).d}</div>
            ${xs.slice(0, 3).map((b) => html`<div class="ev-chip bday-chip" data-action="open" data-id="${b.id}" title="${b.name}">${icon('cake', 'sm')} ${b.name}</div>`)}
            ${xs.length > 3 ? html`<div class="ev-more">+${xs.length - 3} more</div>` : ''}
          </div>`;
        })}
      </div>
      ${inMonth.length ? html`<div class="section-title"><h3>In ${MONTHS[m - 1]}</h3></div>
        <div class="card"><div class="list">${inMonth.flatMap(([k, xs]) => xs.map((b) => row(b, { key: k, year: y, age: B.ageIn(b, y), days: daysBetween(tk, k) })))}</div></div>` : ''}`);
  }

  function drawAll() {
    const items = list().filter((b) => matches(ui.q, b.name, b.relationship, b.notes));
    const sorted = ui.sort === 'name' ? sortBy(items, (b) => b.name.toLowerCase()) : sortBy(items, (b) => b.month * 100 + b.day);
    mount(body, html`<div class="toolbar"><div class="input-icon">${icon('search')}<input class="input" placeholder="Search by name, relationship or notes…" data-q value="${ui.q}" aria-label="Search birthdays"></div>
        <div class="grow"></div><span class="faint small">Sort</span>
        <button class="btn btn-sm ${ui.sort === 'date' ? 'btn-soft' : ''}" data-action="sort" data-sort="date">By date</button>
        <button class="btn btn-sm ${ui.sort === 'name' ? 'btn-soft' : ''}" data-action="sort" data-sort="name">By name</button></div>
      ${sorted.length ? html`<div class="card"><div class="list">${sorted.map((b) => row(b))}</div></div>` : (list().length ? emptyState({ icon: 'search', title: 'No matches', text: 'Try a different name.', small: true }) : empty())}`);
    const q = body.querySelector('[data-q]');
    q.addEventListener('input', () => { ui.q = q.value; const pos = q.selectionStart; drawAll(); const nq = body.querySelector('[data-q]'); nq.focus(); nq.setSelectionRange(pos, pos); });
  }

  async function drawBackground() {
    const el = root.querySelector('[data-bg]');
    const st = await B.bgStatus();
    const blocked = engine.browserPermission() === 'denied';
    const text = {
      unsupported: html`This browser can’t show alerts while MY P.A. is closed (Safari, Firefox, iPhone and iPad don’t allow it for web apps). You’ll get alerts while MY P.A. is open, and anything you missed appears in Notifications the next time you open it.`,
      'needs-notifications': blocked ? html`Browser notifications are blocked for this site, so alerts can’t appear while MY P.A. is closed. Allow notifications in your browser’s site settings to use this.`
        : html`To get birthday alerts while MY P.A. is closed, first turn on browser notifications for this device.`,
      'needs-install': html`On Chrome and Edge, an <b>installed</b> MY P.A. can show birthday alerts even when it is closed. ${isInstalled() ? 'Your browser has not allowed background checks for this app yet; it usually does after you have used the app for a while.' : 'Install MY P.A. as an app on this device to allow it.'}`,
      ready: html`This device can show birthday alerts while MY P.A. is closed. Your browser decides how often it checks (usually every few hours), so these alerts can arrive later than the set time. While MY P.A. is open, alerts arrive on time.`,
      on: html`<b>On for this device.</b> Birthday alerts can appear even when MY P.A. is closed. Your browser decides how often it checks (usually every few hours), so these alerts can arrive later than the set time. To make this possible, the names and messages of the next week’s birthday alerts are kept on this device only, and deleted when you sign out or turn this off.`
    }[st];
    const action = {
      'needs-notifications': blocked ? '' : html`<button class="btn btn-sm btn-primary" data-action="perm">Turn on notifications</button>`,
      'needs-install': isInstalled() ? '' : html`<button class="btn btn-sm btn-primary" data-action="install">${icon('download', 'sm')} Install app</button>`,
      ready: html`<button class="btn btn-sm btn-primary" data-action="bg-on">Turn on</button>`,
      on: html`<button class="btn btn-sm" data-action="bg-off">Turn off</button>`
    }[st] || '';
    mount(el, html`<div class="card pad mt-3 bday-bg"><div class="row start wrap gap-lg">
      <div class="stat-icon tone-pink" style="width:40px;height:40px">${icon('bell')}</div>
      <div class="grow"><h3>Alerts while MY P.A. is closed</h3><p class="small muted mt-1">${text}</p></div>
      ${action ? html`<div>${action}</div>` : ''}</div></div>`);
  }

  function draw() {
    root.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('active', b.dataset.tab === ui.tab));
    root.querySelector('[data-n]').textContent = list().length || '';
    drawPerm();
    drawToday();
    if (ui.tab === 'calendar') drawCalendar();
    else if (ui.tab === 'all') drawAll();
    else drawUpcoming();
  }

  draw();
  drawBackground();
  ctx.watch(['birthdays', 'profile'], draw);

  // One-time parameters from links and notifications: open=, new=, celebrate= (with year=).
  const { open, celebrate, year, new: isNew } = params;
  if (isNew || open || celebrate) ctx.setQuery({ tab: ui.tab === 'upcoming' ? '' : ui.tab });
  await store.whenReady(['birthdays']);
  if (celebrate && /^\d{4}$/.test(year || '') && store.get('birthdays', celebrate)) await toggleCelebrated(celebrate, Number(year), true);
  else if (open && store.get('birthdays', open)) showBirthday(open);
  else if (isNew) editBirthday(null);
}

async function toggleCelebrated(id, year, on) {
  const b = store.get('birthdays', id);
  if (!b) return;
  if (on && B.isCelebrated(b, year)) { toast(`${b.name}’s birthday is already marked as celebrated.`, 'info'); return; }
  await B.setCelebrated(id, year, on);
  toast(on ? `🎉 ${b.name}’s birthday is marked as celebrated.` : `${b.name}’s birthday is no longer marked as celebrated.`, 'success');
}

function showBirthday(id) {
  const b = store.get('birthdays', id);
  if (!b) return;
  const tk = todayKey();
  const occ = B.currentOccurrence(b, tk);
  const next = B.nextBirthday(b, tk);
  const done = B.isCelebrated(b, occ.year);
  const alerts = B.alertsOf(b);
  const time = B.parseTime(b.time);
  // Until the next birthday arrives, they are one year younger than the age they turn then.
  const ageNow = b.year ? next.year - b.year - (next.days === 0 ? 0 : 1) : null;
  const m = openModal({
    title: b.name, icon: 'cake',
    body: html`<div class="row mb-2">${avatar(b.name, '', 'lg')}<div><h2>${b.name}</h2>
        <div class="muted">${B.fmtBirthday(b)}${b.relationship ? ` · ${b.relationship}` : ''}</div></div></div>
      <div class="banner ${next.days === 0 ? 'success' : 'info'}">${icon('cake')}<div class="grow">
        ${next.days === 0 ? html`<b>Today!</b>${next.age ? ` ${b.name} turns ${next.age}.` : ''}` : html`<b>${B.fmtWhen(next.days)}</b> — ${B.fmtOccurrence(next.key)} ${next.year}${next.age ? ` · turns ${next.age}` : ''}`}</div></div>
      <div class="kv">
        <div class="k">Birthday</div><div class="v">${B.fmtBirthday(b)}${b.month === 2 && b.day === 29 ? ' (28 February in years that are not leap years)' : ''}</div>
        ${b.year ? html`<div class="k">Age now</div><div class="v">${ageNow > 0 ? ageNow : 'Under 1'}</div>` : ''}
        <div class="k">Celebration time</div><div class="v">${time.h === 0 && time.mi === 0 ? 'Midnight — when the day begins' : fmtTime(B.startsAt(b, next.year))}</div>
        <div class="k">Reminders</div><div class="v">${alerts.length ? B.ALERTS.filter((a) => alerts.includes(a.value)).map((a) => a.label).join(', ') : 'None'}</div>
        ${b.notes ? html`<div class="k">Notes</div><div class="v">${b.notes}</div>` : ''}
        <div class="k">Celebrated</div><div class="v">${(b.celebratedYears || []).length ? [...b.celebratedYears].sort((a, c) => c - a).join(', ') : 'Not yet'}</div>
      </div>`,
    footer: html`<div class="left"><button class="btn btn-sm" data-do="delete">${icon('trash', 'sm')} Delete</button></div>
      <button class="btn btn-sm" data-do="edit">${icon('edit', 'sm')} Edit</button>
      ${done ? html`<button class="btn btn-sm" data-do="uncelebrate">${icon('checkCircle', 'sm')} Celebrated ${occ.year}</button>`
        : html`<button class="btn btn-sm btn-primary" data-do="celebrate" title="Stops the remaining reminders for ${occ.year}">${icon('sparkles', 'sm')} Mark ${occ.year} as celebrated</button>`}`
  });
  m.dlg.addEventListener('click', (e) => {
    const t = e.target.closest('[data-do]');
    if (!t) return;
    m.close();
    if (t.dataset.do === 'edit') editBirthday(id);
    if (t.dataset.do === 'delete') deleteBirthday(id).catch(toastError);
    if (t.dataset.do === 'celebrate') toggleCelebrated(id, occ.year, true).catch(toastError);
    if (t.dataset.do === 'uncelebrate') toggleCelebrated(id, occ.year, false).catch(toastError);
  });
}

async function deleteBirthday(id) {
  const b = store.get('birthdays', id);
  if (!b) return;
  if (!(await confirmDialog({ title: `Delete ${b.name}’s birthday?`, message: 'It moves to the recycle bin, and its reminders stop. You can restore it from there.', confirmLabel: 'Delete', danger: true }))) return;
  await store.softDelete('birthdays', id);
  toast('Moved to the recycle bin.', 'success');
}

export function editBirthday(id, preset = {}) {
  const b = id ? store.get('birthdays', id) : null;
  const d = b || { day: preset.day || '', month: preset.month || '', year: null, relationship: '', time: '00:00', alerts: B.DEFAULT_ALERTS, notes: '' };
  const alerts = B.alertsOf(d);
  const thisYear = new Date().getFullYear();
  return formModal({
    title: b ? 'Edit birthday' : 'Add birthday', icon: 'cake', submitLabel: b ? 'Save changes' : 'Save birthday',
    body: html`
      ${field({ label: 'Name', name: 'name', required: true, value: d.name || '', placeholder: 'Whose birthday is it?', attrs: 'maxlength="120" autofocus' })}
      <div class="form-row three">
        ${field({ label: 'Day', name: 'day', type: 'select', required: true, value: String(d.day || ''), options: [{ value: '', label: 'Day' }, ...Array.from({ length: 31 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))] })}
        ${field({ label: 'Month', name: 'month', type: 'select', required: true, value: String(d.month || ''), options: [{ value: '', label: 'Month' }, ...MONTHS.map((mn, i) => ({ value: String(i + 1), label: mn }))] })}
        ${field({ label: 'Year (optional)', name: 'year', type: 'number', value: d.year || '', placeholder: 'e.g. 1995', min: 1900, max: thisYear, hint: 'Shows the age they turn.' })}
      </div>
      <div class="form-row">
        ${field({ label: 'Relationship', name: 'relationship', type: 'select', value: d.relationship || '', options: [{ value: '', label: 'Not set' }, ...B.RELATIONS] })}
        ${field({ label: 'Celebration time', name: 'time', type: 'time', value: d.time || '00:00', hint: 'Reminders count back from this time. 00:00 is the moment the day begins; or use the time of the party.' })}
      </div>
      <div class="field"><label>Remind me</label>
        <div class="bday-alerts">${B.ALERTS.map((a) => html`<label class="check"><input type="checkbox" name="alerts[]" value="${a.value}" ${alerts.includes(a.value) ? raw('checked') : ''}><span>${a.label}</span></label>`)}</div>
        <div class="hint">Alerts appear in Notifications and, if allowed, as pop-ups on your devices — while MY P.A. is open, or later if you missed them.</div></div>
      ${field({ label: 'Notes', name: 'notes', type: 'textarea', rows: 3, value: d.notes || '', placeholder: 'Gift ideas, favourite things, how you usually celebrate…', attrs: 'maxlength="2000"' })}`,
    onSubmit: async (f) => {
      const day = parseInt(f.day, 10), month = parseInt(f.month, 10);
      const year = f.year === '' ? null : parseInt(f.year, 10);
      if (!B.validDate(day, month, year)) {
        toast(year !== null && (year < 1900 || year > thisYear) ? `Enter a year between 1900 and ${thisYear}, or leave it empty.` : `${MONTHS[month - 1] || 'That month'} has no day ${day || ''}${year ? ` in ${year}` : ''}.`, 'warning');
        return false;
      }
      const data = {
        name: f.name.slice(0, 120), day, month, year,
        relationship: B.RELATIONS.includes(f.relationship) ? f.relationship : '',
        time: /^\d{2}:\d{2}$/.test(f.time || '') ? f.time : '00:00',
        alerts: (f.alerts || []).map(Number).filter((n) => B.ALERTS.some((a) => a.value === n)),
        notes: (f.notes || '').slice(0, 2000)
      };
      if (b) { await store.update('birthdays', id, data); toast('Birthday updated.', 'success'); }
      else {
        await store.create('birthdays', { ...data, celebratedYears: [] });
        const occ = B.nextBirthday(data, todayKey());
        toast(`Saved. ${data.name}’s next birthday: ${B.fmtOccurrence(occ.key)} (${B.fmtWhen(occ.days).toLowerCase()}).`, 'success', 6000);
      }
    }
  }).done;
}
