// Notifications centre: everything the reminder engine and the app have told you, with
// read / unread state, filters by type, and clean-up.
import * as store from '../core/store.js';
import * as engine from '../core/reminders.js';
import { F } from '../core/firebase.js';
import { html, raw, mount, sortBy, groupBy } from '../core/utils.js';
import { icon } from '../core/icons.js';
import { toast, emptyState, confirmDialog } from '../core/ui.js';
import { fmtRelative, fmtDateTime, dayKey, todayKey, addDays, fmtDayLong } from '../core/time.js';
import { markAllRead } from '../app.js';
import { parseAlertKey, isCelebrated, setCelebrated } from '../core/birthdays.js';

export async function render(ctx) {
  const { root } = ctx;
  const ui = { filter: 'all', type: '' };

  mount(root, html`
    <div class="page-header">
      <div><h1>Notifications</h1><div class="sub">Reminders, deadlines, follow-ups and alerts.</div></div>
      <div class="page-actions">
        <button class="btn" data-action="clear-read">${icon('trash')} Delete read</button>
        <button class="btn btn-primary" data-action="read-all">${icon('check')} Mark all as read</button>
      </div>
    </div>
    <div class="toolbar">
      <div class="segmented" data-filter>
        <button type="button" data-f="all">All</button><button type="button" data-f="unread">Unread</button><button type="button" data-f="missed">Missed</button>
      </div>
      <select class="select sm" style="width:auto" data-type aria-label="Type"><option value="">All types</option>${Object.entries(engine.TYPES).map(([k, t]) => html`<option value="${k}">${t.label}</option>`)}</select>
      <div class="grow"></div><a class="btn btn-ghost btn-sm" href="#/settings?tab=notifications">${icon('settings', 'sm')} Choose what you're notified about</a>
    </div>
    <div data-body></div>`);

  root.querySelector('[data-filter]').addEventListener('click', (e) => { const b = e.target.closest('[data-f]'); if (b) { ui.filter = b.dataset.f; draw(); } });
  root.querySelector('[data-type]').addEventListener('change', (e) => { ui.type = e.target.value; draw(); });

  ctx.actions({
    open: async (el, e) => {
      if (e.target.closest('[data-action="toggle"], [data-action="remove"], [data-action="celebrate"]')) return;
      const n = store.get('notifications', el.dataset.id);
      if (!n) return;
      if (!n.read) await store.update('notifications', n.id, { read: true });
      if (n.link) ctx.navigate(n.link);
    },
    toggle: async (el) => { const n = store.get('notifications', el.dataset.id); await store.update('notifications', n.id, { read: !n.read }); },
    remove: async (el) => { await store.destroy('notifications', el.dataset.id); },
    celebrate: async (el) => {
      const k = parseAlertKey(el.dataset.id);
      const b = k && store.get('birthdays', k.id);
      if (!b) return;
      await setCelebrated(k.id, k.year, true);
      toast(`🎉 ${b.name}’s birthday is marked as celebrated.`, 'success');
    },
    'read-all': async () => { await markAllRead(); toast('All notifications marked as read.', 'success'); },
    'clear-read': async () => {
      const read = store.all('notifications').filter((n) => n.read);
      if (!read.length) { toast('There are no read notifications to delete.', 'info'); return; }
      if (!(await confirmDialog({ title: `Delete ${read.length} read notification${read.length === 1 ? '' : 's'}?`, message: 'This cannot be undone. Unread notifications are kept.', confirmLabel: 'Delete', danger: true }))) return;
      for (let i = 0; i < read.length; i += 400) {
        const b = F.writeBatch(store._db());
        read.slice(i, i + 400).forEach((n) => b.delete(store.docRef('notifications', n.id)));
        await b.commit();
      }
      toast('Read notifications deleted.', 'success');
    }
  });

  function draw() {
    root.querySelectorAll('[data-f]').forEach((b) => b.classList.toggle('active', b.dataset.f === ui.filter));
    const all = store.all('notifications');
    const list = sortBy(all.filter((n) => (ui.filter === 'all' || (ui.filter === 'unread' && !n.read) || (ui.filter === 'missed' && n.missed)) && (!ui.type || n.type === ui.type)), (n) => n.createdAt || 0, -1);
    const body = root.querySelector('[data-body]');
    if (!list.length) {
      mount(body, emptyState({ icon: 'bell', title: all.length ? 'Nothing here' : "You're all caught up", text: 'Reminders for your schedule, meetings, deadlines and custom reminders appear here when they are due.' }));
      return;
    }
    const groups = groupBy(list, (n) => dayKey(n.createdAt || Date.now()));
    mount(body, html`${Array.from(groups.entries()).map(([k, items]) => html`<div class="section-title"><h3>${k === todayKey() ? 'Today' : k === addDays(todayKey(), -1) ? 'Yesterday' : fmtDayLong(k)}</h3></div>
      <div class="card"><div class="list">${items.map((n) => { const t = engine.TYPES[n.type] || engine.TYPES.system; return html`<div class="list-item clickable" data-action="open" data-id="${n.id}" style="${n.read ? '' : 'background:var(--primary-soft)'}">
        <div class="stat-icon ${t.tone}" style="width:36px;height:36px">${icon(t.icon, 'sm')}</div>
        <div class="main-text"><div class="title">${n.title} ${n.read ? '' : raw('<span class="badge primary">New</span>')} ${n.missed ? raw('<span class="badge warning">Missed</span>') : ''}</div>
          <div class="small muted">${n.body}</div><div class="meta" title="${fmtDateTime(n.createdAt)}">${t.label} · ${fmtRelative(n.createdAt)}</div></div>
        ${celebrateButton(n)}
        <button class="icon-btn sm" data-action="toggle" data-id="${n.id}" aria-label="${n.read ? 'Mark as unread' : 'Mark as read'}" title="${n.read ? 'Mark as unread' : 'Mark as read'}">${icon(n.read ? 'mail' : 'check', 'sm')}</button>
        <button class="icon-btn sm" data-action="remove" data-id="${n.id}" aria-label="Delete" title="Delete">${icon('x', 'sm')}</button></div>`; })}</div></div>`)}`);
  }

  draw();
  ctx.watch(['notifications', 'birthdays'], draw);
}

/** Birthday alerts get a "Mark as celebrated" button until that year's birthday is marked. */
function celebrateButton(n) {
  if (n.type !== 'birthday') return '';
  const k = parseAlertKey(n.id);
  const b = k && store.get('birthdays', k.id);
  if (!b || b.deletedAt) return '';
  if (isCelebrated(b, k.year)) return html`<span class="badge success">${icon('checkCircle', 'sm')} Celebrated</span>`;
  return html`<button class="btn btn-xs" data-action="celebrate" data-id="${n.id}">${icon('sparkles', 'sm')} Mark as celebrated</button>`;
}
