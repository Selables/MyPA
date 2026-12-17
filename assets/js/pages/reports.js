// Reports: summaries and charts of your own data over a chosen period, with CSV export and a
// print layout. Everything is computed in the browser from your records.
import * as store from '../core/store.js';
import * as files from '../core/files.js';
import { html, mount, formatBytes, pct, toCSV, downloadBlob, colorFor, groupBy } from '../core/utils.js';
import { icon } from '../core/icons.js';
import { donut, legend, barChart, barList, emptyState, toast } from '../core/ui.js';
import { fmtDate, fmtDateTime, todayKey, addDays, startOfDay, parseKey, fromParts, dayKey, weekKeys, fmtShortDay, MONTHS_SHORT } from '../core/time.js';
import { agenda, activityStatus, ACTIVITY_STATUSES, STATUS_COLORS, MEETING_STATUSES } from './common.js';

const PERIODS = [
  { value: '7', label: 'Last 7 days' }, { value: '30', label: 'Last 30 days' }, { value: '90', label: 'Last 90 days' },
  { value: 'month', label: 'This month' }, { value: 'year', label: 'This year' }, { value: '365', label: 'Last 12 months' }
];

function range(p) {
  const today = todayKey();
  const end = startOfDay(addDays(today, 1));
  if (p === 'month') { const { y, m } = parseKey(today); return { from: fromParts(y, m, 1), to: end }; }
  if (p === 'year') { const { y } = parseKey(today); return { from: fromParts(y, 1, 1), to: end }; }
  const n = Number(p) || 30;
  return { from: startOfDay(addDays(today, -(n - 1))), to: end };
}

export async function render(ctx) {
  const { root, params } = ctx;
  const ui = { period: PERIODS.some((p) => p.value === params.period) ? params.period : '30' };

  mount(root, html`
    <div class="page-header">
      <div><h1>Reports</h1><div class="sub">How your time, tasks and engagements add up — from your own records.</div></div>
      <div class="page-actions">
        <select class="select" style="width:auto" data-period aria-label="Period">${PERIODS.map((p) => html`<option value="${p.value}">${p.label}</option>`)}</select>
        <button class="btn" data-action="csv">${icon('download')} Export CSV</button>
        <button class="btn" data-action="print">${icon('printer')} Print</button>
      </div>
    </div>
    <div data-body></div>`);
  const sel = root.querySelector('[data-period]');
  sel.value = ui.period;
  sel.addEventListener('change', () => { ui.period = sel.value; ctx.setQuery({ period: ui.period }); draw(); });

  function compute() {
    const { from, to } = range(ui.period);
    const inRange = (t) => t && t >= from && t < to;
    const acts = store.all('activities');
    const created = acts.filter((a) => inRange(a.createdAt));
    const completed = acts.filter((a) => a.status === 'completed' && inRange(a.completedAt || a.updatedAt));
    const dueInRange = acts.filter((a) => inRange(a.deadline));
    const open = acts.filter((a) => !['completed', 'cancelled'].includes(a.status) && !a.archived);
    const overdue = open.filter((a) => activityStatus(a) === 'overdue');
    const items = agenda(from, to, { includeCancelled: false });
    const sched = items.filter((x) => x.type === 'schedule');
    const meets = store.all('meetings').filter((m) => inRange(m.start));
    const uploads = store.all('files').filter((f) => inRange(f.createdAt));
    const memories = store.all('memories').filter((m) => m.date && inRange(startOfDay(m.date)));
    return { from, to, acts, created, completed, dueInRange, open, overdue, sched, meets, uploads, memories };
  }

  function draw() {
    const r = compute();
    const body = root.querySelector('[data-body]');
    const statusSeg = ACTIVITY_STATUSES.map((s) => ({ label: s.label, value: r.acts.filter((a) => !a.archived && activityStatus(a) === s.value).length, color: STATUS_COLORS[s.value] }));
    const byCat = Array.from(groupBy(r.created, (a) => a.category || 'Other').entries()).map(([k, v]) => ({ label: k, value: v.length, color: colorFor(k) })).sort((a, b) => b.value - a.value).slice(0, 8);
    const schedCat = Array.from(groupBy(r.sched, (x) => x.category || 'Other').entries()).map(([k, v]) => ({ label: k, value: v.length, color: colorFor(k) })).sort((a, b) => b.value - a.value).slice(0, 8);
    const meetKinds = Array.from(groupBy(r.meets, (m) => m.kind || 'Meeting').entries()).map(([k, v]) => ({ label: k, value: v.length, color: colorFor(k) }));
    const meetStatus = MEETING_STATUSES.map((s) => ({ label: s.label, value: r.meets.filter((m) => (m.status || 'scheduled') === s.value).length, color: { scheduled: '#4f46e5', completed: '#16a34a', cancelled: '#64748b', postponed: '#d97706' }[s.value] }));
    const doneRate = r.dueInRange.length ? pct(r.dueInRange.filter((a) => a.status === 'completed').length, r.dueInRange.length) : null;
    const followPending = store.all('meetings').filter((m) => m.followUpDate && !m.followUpDone).length;
    const actionOpen = store.all('meetings').reduce((s, m) => s + (m.actionItems || []).filter((x) => !x.done).length, 0);

    // Completions over time: weeks for long periods, days for short ones.
    const days = Math.round((r.to - r.from) / 86400000);
    let series;
    if (days <= 31) {
      series = [];
      for (let k = dayKey(r.from), i = 0; i < days; i++, k = addDays(k, 1)) {
        const s = startOfDay(k), e = startOfDay(addDays(k, 1));
        series.push({ label: days <= 7 ? fmtShortDay(k).split(' ')[0] : String(parseKey(k).d), value: r.completed.filter((a) => (a.completedAt || a.updatedAt) >= s && (a.completedAt || a.updatedAt) < e).length });
      }
    } else {
      const byMonth = new Map();
      for (let k = dayKey(r.from); startOfDay(k) < r.to; k = addDays(k, 1)) { const { y, m } = parseKey(k); byMonth.set(`${y}-${m}`, { label: MONTHS_SHORT[m - 1], value: 0, y, m }); }
      for (const a of r.completed) { const k = dayKey(a.completedAt || a.updatedAt); const { y, m } = parseKey(k); const b = byMonth.get(`${y}-${m}`); if (b) b.value++; }
      series = Array.from(byMonth.values());
    }
    const sumBytes = r.uploads.reduce((s, f) => s + (f.size || 0), 0);
    const br = files.storageBreakdown();

    const tile = (ic, tone, value, label) => html`<div class="card stat"><div class="stat-icon tone-${tone}">${icon(ic)}</div><div><div class="stat-value">${value}</div><div class="stat-label">${label}</div></div></div>`;
    mount(body, html`
      <p class="faint small mb-2">Period: ${fmtDate(r.from)} – ${fmtDate(r.to - 1)} · generated ${fmtDateTime(Date.now())}</p>
      <div class="grid cols-4">
        ${tile('checkCircle', 'success', r.completed.length, 'Activities completed')}
        ${tile('plus', 'primary', r.created.length, 'Activities created')}
        ${tile('calendar', 'accent', r.sched.length, 'Scheduled items')}
        ${tile('handshake', 'violet', r.meets.length, 'Meetings & engagements')}
      </div>
      <div class="grid cols-2 mt-3">
        <div class="card"><div class="card-header"><h3>${icon('activity')} Completed activities over time</h3></div><div class="card-body">${r.completed.length ? barChart(series, { color: 'var(--success)' }) : emptyState({ icon: 'checkSquare', title: 'No completed activities in this period', small: true })}</div></div>
        <div class="card"><div class="card-header"><h3>${icon('pie')} Activities by status (now)</h3></div><div class="card-body">${statusSeg.some((s) => s.value) ? html`<div class="row gap-lg wrap">${donut(statusSeg, { center: String(statusSeg.reduce((s, x) => s + x.value, 0)), sub: 'activities' })}<div class="grow">${legend(statusSeg)}</div></div>` : emptyState({ icon: 'checkSquare', title: 'No activities yet', small: true })}</div></div>
      </div>
      <div class="grid cols-3 mt-3">
        <div class="card pad"><div class="stat-label">On-time completion</div><div class="stat-value mt-1">${doneRate === null ? '—' : doneRate + '%'}</div><div class="faint small">of ${r.dueInRange.length} activit${r.dueInRange.length === 1 ? 'y' : 'ies'} due in this period</div></div>
        <div class="card pad"><div class="stat-label">Open activities</div><div class="stat-value mt-1">${r.open.length}</div><div class="faint small"><span class="${r.overdue.length ? 'danger-text strong' : ''}">${r.overdue.length} overdue</span></div></div>
        <div class="card pad"><div class="stat-label">Meeting follow-ups</div><div class="stat-value mt-1">${followPending}</div><div class="faint small">${actionOpen} open action item${actionOpen === 1 ? '' : 's'}</div></div>
      </div>
      <div class="grid cols-2 mt-3">
        <div class="card"><div class="card-header"><h3>${icon('tag')} New activities by category</h3></div><div class="card-body">${byCat.length ? barList(byCat) : html`<p class="faint small">No activities created in this period.</p>`}</div></div>
        <div class="card"><div class="card-header"><h3>${icon('calendar')} Schedule by category</h3></div><div class="card-body">${schedCat.length ? barList(schedCat) : html`<p class="faint small">Nothing scheduled in this period.</p>`}</div></div>
      </div>
      <div class="grid cols-2 mt-3">
        <div class="card"><div class="card-header"><h3>${icon('handshake')} Meetings & engagements</h3></div><div class="card-body">${r.meets.length ? html`<div class="row gap-lg wrap">${donut(meetStatus, { center: String(r.meets.length), sub: 'in period' })}<div class="grow">${legend(meetStatus)}<div class="mt-2">${barList(meetKinds)}</div></div></div>` : html`<p class="faint small">No meetings in this period.</p>`}</div></div>
        <div class="card"><div class="card-header"><h3>${icon('hardDrive')} Files & memories</h3></div><div class="card-body"><div class="kv">
          <div class="k">Uploaded in period</div><div class="v">${r.uploads.length} file${r.uploads.length === 1 ? '' : 's'} · ${formatBytes(sumBytes)}</div>
          <div class="k">Memories in period</div><div class="v">${r.memories.length}</div>
          <div class="k">Total storage</div><div class="v">${formatBytes(files.usedBytes())} of ${formatBytes(files.quotaBytes())}</div>
        </div><div class="mt-2">${barList(['image', 'video', 'audio', 'document', 'vault'].map((k) => ({ label: files.KIND_META[k].label, value: br[k], color: files.KIND_META[k].color })), { format: (v) => formatBytes(v) })}</div></div></div>
      </div>`);
  }

  ctx.actions({
    print: () => window.print(),
    csv: () => {
      const r = compute();
      const rows = [
        ...r.acts.filter((a) => (a.createdAt >= r.from && a.createdAt < r.to) || (a.deadline >= r.from && a.deadline < r.to) || ((a.completedAt || 0) >= r.from && (a.completedAt || 0) < r.to))
          .map((a) => ({ type: 'Activity', title: a.title, category: a.category || '', status: (ACTIVITY_STATUSES.find((s) => s.value === activityStatus(a)) || {}).label || '', start: a.startDate ? fmtDate(a.startDate) : '', end: a.deadline ? fmtDateTime(a.deadline) : '', detail: `${a.progress || 0}% complete` })),
        ...r.sched.map((x) => ({ type: 'Schedule', title: x.title, category: x.category || '', status: x.done ? 'Done' : '', start: x.allDay ? fmtDate(x.start) : fmtDateTime(x.start), end: x.allDay ? '' : fmtDateTime(x.end), detail: x.location || '' })),
        ...r.meets.map((m) => ({ type: 'Meeting', title: m.title, category: m.kind || 'Meeting', status: (MEETING_STATUSES.find((s) => s.value === (m.status || 'scheduled')) || {}).label || '', start: fmtDateTime(m.start), end: m.end ? fmtDateTime(m.end) : '', detail: m.location || '' }))
      ];
      if (!rows.length) { toast('There is nothing to export for this period.', 'info'); return; }
      const csv = toCSV(rows, [{ label: 'Type', value: 'type' }, { label: 'Title', value: 'title' }, { label: 'Category', value: 'category' }, { label: 'Status', value: 'status' }, { label: 'Start / created', value: 'start' }, { label: 'End / deadline', value: 'end' }, { label: 'Details', value: 'detail' }]);
      downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `mypa-report-${dayKey(r.from)}-to-${dayKey(r.to - 1)}.csv`);
    }
  });

  draw();
  ctx.watch(['activities', 'schedules', 'meetings', 'files', 'memories', 'usage'], draw);
}

export { weekKeys };
