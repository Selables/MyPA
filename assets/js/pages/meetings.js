// Meetings, appointments and engagements: chronological history with participants, notes,
// decisions, action items, follow-ups, outcomes and attachments, linked to the contact directory.
import * as store from '../core/store.js';
import { html, raw, mount, sortBy, matches, groupBy } from '../core/utils.js';
import { icon } from '../core/icons.js';
import { formModal, field, openModal, confirmDialog, toast, toastError, badge, emptyState, avatar } from '../core/ui.js';
import { fmtDate, fmtTime, fmtRange, fmtRelative, combineDateTime, toInputDate, toInputTime, todayKey, isKey, dayKey, parseKey, MONTHS, HOUR, fmtMinutes } from '../core/time.js';
import { categories, MEETING_STATUSES, meetingBadge, attachmentField, wireAttachmentField, attachmentChips, reminderChecks, conflicts, confirmOverlap, openFileAction } from './common.js';

export async function render(ctx) {
  const { root, params } = ctx;
  const ui = { tab: params.tab || 'upcoming', q: '', kind: '' };

  mount(root, html`
    <div class="page-header">
      <div><h1>Meetings & Engagements</h1><div class="sub">Record meetings, appointments and important interactions, and follow up on them.</div></div>
      <div class="page-actions"><a class="btn" href="#/contacts">${icon('contact')} Contacts</a><button class="btn btn-primary" data-action="new">${icon('plus')} New engagement</button></div>
    </div>
    <div class="tabs" data-tabs></div>
    <div class="toolbar">
      <div class="input-icon">${icon('search')}<input class="input" placeholder="Search title, people, notes…" data-q aria-label="Search meetings"></div>
      <select class="select sm" style="width:auto" data-kind aria-label="Type"><option value="">All types</option>${categories('meeting').map((c) => html`<option>${c}</option>`)}</select>
    </div>
    <div data-list></div>`);

  root.querySelector('[data-q]').addEventListener('input', (e) => { ui.q = e.target.value; draw(); });
  root.querySelector('[data-kind]').addEventListener('change', (e) => { ui.kind = e.target.value; draw(); });
  root.addEventListener('click', (e) => { const t = e.target.closest('[data-tab]'); if (t) { ui.tab = t.dataset.tab; ctx.setQuery({ tab: ui.tab }); draw(); } });

  function draw() {
    const now = Date.now();
    const all = store.all('meetings');
    const isUpcoming = (m) => m.start && (m.end || m.start + HOUR) >= now && m.status !== 'cancelled' && m.status !== 'completed';
    const followups = all.filter((m) => m.followUpDate && !m.followUpDone);
    const openActions = all.reduce((n, m) => n + (m.actionItems || []).filter((a) => !a.done).length, 0);
    const tabs = [
      { id: 'upcoming', label: 'Upcoming', n: all.filter(isUpcoming).length },
      { id: 'history', label: 'History', n: all.filter((m) => !isUpcoming(m)).length },
      { id: 'followups', label: 'Follow-ups & actions', n: followups.length + openActions }
    ];
    mount(root.querySelector('[data-tabs]'), html`${tabs.map((t) => html`<button class="${ui.tab === t.id ? 'active' : ''}" data-tab="${t.id}">${t.label}<span class="n">${t.n}</span></button>`)}`);
    const listEl = root.querySelector('[data-list]');
    const contactNames = (m) => (m.contactIds || []).map((id) => (store.get('contacts', id) || {}).name).filter(Boolean);
    let list = all.filter((m) => (!ui.kind || m.kind === ui.kind) && matches(ui.q, m.title, m.purpose, m.location, m.participants, m.notes, m.decisions, m.outcome, contactNames(m)));

    if (ui.tab === 'followups') {
      const fu = sortBy(list.filter((m) => m.followUpDate && !m.followUpDone), 'followUpDate');
      const acts = [];
      for (const m of list) (m.actionItems || []).forEach((a, i) => { if (!a.done) acts.push({ m, a, i }); });
      mount(listEl, html`<div class="grid cols-2">
        <section class="card"><div class="card-header"><h3>${icon('repeat')} Follow-ups due</h3></div><div class="card-body flush">
          ${fu.length ? html`<div class="list">${fu.map((m) => html`<div class="list-item clickable" data-action="open" data-id="${m.id}">
            <div class="main-text"><div class="title truncate">${m.title}</div><div class="meta ${m.followUpDate < todayKey() ? 'danger-text' : ''}">Follow up ${fmtDate(m.followUpDate)}</div></div>
            <button class="btn btn-xs" data-action="fu-done" data-id="${m.id}">${icon('check', 'sm')} Done</button></div>`)}</div>` : emptyState({ icon: 'repeat', title: 'No follow-ups pending', small: true })}
        </div></section>
        <section class="card"><div class="card-header"><h3>${icon('checkSquare')} Open action items</h3></div><div class="card-body flush">
          ${acts.length ? html`<div class="list">${acts.map(({ m, a, i }) => html`<div class="list-item">
            <input type="checkbox" data-ai="${m.id}" data-i="${i}" style="width:17px;height:17px;accent-color:var(--primary)" aria-label="Mark done">
            <div class="main-text"><div class="title">${a.text}</div><div class="meta">${m.title}${a.owner ? html`<span class="dot-sep">${a.owner}</span>` : ''}${a.due ? html`<span class="dot-sep">Due ${fmtDate(a.due)}</span>` : ''}</div></div></div>`)}</div>` : emptyState({ icon: 'checkSquare', title: 'No open action items', small: true })}
        </div></section></div>`);
      return;
    }

    list = ui.tab === 'upcoming' ? sortBy(list.filter(isUpcoming), 'start') : sortBy(list.filter((m) => !isUpcoming(m)), (m) => m.start || 0, -1);
    if (!list.length) {
      mount(listEl, emptyState({ icon: 'handshake', title: ui.tab === 'upcoming' ? 'No upcoming engagements' : 'No engagement history yet', text: 'Record meetings, appointments and interactions with the people involved, notes, decisions and follow-ups.', action: html`<button class="btn btn-primary" data-action="new">${icon('plus')} New engagement</button>` }));
      return;
    }
    const groups = groupBy(list, (m) => (m.start ? dayKey(m.start).slice(0, 7) : 'Undated'));
    mount(listEl, html`${Array.from(groups.entries()).map(([ym, items]) => html`
      <div class="section-title" style="margin-top:14px"><h3>${ym === 'Undated' ? 'Undated' : `${MONTHS[parseKey(ym + '-01').m - 1]} ${ym.slice(0, 4)}`}</h3><span class="faint small">${items.length}</span></div>
      <div class="grid auto">${items.map((m) => html`<article class="card hover" data-action="open" data-id="${m.id}"><div class="card-body">
        <div class="row between mb-1"><span class="badge accent">${m.kind || 'Meeting'}</span>${meetingBadge(m)}</div>
        <h3 class="mb-1">${m.title}</h3>
        <div class="faint small">${icon('clock', 'sm')} ${m.start ? fmtRange(m.start, m.end) : 'No date'}</div>
        ${m.location ? html`<div class="faint small truncate">${icon('mapPin', 'sm')} ${m.location}</div>` : ''}
        ${m.purpose ? html`<p class="muted small mt-1 clamp-2 mb-0">${m.purpose}</p>` : ''}
        <div class="row wrap gap-xs mt-2">${contactNames(m).slice(0, 4).map((n) => avatar(n, '', 'sm'))}${m.participants ? html`<span class="faint xsmall truncate">${m.participants}</span>` : ''}</div>
        <div class="row wrap gap-sm mt-1 faint xsmall">${(m.actionItems || []).length ? html`<span>${icon('checkSquare', 'sm')} ${(m.actionItems || []).filter((a) => a.done).length}/${m.actionItems.length} actions</span>` : ''}${m.followUpDate && !m.followUpDone ? html`<span>${icon('repeat', 'sm')} Follow up ${fmtDate(m.followUpDate)}</span>` : ''}${(m.attachments || []).length ? html`<span>${icon('paperclip', 'sm')} ${m.attachments.length}</span>` : ''}</div>
      </div></article>`)}</div>`)}`);
  }

  root.addEventListener('change', async (e) => {
    const cb = e.target.closest('[data-ai]');
    if (!cb) return;
    const m = store.get('meetings', cb.dataset.ai);
    const items = (m.actionItems || []).map((a, i) => (i === Number(cb.dataset.i) ? { ...a, done: cb.checked } : a));
    try { await store.update('meetings', m.id, { actionItems: items }); toast('Action item completed.', 'success'); } catch (err) { toastError(err); }
  });

  ctx.actions({
    new: () => editMeeting(null),
    open: (el, e) => { if (e.target.closest('[data-action="fu-done"]')) return; showMeeting(el.dataset.id); },
    'fu-done': async (el) => { await store.update('meetings', el.dataset.id, { followUpDone: true }); toast('Follow-up marked done.', 'success'); },
    'open-file': openFileAction
  });

  draw();
  ctx.watch(['meetings', 'contacts', 'profile'], draw);
  if (params.new) editMeeting(null, { contactId: params.contact || null });
  if (params.open && store.get('meetings', params.open)) showMeeting(params.open);
}

function actionRow(a = {}) {
  return html`<div class="field-row" data-ai-row style="grid-template-columns:auto 1fr 140px 130px auto">
    <input type="checkbox" name="ai_done[]" value="1" ${a.done ? raw('checked') : ''} style="width:17px;height:17px;accent-color:var(--primary)" aria-label="Done" data-ai-done>
    <input class="input sm" name="ai_text[]" value="${a.text || ''}" placeholder="Action item" maxlength="300" aria-label="Action item">
    <input class="input sm" name="ai_owner[]" value="${a.owner || ''}" placeholder="Owner" maxlength="80" aria-label="Owner">
    <input class="input sm" type="date" name="ai_due[]" value="${a.due || ''}" aria-label="Due date">
    <button type="button" class="icon-btn sm danger" data-ai-del aria-label="Remove">${icon('x')}</button></div>`;
}

export function editMeeting(id, { contactId = null } = {}) {
  const m = id ? store.get('meetings', id) : null;
  const contacts = sortBy(store.all('contacts'), 'name');
  const selected = new Set(m ? m.contactIds || [] : contactId ? [contactId] : []);
  const start = m && m.start ? m.start : combineDateTime(todayKey(), '10:00');
  const end = m && m.end ? m.end : start + HOUR;
  return formModal({
    title: m ? 'Edit engagement' : 'New engagement', size: 'xl', icon: 'handshake', submitLabel: m ? 'Save changes' : 'Save engagement',
    body: html`
      <div class="form-row">
        ${field({ label: 'Title', name: 'title', required: true, value: m ? m.title : '', attrs: 'maxlength="200" autofocus', placeholder: 'e.g. Project kick-off with ACME' })}
        <div class="form-row" style="gap:8px">
          ${field({ label: 'Type', name: 'kind', type: 'select', options: categories('meeting'), value: m ? m.kind : 'Meeting' })}
          ${field({ label: 'Status', name: 'status', type: 'select', options: MEETING_STATUSES.map((s) => ({ value: s.value, label: s.label })), value: m ? m.status : 'scheduled' })}
        </div>
      </div>
      ${field({ label: 'Purpose', name: 'purpose', type: 'textarea', rows: 2, value: m ? m.purpose : '', attrs: 'maxlength="2000"' })}
      <div class="form-row">
        <div class="form-row" style="gap:8px">${field({ label: 'Date', name: 'date', type: 'date', required: true, value: toInputDate(start) })}${field({ label: 'Start time', name: 'startTime', type: 'time', value: toInputTime(start) })}</div>
        <div class="form-row" style="gap:8px">${field({ label: 'End time', name: 'endTime', type: 'time', value: toInputTime(end) })}${field({ label: 'Location / link', name: 'location', value: m ? m.location : '', attrs: 'maxlength="300"' })}</div>
      </div>
      <div class="form-row">
        <div class="field"><label>People from your contacts</label>
          <div class="chip-input" style="max-height:120px;overflow:auto">${contacts.length ? contacts.map((c) => html`<label class="check small" style="margin-right:10px"><input type="checkbox" name="contactIds[]" value="${c.id}" ${selected.has(c.id) ? raw('checked') : ''}>${c.name}</label>`) : html`<span class="faint small">No contacts yet — add them in Contacts.</span>`}</div></div>
        ${field({ label: 'Other participants & contact information', name: 'participants', type: 'textarea', rows: 3, value: m ? m.participants : '', attrs: 'maxlength="2000"', placeholder: 'Names, phone numbers, emails…' })}
      </div>
      ${field({ label: 'Discussion notes', name: 'notes', type: 'textarea', rows: 4, value: m ? m.notes : '', attrs: 'maxlength="20000"' })}
      <div class="form-row">
        ${field({ label: 'Decisions reached', name: 'decisions', type: 'textarea', rows: 3, value: m ? m.decisions : '', attrs: 'maxlength="5000"' })}
        ${field({ label: 'Outcome', name: 'outcome', type: 'textarea', rows: 3, value: m ? m.outcome : '', attrs: 'maxlength="5000"' })}
      </div>
      <div class="fieldset"><div class="row between"><span class="fieldset-title">${icon('checkSquare', 'sm')} Action items</span><button type="button" class="btn btn-xs" data-ai-add>${icon('plus', 'sm')} Add</button></div>
        <div class="col" data-ai-list style="gap:8px">${(m ? m.actionItems || [] : []).map((a) => actionRow(a))}</div></div>
      <div class="form-row">
        ${field({ label: 'Follow-up date', name: 'followUpDate', type: 'date', value: m ? m.followUpDate || '' : '' })}
        <div class="field"><label>&nbsp;</label>${field({ label: 'Follow-up completed', name: 'followUpDone', type: 'switch', value: m ? m.followUpDone : false })}</div>
      </div>
      ${reminderChecks(m ? m.reminders : [30])}
      ${attachmentField(m ? m.attachments : [])}`,
    onMount: (api) => {
      const list = api.dlg.querySelector('[data-ai-list]');
      api.dlg.querySelector('[data-ai-add]').onclick = () => { list.insertAdjacentHTML('beforeend', actionRow().s); list.lastElementChild.querySelector('input[name="ai_text[]"]').focus(); };
      list.addEventListener('click', (e) => { const d = e.target.closest('[data-ai-del]'); if (d) d.closest('[data-ai-row]').remove(); });
      wireAttachmentField(api.dlg);
    },
    onSubmit: async (d, api) => {
      const s = combineDateTime(d.date, d.startTime || '10:00');
      let e = d.endTime ? combineDateTime(d.date, d.endTime) : s + HOUR;
      if (e <= s) e = s + HOUR;
      const rows = Array.from(api.dlg.querySelectorAll('[data-ai-row]'));
      const actionItems = rows.map((r) => ({
        text: r.querySelector('[name="ai_text[]"]').value.trim().slice(0, 300),
        owner: r.querySelector('[name="ai_owner[]"]').value.trim().slice(0, 80),
        due: r.querySelector('[name="ai_due[]"]').value || null,
        done: r.querySelector('[data-ai-done]').checked
      })).filter((a) => a.text).slice(0, 100);
      const data = {
        title: d.title.slice(0, 200), kind: d.kind, status: d.status, purpose: d.purpose, start: s, end: e, location: d.location,
        contactIds: d.contactIds || [], participants: d.participants, notes: d.notes, decisions: d.decisions, outcome: d.outcome,
        actionItems, followUpDate: isKey(d.followUpDate) ? d.followUpDate : null, followUpDone: Boolean(d.followUpDone),
        reminders: (d.reminders || []).map(Number), attachments: (d.attachments || '').split(',').filter(Boolean)
      };
      if (d.status === 'scheduled' && s > Date.now()) {
        const clash = conflicts(s, e, { ignoreType: 'meeting', ignoreId: id });
        if (clash.length && !(await confirmOverlap(clash))) return false;
      }
      if (m) { await store.update('meetings', id, data); toast('Engagement updated.', 'success'); }
      else { await store.create('meetings', data); toast('Engagement saved.', 'success'); }
    }
  });
}

export function showMeeting(id) {
  const m = store.get('meetings', id);
  if (!m) { toast('That engagement no longer exists.', 'warning'); return; }
  const people = (m.contactIds || []).map((cid) => store.get('contacts', cid)).filter(Boolean);
  const dlg = openModal({
    title: m.title, size: 'lg', icon: 'handshake',
    body: html`
      <div class="row wrap gap-sm mb-2"><span class="badge accent">${m.kind || 'Meeting'}</span>${meetingBadge(m)}${m.start ? html`<span class="faint small">${fmtRelative(m.start)}</span>` : ''}</div>
      <div class="kv">
        <div class="k">When</div><div class="v">${m.start ? fmtRange(m.start, m.end) : '—'}</div>
        ${m.location ? html`<div class="k">Location</div><div class="v">${m.location}</div>` : ''}
        ${m.purpose ? html`<div class="k">Purpose</div><div class="v">${m.purpose}</div>` : ''}
        <div class="k">People</div><div class="v">${people.length ? html`<div class="col" style="gap:6px">${people.map((c) => html`<a class="row gap-sm" href="#/contacts?open=${c.id}">${avatar(c.name, '', 'sm')}<span>${c.name}${c.organization ? html` <span class="faint">· ${c.organization}</span>` : ''}</span></a>`)}</div>` : ''}${m.participants ? html`<div class="mt-1">${m.participants}</div>` : people.length ? '' : '—'}</div>
        ${m.notes ? html`<div class="k">Discussion notes</div><div class="v">${m.notes}</div>` : ''}
        ${m.decisions ? html`<div class="k">Decisions</div><div class="v">${m.decisions}</div>` : ''}
        ${m.outcome ? html`<div class="k">Outcome</div><div class="v">${m.outcome}</div>` : ''}
        ${(m.actionItems || []).length ? html`<div class="k">Action items</div><div class="v"><div class="col" style="gap:6px">${m.actionItems.map((a) => html`<div>${icon(a.done ? 'checkCircle' : 'target', 'sm')} <span style="${a.done ? 'text-decoration:line-through;opacity:.6' : ''}">${a.text}</span>${a.owner ? html` <span class="faint">· ${a.owner}</span>` : ''}${a.due ? html` <span class="faint">· due ${fmtDate(a.due)}</span>` : ''}</div>`)}</div></div>` : ''}
        ${m.followUpDate ? html`<div class="k">Follow-up</div><div class="v">${fmtDate(m.followUpDate)} ${m.followUpDone ? badge('Done', 'success') : badge('Pending', 'warning')}</div>` : ''}
        <div class="k">Reminders</div><div class="v">${(m.reminders || []).length ? m.reminders.map(fmtMinutes).join(', ') : 'None'}</div>
        ${(m.attachments || []).length ? html`<div class="k">Attachments</div><div class="v">${attachmentChips(m.attachments)}</div>` : ''}
      </div>`,
    footer: html`<div class="left"><button class="btn btn-sm" data-do="delete">${icon('trash', 'sm')} Delete</button></div>
      ${m.status !== 'completed' ? html`<button class="btn btn-sm" data-do="complete">${icon('check', 'sm')} Mark completed</button>` : ''}
      <button class="btn btn-sm btn-primary" data-do="edit">${icon('edit', 'sm')} Edit</button>`
  });
  dlg.dlg.addEventListener('click', async (e) => {
    const f = e.target.closest('[data-action="open-file"]');
    if (f) { openFileAction(f); return; }
    if (e.target.closest('a[href^="#/contacts"]')) { dlg.close(); return; }
    const b = e.target.closest('[data-do]');
    if (!b) return;
    try {
      if (b.dataset.do === 'edit') { dlg.close(); editMeeting(id); }
      else if (b.dataset.do === 'complete') { await store.update('meetings', id, { status: 'completed' }); toast('Marked as completed.', 'success'); dlg.close(); }
      else if (b.dataset.do === 'delete') {
        if (!(await confirmDialog({ title: 'Delete this engagement?', message: 'It will move to the recycle bin.', confirmLabel: 'Delete', danger: true }))) return;
        await store.softDelete('meetings', id); toast('Moved to the recycle bin.', 'success'); dlg.close();
      }
    } catch (err) { toastError(err); }
  });
}

export { fmtTime };
