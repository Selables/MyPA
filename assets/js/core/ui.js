// UI building blocks: toasts, dialogs, form fields, badges, empty states and small SVG charts.
import { html, raw, esc, mount, Raw } from './utils.js';
import { icon } from './icons.js';
import { friendlyError } from './firebase.js';

// ---------- toasts ----------
export function toast(message, type = 'info', timeout = 4200) {
  const host = document.getElementById('toasts');
  if (!host) return;
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.setAttribute('role', type === 'error' ? 'alert' : 'status');
  const ic = { success: 'checkCircle', error: 'alert', warning: 'alert', info: 'info' }[type] || 'info';
  mount(el, html`${icon(ic)}<div class="grow">${message}</div><button type="button" aria-label="Dismiss">${icon('x', 'sm')}</button>`);
  el.querySelector('button').onclick = () => el.remove();
  host.appendChild(el);
  if (timeout) setTimeout(() => el.remove(), timeout);
}
export function toastError(err) {
  console.warn('[MY P.A.]', err && err.code ? err.code : '', err && err.message ? err.message : err);
  toast(friendlyError(err), 'error', 6500);
}

// ---------- dialogs ----------
let openDialogs = 0;

/**
 * Opens a modal dialog. Returns { dlg, body, close, done } where done is a promise that
 * resolves with the value passed to close() (null when dismissed).
 */
export function openModal({ title, body, footer = null, size = '', onMount = null, dismissible = true, icon: ic = null }) {
  const dlg = document.createElement('dialog');
  dlg.className = `modal ${size}`;
  mount(dlg, html`
    <div class="modal-head">
      ${ic ? html`<div class="stat-icon tone-primary" style="width:36px;height:36px">${icon(ic)}</div>` : ''}
      <h2>${title}</h2>
      ${dismissible ? html`<button type="button" class="icon-btn sm" data-close aria-label="Close">${icon('x')}</button>` : ''}
    </div>
    <div class="modal-body">${body || ''}</div>
    ${footer ? html`<div class="modal-foot">${footer}</div>` : ''}`);
  document.body.appendChild(dlg);
  let resolve;
  const done = new Promise((r) => { resolve = r; });
  let closed = false;
  const close = (value = null) => {
    if (closed) return;
    closed = true;
    openDialogs = Math.max(0, openDialogs - 1);
    try { dlg.close(); } catch { /* already closed */ }
    dlg.remove();
    resolve(value);
  };
  dlg.addEventListener('cancel', (e) => { e.preventDefault(); if (dismissible) close(null); });
  dlg.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) close(null);
    else if (e.target === dlg && dismissible) {
      const r = dlg.getBoundingClientRect();
      const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
      if (!inside) close(null);
    }
  });
  openDialogs++;
  dlg.showModal();
  const api = { dlg, body: dlg.querySelector('.modal-body'), close, done };
  if (onMount) onMount(api);
  const first = dlg.querySelector('[autofocus], .modal-body input:not([type=hidden]):not([readonly]), .modal-body select, .modal-body textarea');
  if (first) setTimeout(() => first.focus(), 30);
  return api;
}
export const dialogOpen = () => openDialogs > 0;

/**
 * Close every open dialog that the user could dismiss (used on navigation, vault lock and app
 * lock, so decrypted details never stay on screen). Non-dismissible dialogs — such as the
 * one-time recovery key — stay open.
 */
export function closeDialogs() {
  document.querySelectorAll('dialog[open]').forEach((d) => d.dispatchEvent(new Event('cancel', { cancelable: true })));
}

/**
 * A dialog that wraps its body in a <form>. onSubmit(data, api) may return false to keep
 * the dialog open; thrown errors are shown and keep it open.
 */
export function formModal({ title, body, submitLabel = 'Save', size = '', onSubmit, onMount = null, extraFooter = null, danger = false, icon: ic = null }) {
  const formId = 'f' + Math.random().toString(36).slice(2);
  const footer = html`
    ${extraFooter ? html`<div class="left">${extraFooter}</div>` : ''}
    <button type="button" class="btn" data-close>Cancel</button>
    <button type="submit" form="${formId}" class="btn ${danger ? 'btn-danger' : 'btn-primary'}">${submitLabel}</button>`;
  const api = openModal({
    title, size, footer, icon: ic,
    body: html`<form id="${formId}" class="form" novalidate autocomplete="off">${body}</form>`,
    onMount: (a) => {
      const form = a.dlg.querySelector('form');
      a.form = form;
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!form.checkValidity()) { form.reportValidity(); return; }
        const btn = a.dlg.querySelector(`button[form="${formId}"]`);
        setBusy(btn, true);
        try {
          const res = await onSubmit(formToObject(form), a);
          if (res !== false) a.close(res === undefined ? true : res);
        } catch (err) {
          toastError(err);
        } finally {
          setBusy(btn, false);
        }
      });
      if (onMount) onMount(a);
    }
  });
  return api;
}

export function confirmDialog({ title = 'Are you sure?', message = '', confirmLabel = 'Confirm', danger = false, requireText = null, icon: ic = null }) {
  const api = openModal({
    title, size: 'sm', icon: ic || (danger ? 'alert' : null),
    body: html`<p class="muted">${message}</p>
      ${requireText ? html`<div class="field mt-2"><label>Type <b>${requireText}</b> to confirm</label><input class="input" data-req autocomplete="off"></div>` : ''}`,
    footer: html`<button type="button" class="btn" data-close>Cancel</button>
      <button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-ok ${requireText ? 'disabled' : ''}>${confirmLabel}</button>`,
    onMount: (a) => {
      const ok = a.dlg.querySelector('[data-ok]');
      ok.onclick = () => a.close(true);
      const inp = a.dlg.querySelector('[data-req]');
      if (inp) inp.addEventListener('input', () => { ok.disabled = inp.value.trim() !== requireText; });
    }
  });
  return api.done.then((v) => v === true);
}

export function promptDialog({ title, label, value = '', placeholder = '', submitLabel = 'Save', type = 'text', hint = '' }) {
  return formModal({
    title, size: 'sm', submitLabel,
    body: field({ label, name: 'value', value, placeholder, required: true, type, hint, attrs: 'autofocus' }),
    onSubmit: (d) => d.value
  }).done;
}

// ---------- forms ----------
export function formToObject(form) {
  const out = {};
  for (const el of form.elements) {
    if (!el.name || el.disabled) continue;
    const n = el.name;
    if (el.type === 'checkbox') {
      if (n.endsWith('[]')) { const k = n.slice(0, -2); out[k] = out[k] || []; if (el.checked) out[k].push(el.value); }
      else out[n] = el.checked;
    } else if (el.type === 'radio') {
      if (el.checked) out[n] = el.value;
    } else if (el.tagName === 'SELECT' && el.multiple) {
      out[n] = Array.from(el.selectedOptions).map((o) => o.value);
    } else if (n.endsWith('[]')) {
      const k = n.slice(0, -2); out[k] = out[k] || []; out[k].push(el.value);
    } else {
      // Passwords are never trimmed, including while they are shown as plain text.
      out[n] = el.type === 'password' || el.hasAttribute('data-pw') ? el.value : el.value.trim();
    }
  }
  return out;
}

export function setBusy(btn, busy) {
  if (!btn) return;
  if (busy) {
    btn.dataset.label = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner sm"></span>';
  } else if (btn.dataset.label !== undefined) {
    btn.innerHTML = btn.dataset.label;
    delete btn.dataset.label;
    btn.disabled = false;
  }
}

function optionList(options, value) {
  const vals = Array.isArray(value) ? value.map(String) : [String(value ?? '')];
  return options.map((o) => {
    const opt = typeof o === 'object' ? o : { value: o, label: o };
    return html`<option value="${opt.value}" ${vals.includes(String(opt.value)) ? raw('selected') : ''}>${opt.label}</option>`;
  });
}

/** Builds a labelled form control. `attrs` is a trusted raw attribute string. */
export function field({ label = '', name, type = 'text', value = '', required = false, placeholder = '', hint = '', options = null, rows = 4, attrs = '', min = null, max = null, step = null, autocomplete = 'off', id = null, cls = '' }) {
  const fid = id || 'fld-' + name + '-' + Math.random().toString(36).slice(2, 7);
  const common = raw(`id="${esc(fid)}" name="${esc(name)}" ${required ? 'required' : ''} ${attrs}`);
  let control;
  if (type === 'select') {
    control = html`<select class="select" ${common}>${optionList(options || [], value)}</select>`;
  } else if (type === 'textarea') {
    control = html`<textarea class="textarea" rows="${rows}" placeholder="${placeholder}" ${common}>${value ?? ''}</textarea>`;
  } else if (type === 'switch') {
    return html`<label class="switch ${cls}"><input type="checkbox" ${common} ${value ? raw('checked') : ''}><span class="track"></span><span>${label}</span></label>`;
  } else if (type === 'checkbox') {
    return html`<label class="check ${cls}"><input type="checkbox" ${common} ${value ? raw('checked') : ''}><span>${label}</span></label>`;
  } else if (type === 'password') {
    control = passwordInput({ id: fid, name, value, placeholder, autocomplete, attrs: `${required ? 'required' : ''} ${attrs}` });
  } else {
    const extra = raw([min !== null ? `min="${esc(min)}"` : '', max !== null ? `max="${esc(max)}"` : '', step !== null ? `step="${esc(step)}"` : ''].join(' '));
    control = html`<input class="input" type="${type}" value="${value ?? ''}" placeholder="${placeholder}" autocomplete="${autocomplete}" ${extra} ${common}>`;
  }
  return html`<div class="field ${cls}">
    ${label ? html`<label for="${fid}">${label}${required ? html` <span class="req">*</span>` : ''}</label>` : ''}
    ${control}
    ${hint ? html`<div class="hint">${hint}</div>` : ''}
  </div>`;
}

// ---------- password fields ----------
/**
 * A password input with a show/hide eye inside the field. Every password or secret input in
 * the app uses this, so they all behave the same. `attrs` is a trusted raw attribute string;
 * `buttons` is extra markup for the same addon area (e.g. a Generate button).
 */
export function passwordInput({ name, id = null, value = '', placeholder = '', autocomplete = 'off', attrs = '', cls = '', what = 'password', buttons = null }) {
  return html`<div class="input-group${buttons ? ' two' : ''}">
    <input class="input ${cls}" type="password" data-pw ${id ? raw(`id="${esc(id)}"`) : ''} name="${name}" value="${value ?? ''}" placeholder="${placeholder}" autocomplete="${autocomplete}" spellcheck="false" autocapitalize="off" autocorrect="off" ${raw(attrs)}>
    <div class="addon"><button type="button" class="icon-btn sm" data-pw-eye data-what="${what}" aria-label="Show ${what}" title="Show ${what}" aria-pressed="false">${icon('eye')}</button>${buttons || ''}</div>
  </div>`;
}

// One handler for every eye button, wherever and whenever it is rendered.
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-pw-eye]');
  if (!b) return;
  const inp = b.closest('.input-group') && b.closest('.input-group').querySelector('input');
  if (!inp) return;
  e.preventDefault();
  const show = inp.type === 'password';
  // Shown passwords must never reach a spell-checking service.
  inp.spellcheck = false;
  inp.type = show ? 'text' : 'password';
  const what = b.dataset.what || 'password';
  const label = `${show ? 'Hide' : 'Show'} ${what}`;
  b.setAttribute('aria-label', label);
  b.title = label;
  b.setAttribute('aria-pressed', String(show));
  mount(b, html`${icon(show ? 'eyeOff' : 'eye')}`);
});

// ---------- small components ----------
export function badge(text, tone = '', dot = false) {
  return html`<span class="badge ${tone}">${dot ? raw('<span class="bullet"></span>') : ''}${text}</span>`;
}

export const PRIORITIES = [
  { value: 'low', label: 'Low', tone: '' },
  { value: 'medium', label: 'Medium', tone: 'info' },
  { value: 'high', label: 'High', tone: 'warning' },
  { value: 'urgent', label: 'Urgent', tone: 'danger' }
];
export function priorityBadge(p) {
  const x = PRIORITIES.find((o) => o.value === p) || PRIORITIES[1];
  return badge(x.label, x.tone, true);
}

export function emptyState({ icon: ic = 'inbox', title, text = '', action = null, small = false }) {
  return html`<div class="empty ${small ? 'sm' : ''}">
    <div class="empty-icon">${icon(ic)}</div>
    <h3>${title}</h3>
    ${text ? html`<p>${text}</p>` : ''}
    ${action || ''}
  </div>`;
}

export function progressBar(value, tone = '', small = false) {
  const v = Math.max(0, Math.min(100, Math.round(value || 0)));
  return html`<div class="progress ${small ? 'sm' : ''} ${tone}" role="progressbar" aria-valuenow="${v}" aria-valuemin="0" aria-valuemax="100"><i style="width:${v}%"></i></div>`;
}

export function avatar(name, photo, cls = '') {
  if (photo && /^data:image\/(png|jpe?g|webp);base64,/.test(photo)) return html`<span class="avatar ${cls}"><img src="${photo}" alt=""></span>`;
  const parts = String(name || '?').trim().split(/\s+/);
  const ini = ((parts[0] || '?')[0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
  return html`<span class="avatar ${cls}">${ini}</span>`;
}

export function menu(items, { label = 'More actions', iconName = 'more', left = false, btnClass = 'icon-btn sm' } = {}) {
  return html`<div class="menu-wrap">
    <button type="button" class="${btnClass}" data-menu-toggle aria-haspopup="true" aria-label="${label}">${icon(iconName)}</button>
    <div class="menu ${left ? 'left' : ''} hidden" role="menu">
      ${items.filter(Boolean).map((it) => it === '-' ? raw('<hr>') : html`<button type="button" role="menuitem" class="${it.danger ? 'danger' : ''}" data-action="${it.action}" ${it.id ? raw(`data-id="${esc(it.id)}"`) : ''} ${it.extra ? raw(it.extra) : ''}>${icon(it.icon || 'chevronRight')}${it.label}</button>`)}
    </div>
  </div>`;
}

export function segmented(name, options, value) {
  return html`<div class="segmented" role="tablist">${options.map((o) => html`<button type="button" role="tab" data-seg="${name}" data-value="${o.value}" class="${o.value === value ? 'active' : ''}" aria-selected="${o.value === value}">${o.icon ? icon(o.icon, 'sm') : ''}${o.label}</button>`)}</div>`;
}

// ---------- charts (plain SVG, real data only) ----------
export function donut(segments, { size = 150, thickness = 20, center = '', sub = '' } = {}) {
  const total = segments.reduce((s, x) => s + (x.value || 0), 0);
  const r = (size - thickness) / 2, c = 2 * Math.PI * r, cx = size / 2;
  let offset = 0;
  const arcs = total ? segments.filter((s) => s.value > 0).map((s) => {
    const len = (s.value / total) * c;
    const el = `<circle cx="${cx}" cy="${cx}" r="${r}" fill="none" stroke="${esc(s.color)}" stroke-width="${thickness}" stroke-dasharray="${len.toFixed(2)} ${(c - len).toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 ${cx} ${cx})"><title>${esc(s.label)}: ${s.value}</title></circle>`;
    offset += len;
    return el;
  }).join('') : '';
  return raw(`<svg class="chart" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img" aria-label="${esc(segments.map((s) => s.label + ' ' + s.value).join(', '))}">
    <circle cx="${cx}" cy="${cx}" r="${r}" fill="none" stroke="var(--surface-3)" stroke-width="${thickness}"/>${arcs}
    <text x="50%" y="${sub ? '47%' : '50%'}" text-anchor="middle" dominant-baseline="middle" class="donut-center" style="font-size:${Math.round(size / 6)}px">${esc(center)}</text>
    ${sub ? `<text x="50%" y="62%" text-anchor="middle" dominant-baseline="middle" style="font-size:11px">${esc(sub)}</text>` : ''}
  </svg>`);
}

export function legend(segments) {
  return html`<div class="legend">${segments.map((s) => html`<span><i class="legend-swatch" style="background:${s.color}"></i>${s.label} <b>${s.value}</b></span>`)}</div>`;
}

export function barChart(data, { height = 170, color = 'var(--primary)', valueFormat = (v) => v } = {}) {
  const w = Math.max(280, data.length * 46), padB = 26, padT = 18;
  const max = Math.max(1, ...data.map((d) => d.value || 0));
  const bw = (w / data.length) * 0.56;
  const ih = height - padB - padT;
  let bars = '';
  data.forEach((d, i) => {
    const x = (w / data.length) * i + ((w / data.length) - bw) / 2;
    const h = ((d.value || 0) / max) * ih;
    const y = padT + ih - h;
    bars += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(h, d.value ? 2 : 0).toFixed(1)}" rx="5" fill="${esc(d.color || color)}"><title>${esc(d.label)}: ${esc(valueFormat(d.value))}</title></rect>`;
    if (d.value) bars += `<text x="${(x + bw / 2).toFixed(1)}" y="${(y - 5).toFixed(1)}" text-anchor="middle">${esc(valueFormat(d.value))}</text>`;
    bars += `<text x="${(x + bw / 2).toFixed(1)}" y="${height - 8}" text-anchor="middle">${esc(d.label)}</text>`;
  });
  return raw(`<svg class="chart" viewBox="0 0 ${w} ${height}" preserveAspectRatio="none" style="height:${height}px" role="img" aria-label="${esc(data.map((d) => d.label + ' ' + d.value).join(', '))}">
    <line class="grid-line" x1="0" x2="${w}" y1="${padT + ih}" y2="${padT + ih}"/>${bars}</svg>`);
}

export function barList(rows, { format = (v) => v } = {}) {
  const max = Math.max(1, ...rows.map((r) => r.value || 0));
  return html`<div class="bar-list">${rows.map((r) => html`<div class="bl-row"><span class="truncate">${r.label}</span>
    <div class="progress"><i style="width:${Math.round(((r.value || 0) / max) * 100)}%;background:${r.color || 'var(--primary)'}"></i></div>
    <span class="text-right small strong">${format(r.value)}</span></div>`)}</div>`;
}

// ---------- password strength ----------
const COMMON = ['password', '123456', 'qwerty', 'letmein', 'welcome', 'admin', 'iloveyou', 'monkey', 'dragon', 'football', 'abc123', 'login', 'princess', 'master', 'sunshine', 'passw0rd', 'shadow', 'baseball', 'superman', 'trustno1'];
export function passwordStrength(pw) {
  pw = String(pw || '');
  if (!pw) return { score: 0, label: 'Empty', color: 'var(--border-strong)', bits: 0 };
  let pool = 0;
  if (/[a-z]/.test(pw)) pool += 26;
  if (/[A-Z]/.test(pw)) pool += 26;
  if (/\d/.test(pw)) pool += 10;
  if (/[^A-Za-z0-9]/.test(pw)) pool += 33;
  let bits = pw.length * Math.log2(Math.max(pool, 1));
  const lower = pw.toLowerCase();
  if (COMMON.some((c) => lower.includes(c))) bits *= 0.45;
  if (/(.)\1{2,}/.test(pw)) bits *= 0.8;
  if (/(0123|1234|2345|3456|4567|5678|6789|abcd|bcde|qwer|asdf|zxcv)/i.test(pw)) bits *= 0.8;
  if (/^\d+$/.test(pw)) bits *= 0.7;
  const score = bits < 28 ? 0 : bits < 40 ? 1 : bits < 60 ? 2 : bits < 80 ? 3 : 4;
  const labels = ['Very weak', 'Weak', 'Fair', 'Strong', 'Very strong'];
  const colors = ['var(--danger)', 'var(--danger)', 'var(--warning)', 'var(--success)', 'var(--success)'];
  return { score, label: labels[score], color: colors[score], bits: Math.round(bits) };
}

export function strengthMeter(pw) {
  const s = passwordStrength(pw);
  return html`<div class="strength"><i style="width:${pw ? (s.score + 1) * 20 : 0}%;background:${s.color}"></i></div>
    <div class="hint">${pw ? html`Strength: <b style="color:${s.color}">${s.label}</b> · about ${s.bits} bits` : 'Enter a password to see its strength'}</div>`;
}

export { Raw };
