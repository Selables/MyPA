// Personal dashboard: every number here is computed from the user's own records.
import * as store from '../core/store.js';
import * as vault from '../core/crypto.js';
import * as files from '../core/files.js';
import * as reminders from '../core/reminders.js';
import { html, mount, raw, formatBytes, pct, sortBy } from '../core/utils.js';
import { icon } from '../core/icons.js';
import { donut, legend, barChart, progressBar, emptyState, formModal, field, toastError, priorityBadge } from '../core/ui.js';
import { todayKey, startOfDay, endOfDay, addDays, fmtTime, fmtDayLong, fmtDate, fmtRelative, fmtShortDay, dayKey, timePrefs, parts, DAY } from '../core/time.js';
import { agenda, activityStatus, activityBadge, ACTIVITY_STATUSES, STATUS_COLORS, fileIcon, meetingBadge } from './common.js';
import { notifRow } from '../app.js';

const WIDGETS = [
  ['today', 'Today\'s schedule'], ['upcoming', 'Upcoming appointments'], ['activities', 'Pending activities'],
  ['status', 'Activity status'], ['week', 'This week\'s progress'], ['reminders', 'Important reminders'],
  ['engagements', 'Recent engagements'], ['files', 'Recently uploaded files'], ['records', 'Personal records & vault'],
  ['storage', 'Storage utilization'], ['notifications', 'Notification centre']
];

function greeting() {
  const h = parts(Date.now()).h;
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

export async function render(ctx) {
  const { root } = ctx;
  let clock;

  const draw = () => {
    const p = store.profile() || {};
    const hidden = new Set((p.prefs && p.prefs.hiddenWidgets) || []);
    const now = Date.now();
    const tk = todayKey();
    const today = agenda(startOfDay(tk), endOfDay(tk));
    const upcoming = agenda(endOfDay(tk), endOfDay(addDays(tk, 7))).filter((x) => !x.done).slice(0, 7);
    const acts = store.all('activities').filter((a) => !a.archived);
    const open = acts.filter((a) => !['completed', 'cancelled'].includes(activityStatus(a, now)));
    const overdue = open.filter((a) => activityStatus(a, now) === 'overdue');
    const weekStartKey = addDays(tk, -6);
    const completedWeek = acts.filter((a) => a.status === 'completed' && a.completedAt && a.completedAt >= startOfDay(weekStartKey));
    const unread = store.all('notifications').filter((n) => !n.read);
    const used = files.usedBytes(), quota = files.quotaBytes();
    const name = (p.displayName || (ctx.user() && ctx.user().email) || '').split(' ')[0];

    const statusCounts = ACTIVITY_STATUSES.map((s) => ({ label: s.label, color: STATUS_COLORS[s.value], value: acts.filter((a) => activityStatus(a, now) === s.value).length }));
    const weekBars = Array.from({ length: 7 }, (_, i) => {
      const k = addDays(weekStartKey, i);
      const s = startOfDay(k), e = endOfDay(k);
      const doneActs = acts.filter((a) => a.status === 'completed' && a.completedAt >= s && a.completedAt < e).length;
      const doneEvents = agenda(s, e).filter((x) => x.done).length;
      return { label: fmtShortDay(k).split(' ')[0], value: doneActs + doneEvents, color: k === tk ? 'var(--accent)' : 'var(--primary)' };
    });
    const nextReminders = reminders.upcoming(14).slice(0, 6);
    const engagements = sortBy(store.all('meetings').filter((m) => m.start && m.start <= now), 'start', -1).slice(0, 5);
    const recentFiles = sortBy(store.all('files').filter((f) => !f.vault && f.status === 'ready'), 'createdAt', -1).slice(0, 6);
    const vaultCounts = { credential: 0, record: 0, identity: 0, financial: 0 };
    for (const v of store.all('vault')) if (vaultCounts[v.kind] !== undefined) vaultCounts[v.kind]++;
    const secretFiles = store.all('files').filter((f) => f.vault).length;
    const notifs = sortBy(store.all('notifications'), 'createdAt', -1).slice(0, 5);

    const w = (id, cls, body) => hidden.has(id) ? '' : html`<section class="card ${cls}" data-widget="${id}">${body}</section>`;

    mount(root, html`
      <div class="hero">
        <div>
          <h1>${greeting()}${name ? `, ${name}` : ''}</h1>
          <div class="sub">${today.length ? `You have ${today.length} item${today.length > 1 ? 's' : ''} on today's schedule` : 'Nothing scheduled today'}${open.length ? ` · ${open.length} open activit${open.length > 1 ? 'ies' : 'y'}` : ''}${overdue.length ? ` · ${overdue.length} overdue` : ''}.</div>
          <div class="quick-actions">
            <a class="btn btn-sm" href="#/schedule?new=1">${icon('calendar', 'sm')} New schedule</a>
            <a class="btn btn-sm" href="#/activities?new=1">${icon('checkSquare', 'sm')} New activity</a>
            <a class="btn btn-sm" href="#/meetings?new=1">${icon('handshake', 'sm')} Log meeting</a>
            <a class="btn btn-sm" href="#/documents?upload=1">${icon('upload', 'sm')} Upload files</a>
            <a class="btn btn-sm" href="#/memories?new=1">${icon('heart', 'sm')} Add memory</a>
            <a class="btn btn-sm" href="#/passwords?new=1">${icon('key', 'sm')} Save password</a>
            <a class="btn btn-sm" href="#/reminders?new=1">${icon('alarm', 'sm')} Reminder</a>
          </div>
        </div>
        <div class="hero-clock"><div class="time" data-clock>${fmtTime(now)}</div><div class="date">${fmtDayLong(tk)}</div><div class="date small">${timePrefs().tz}</div></div>
      </div>

      <div class="grid cols-4 mb-3">
        <a class="card stat" href="#/schedule" style="color:inherit;text-decoration:none"><div class="stat-icon tone-primary">${icon('calendar')}</div><div><div class="stat-value">${today.length}</div><div class="stat-label">Today's schedules</div></div></a>
        <a class="card stat" href="#/activities" style="color:inherit;text-decoration:none"><div class="stat-icon tone-warning">${icon('target')}</div><div><div class="stat-value">${open.length}</div><div class="stat-label">Pending activities${overdue.length ? html` · <span class="danger-text">${overdue.length} overdue</span>` : ''}</div></div></a>
        <a class="card stat" href="#/reports" style="color:inherit;text-decoration:none"><div class="stat-icon tone-success">${icon('checkCircle')}</div><div><div class="stat-value">${completedWeek.length}</div><div class="stat-label">Completed in 7 days</div></div></a>
        <a class="card stat" href="#/notifications" style="color:inherit;text-decoration:none"><div class="stat-icon tone-violet">${icon('bell')}</div><div><div class="stat-value">${unread.length}</div><div class="stat-label">Unread notifications</div></div></a>
      </div>

      <div class="row between mb-2"><h2>Overview</h2><button class="btn btn-sm btn-ghost" data-action="customize">${icon('settings', 'sm')} Customize</button></div>

      <div class="dash-grid">
        ${w('today', 'w-6', html`<div class="card-header"><h3>${icon('calendar')} Today's schedule</h3><a class="link" href="#/schedule?view=day">Open calendar</a></div>
          <div class="card-body flush">${today.length ? html`<div class="list">${today.map((x) => html`<a class="list-item clickable" style="color:inherit;text-decoration:none" href="${x.type === 'meeting' ? `#/meetings?open=${x.id}` : `#/schedule?date=${tk}&open=${x.id}`}">
            <div class="time-col">${x.allDay ? 'All day' : fmtTime(x.start)}</div><span class="color-dot" style="background:${x.color}"></span>
            <div class="main-text"><div class="title truncate" style="${x.done ? 'text-decoration:line-through;opacity:.6' : ''}">${x.title}</div><div class="meta">${x.type === 'meeting' ? x.category : x.category || 'Schedule'}${x.location ? html`<span class="dot-sep">${x.location}</span>` : ''}</div></div>
            ${x.done ? html`<span class="badge success">Done</span>` : ''}</a>`)}</div>`
            : emptyState({ icon: 'calendar', title: 'A clear day', text: 'Nothing is scheduled for today.', small: true, action: html`<a class="btn btn-sm btn-primary" href="#/schedule?new=1">${icon('plus', 'sm')} Add to schedule</a>` })}</div>`)}

        ${w('upcoming', 'w-6', html`<div class="card-header"><h3>${icon('calendarClock')} Upcoming appointments</h3><a class="link" href="#/schedule?view=list">See all</a></div>
          <div class="card-body flush">${upcoming.length ? html`<div class="list">${upcoming.map((x) => html`<a class="list-item clickable" style="color:inherit;text-decoration:none" href="${x.type === 'meeting' ? `#/meetings?open=${x.id}` : `#/schedule?date=${dayKey(x.start)}&open=${x.id}`}">
            <div class="avatar square tone-${x.type === 'meeting' ? 'accent' : 'primary'}" style="flex-direction:column;line-height:1;font-size:11px"><b style="font-size:14px">${parts(x.start).d}</b>${fmtShortDay(dayKey(x.start)).split(' ')[0]}</div>
            <div class="main-text"><div class="title truncate">${x.title}</div><div class="meta">${x.allDay ? 'All day' : fmtTime(x.start)}<span class="dot-sep">${fmtRelative(x.start)}</span>${x.location ? html`<span class="dot-sep">${x.location}</span>` : ''}</div></div></a>`)}</div>`
            : emptyState({ icon: 'calendarClock', title: 'No upcoming appointments', text: 'Your next seven days are open.', small: true })}</div>`)}

        ${w('activities', 'w-8', html`<div class="card-header"><h3>${icon('target')} Pending activities</h3><a class="link" href="#/activities">Manage</a></div>
          <div class="card-body flush">${open.length ? html`<div class="list">${sortBy(open, (a) => a.deadline || Infinity).slice(0, 6).map((a) => html`<a class="list-item clickable" style="color:inherit;text-decoration:none" href="#/activities?open=${a.id}">
            <div class="main-text"><div class="row gap-sm"><span class="title truncate">${a.title}</span>${activityBadge(a)}</div>
              <div class="meta">${a.deadline ? html`Due ${fmtDate(a.deadline)} · ${fmtRelative(a.deadline)}` : 'No deadline'}${a.category ? html`<span class="dot-sep">${a.category}</span>` : ''}</div></div>
            <div style="width:120px" class="hide-sm">${progressBar(a.progress || 0, activityStatus(a) === 'overdue' ? 'danger' : '', true)}<div class="xsmall faint text-right mt-1">${a.progress || 0}%</div></div>
            ${priorityBadge(a.priority)}</a>`)}</div>`
            : emptyState({ icon: 'checkSquare', title: 'No pending activities', text: 'Add the things you want to get done and track their progress here.', small: true, action: html`<a class="btn btn-sm btn-primary" href="#/activities?new=1">${icon('plus', 'sm')} New activity</a>` })}</div>`)}

        ${w('status', '', html`<div class="card-header"><h3>${icon('pie')} Activity status</h3></div>
          <div class="card-body">${acts.length ? html`<div class="donut-wrap">${donut(statusCounts, { center: String(acts.length), sub: 'activities', size: 140 })}${legend(statusCounts.filter((s) => s.value))}</div>`
            : emptyState({ icon: 'pie', title: 'No activity data yet', small: true })}</div>`)}

        ${w('week', 'w-8', html`<div class="card-header"><h3>${icon('chart')} Completed in the last 7 days</h3><a class="link" href="#/reports">Reports</a></div>
          <div class="card-body">${weekBars.some((b) => b.value) ? barChart(weekBars) : emptyState({ icon: 'chart', title: 'Nothing completed this week yet', text: 'Completed activities and schedule items are counted here.', small: true })}</div>`)}

        ${w('reminders', '', html`<div class="card-header"><h3>${icon('alarm')} Important reminders</h3><a class="link" href="#/reminders">All</a></div>
          <div class="card-body flush">${nextReminders.length ? html`<div class="list">${nextReminders.map((r) => html`<a class="list-item clickable" style="color:inherit;text-decoration:none" href="${r.link}">
            <div class="stat-icon ${(reminders.TYPES[r.type] || reminders.TYPES.custom).tone}" style="width:34px;height:34px;border-radius:10px">${icon((reminders.TYPES[r.type] || reminders.TYPES.custom).icon, 'sm')}</div>
            <div class="main-text"><div class="title truncate">${r.title}</div><div class="meta">${fmtDate(r.at)}, ${fmtTime(r.at)} · ${fmtRelative(r.at)}</div></div></a>`)}</div>`
            : emptyState({ icon: 'alarm', title: 'No reminders in the next 2 weeks', small: true })}</div>`)}

        ${w('engagements', '', html`<div class="card-header"><h3>${icon('handshake')} Recent engagements</h3><a class="link" href="#/meetings">History</a></div>
          <div class="card-body flush">${engagements.length ? html`<div class="list">${engagements.map((m) => html`<a class="list-item clickable" style="color:inherit;text-decoration:none" href="#/meetings?open=${m.id}">
            <div class="main-text"><div class="title truncate">${m.title}</div><div class="meta">${m.kind || 'Meeting'} · ${fmtDate(m.start)}</div></div>${meetingBadge(m)}</a>`)}</div>`
            : emptyState({ icon: 'handshake', title: 'No engagements recorded', small: true })}</div>`)}

        ${w('files', '', html`<div class="card-header"><h3>${icon('upload')} Recently uploaded</h3><a class="link" href="#/documents">Files</a></div>
          <div class="card-body flush">${recentFiles.length ? html`<div class="list">${recentFiles.map((f) => html`<div class="list-item clickable" data-action="open-file" data-id="${f.id}">
            ${fileIcon(f)}<div class="main-text"><div class="title truncate">${f.name}</div><div class="meta">${formatBytes(f.size)} · ${fmtRelative(f.createdAt)}</div></div></div>`)}</div>`
            : emptyState({ icon: 'upload', title: 'No files yet', small: true, action: html`<a class="btn btn-sm" href="#/documents?upload=1">Upload</a>` })}</div>`)}

        ${w('records', '', html`<div class="card-header"><h3>${icon('shield')} Personal records & vault</h3><span class="vault-status ${vault.isUnlocked() ? 'unlocked' : 'locked'}">${icon(vault.isUnlocked() ? 'unlock' : 'lock', 'sm')}${vault.isUnlocked() ? 'Unlocked' : 'Locked'}</span></div>
          <div class="card-body">${store.vaultMeta() ? html`<div class="grid cols-2" style="gap:10px">
              <a class="card pad hover" style="padding:12px;color:inherit;text-decoration:none" href="#/passwords"><div class="stat-value" style="font-size:20px">${vaultCounts.credential}</div><div class="stat-label">Passwords</div></a>
              <a class="card pad hover" style="padding:12px;color:inherit;text-decoration:none" href="#/records"><div class="stat-value" style="font-size:20px">${vaultCounts.record}</div><div class="stat-label">Personal records</div></a>
              <a class="card pad hover" style="padding:12px;color:inherit;text-decoration:none" href="#/vault?tab=identity"><div class="stat-value" style="font-size:20px">${vaultCounts.identity}</div><div class="stat-label">Identity documents</div></a>
              <a class="card pad hover" style="padding:12px;color:inherit;text-decoration:none" href="#/vault?tab=financial"><div class="stat-value" style="font-size:20px">${vaultCounts.financial + secretFiles}</div><div class="stat-label">Financial & secret files</div></a>
            </div>${recentVault()}` : emptyState({ icon: 'shield', title: 'Your vault is not set up', text: 'Create an encrypted vault for passwords and private records.', small: true, action: html`<a class="btn btn-sm btn-primary" href="#/vault">Set up vault</a>` })}</div>`)}

        ${w('storage', '', html`<div class="card-header"><h3>${icon('hardDrive')} Storage utilization</h3><a class="link" href="#/storage">Manage</a></div>
          <div class="card-body"><div class="row between mb-1"><b style="font-size:20px;font-family:var(--font-display)">${formatBytes(used)}</b><span class="faint">of ${formatBytes(quota)}</span></div>
            ${progressBar(pct(used, quota), pct(used, quota) > 90 ? 'danger' : pct(used, quota) > 75 ? 'warning' : '')}
            <div class="faint small mt-1">${pct(used, quota)}% used · ${formatBytes(Math.max(0, quota - used))} available · ${store.all('files', { deleted: true }).length} files</div></div>`)}

        ${w('notifications', '', html`<div class="card-header"><h3>${icon('bell')} Notification centre</h3><a class="link" href="#/notifications">Open</a></div>
          <div class="card-body flush" data-notifs>${notifs.length ? notifs.map((n) => notifRow(n)) : emptyState({ icon: 'bell', title: 'No notifications yet', small: true })}</div>`)}
      </div>`);
  };

  function recentVault() {
    if (!vault.isUnlocked()) return html`<p class="faint small mt-2 mb-0">Unlock the vault to see your most recent records.</p>`;
    const recent = sortBy(vault.entries().filter((e) => e.data), 'updatedAt', -1).slice(0, 3);
    if (!recent.length) return '';
    return html`<div class="list mt-2">${recent.map((e) => html`<div class="list-item" style="padding:8px 0"><div class="main-text"><div class="title truncate">${e.data.name || e.data.title || 'Untitled'}</div><div class="meta">${{ credential: 'Password', record: 'Personal record', identity: 'Identity document', financial: 'Financial record' }[e.kind] || e.kind} · updated ${fmtRelative(e.updatedAt)}</div></div></div>`)}</div>`;
  }

  draw();
  ctx.watch(['profile', 'schedules', 'meetings', 'activities', 'files', 'notifications', 'usage', 'vault', 'vaultMeta', 'reminders', 'birthdays'], draw);
  ctx.onCleanup(vault.onVaultChange(draw));
  clock = setInterval(() => { const c = root.querySelector('[data-clock]'); if (c) c.textContent = fmtTime(Date.now()); }, 15000);
  ctx.onCleanup(() => clearInterval(clock));

  ctx.actions({
    'open-file': (el) => import('./viewer.js').then((v) => v.openViewer(el.dataset.id)),
    customize: () => {
      const hidden = new Set(((store.profile() || {}).prefs || {}).hiddenWidgets || []);
      formModal({
        title: 'Customize dashboard', icon: 'dashboard', submitLabel: 'Save layout',
        body: html`<p class="muted">Choose which panels appear on your dashboard.</p><div class="grid cols-2" style="gap:10px">${WIDGETS.map(([id, label]) => field({ label, name: 'w_' + id, type: 'switch', value: !hidden.has(id) }))}</div>`,
        onSubmit: async (d) => {
          const hiddenWidgets = WIDGETS.filter(([id]) => !d['w_' + id]).map(([id]) => id);
          await store.savePrefs({ hiddenWidgets });
        }
      });
    }
  });
}

export { DAY, raw };
