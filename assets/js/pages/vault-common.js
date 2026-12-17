// Shared Personal Vault UI: the lock / setup / recovery gate, encrypted entry storage, the
// structured entry editor (identity, financial, personal records), secret display with
// audited reveal and copy, and encrypted file attachments.
//
// Everything a vault entry contains is encrypted in this browser before it is written
// (see core/crypto.js). The only plaintext fields Firestore sees are the entry kind
// (credential / record / identity / financial), timestamps and the key version.
import * as store from '../core/store.js';
import * as vault from '../core/crypto.js';
import * as files from '../core/files.js';
import { F } from '../core/firebase.js';
import { notify } from '../core/reminders.js';
import { audit } from '../core/audit.js';
import { html, raw, mount, formatBytes, sortBy, safeHref, downloadBlob, parseTags } from '../core/utils.js';
import { icon } from '../core/icons.js';
import { openModal, formModal, field, toast, toastError, confirmDialog, setBusy, strengthMeter, emptyState, passwordStrength } from '../core/ui.js';
import { fmtDate, fmtDateTime, todayKey, isKey, daysBetween } from '../core/time.js';

export const KIND_LABELS = { credential: 'Password', record: 'Personal record', identity: 'Identity document', financial: 'Financial record' };
export const KIND_ICONS = { credential: 'key', record: 'notebook', identity: 'idCard', financial: 'wallet' };

// ---------- gate: setup / locked / unlocked ----------

/**
 * Shows the vault setup or unlock screen until the vault is unlocked, then calls
 * mountUnlocked(root). mountUnlocked may return { refresh } to be told about later changes
 * (entries decrypted, edited on another device) without losing page state.
 */
export async function gate(ctx, { title, sub, mountUnlocked }) {
  const { root } = ctx;
  mount(root, html`<div class="row" style="padding:40px;justify-content:center"><div class="spinner"></div></div>`);
  await store.whenReady(['vaultMeta', 'vault', 'files']);
  let state = null;
  let api = null;
  const apply = () => {
    const s = !vault.isSetUp() ? 'unset' : vault.isUnlocked() ? 'unlocked' : 'locked';
    if (s === state) { if (s === 'unlocked' && api && api.refresh) api.refresh(); return; }
    state = s;
    api = null;
    if (s === 'unlocked') api = mountUnlocked(root) || null;
    else if (s === 'locked') renderLocked(root, { title, sub });
    else renderSetup(root, { title, sub });
  };
  ctx.onCleanup(vault.onVaultChange(apply));
  ctx.watch(['vaultMeta'], apply);
  apply();
}

function header(title, sub, unlocked) {
  return html`<div class="page-header">
    <div><h1>${title}</h1><div class="sub">${sub}</div></div>
    <div class="page-actions"><span class="vault-status ${unlocked ? 'unlocked' : 'locked'}">${icon(unlocked ? 'unlock' : 'lock', 'sm')} ${unlocked ? 'Unlocked' : 'Locked'}</span></div>
  </div>`;
}

export function unlockedHeader(title, sub, actions = '') {
  return html`<div class="page-header">
    <div><h1>${title}</h1><div class="sub">${sub}</div></div>
    <div class="page-actions">${actions}<button class="btn" data-lock-now>${icon('lock')} Lock vault</button></div>
  </div>`;
}

/** Wires the "Lock vault" button rendered by unlockedHeader. */
export function wireLock(root) {
  const b = root.querySelector('[data-lock-now]');
  if (b) b.onclick = () => { vault.lock('manual'); toast('Vault locked.', 'success'); };
}

function renderLocked(root, { title, sub }) {
  mount(root, html`${header(title, sub, false)}
    <div class="card pad vault-lock">
      <div class="lock-badge">${icon('lock')}</div>
      <h2>Your vault is locked</h2>
      <p class="muted mt-1">Enter your vault master password. It is different from your sign-in password and is never sent anywhere: it unlocks your encryption key on this device only.</p>
      <form class="form mt-3" data-unlock novalidate>
        <div class="input-group"><input class="input" type="password" name="master" placeholder="Master password" autocomplete="off" required autofocus aria-label="Master password">
          <div class="addon"><button type="button" class="icon-btn sm" data-toggle aria-label="Show password">${icon('eye')}</button></div></div>
        <div class="danger-text small hidden" data-wait></div>
        <button class="btn btn-primary btn-block" type="submit">${icon('unlock')} Unlock vault</button>
      </form>
      <button class="btn btn-ghost btn-block mt-1" data-recover>Forgot your master password? Use your recovery key</button>
    </div>`);
  const form = root.querySelector('[data-unlock]');
  const waitEl = root.querySelector('[data-wait]');
  const showWait = () => {
    const w = vault.unlockWaitMs();
    waitEl.classList.toggle('hidden', !w);
    if (w) waitEl.textContent = `Too many failed attempts. Try again in ${Math.ceil(w / 1000)} seconds.`;
  };
  showWait();
  const timer = setInterval(() => { if (!document.body.contains(form)) clearInterval(timer); else showWait(); }, 1000);
  root.querySelector('[data-toggle]').onclick = (e) => {
    const inp = form.master;
    inp.type = inp.type === 'password' ? 'text' : 'password';
    mount(e.currentTarget, html`${icon(inp.type === 'password' ? 'eye' : 'eyeOff')}`);
  };
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!form.master.value) { form.master.focus(); return; }
    const btn = form.querySelector('[type=submit]');
    setBusy(btn, true);
    try {
      await vault.unlock(form.master.value);
      form.master.value = '';
    } catch (err) {
      toastError(err);
      form.master.select();
      showWait();
    } finally {
      setBusy(btn, false);
    }
  });
  root.querySelector('[data-recover]').onclick = () => recoverFlow();
}

function renderSetup(root, { title, sub }) {
  mount(root, html`${header(title, sub, false)}
    <div class="card pad" style="max-width:640px;margin:10px auto">
      <div class="row start gap-lg">
        <div class="stat-icon tone-primary" style="width:52px;height:52px">${icon('shieldCheck')}</div>
        <div class="grow">
          <h2>Create your Personal Vault</h2>
          <p class="muted mt-1">Your vault keeps passwords, identity documents, financial records, personal records and secret files encrypted with AES-256-GCM. Encryption and decryption happen only in your browser, using a key derived from a <b>master password</b> that you choose now.</p>
        </div>
      </div>
      <div class="banner warning mt-3">${icon('alert')}<div class="grow small"><b>MY P.A. cannot see or reset your master password.</b> If you forget it, the only way back in is the recovery key you'll be shown in the next step. Without either, the vault contents cannot be recovered by anyone.</div></div>
      <form class="form mt-2" data-setup novalidate>
        <div class="field"><label for="vm1">Master password <span class="req">*</span></label>
          <input class="input" id="vm1" type="password" name="master" autocomplete="new-password" required minlength="10">
          <div data-meter>${strengthMeter('')}</div>
          <div class="hint">Use at least 10 characters. A long passphrase of several unrelated words is strong and easy to remember. Don't reuse your sign-in password.</div></div>
        ${field({ label: 'Confirm master password', name: 'confirm', type: 'password', required: true, autocomplete: 'new-password' })}
        ${field({ label: 'I understand that my master password cannot be reset by MY P.A., and that I must keep my recovery key safe.', name: 'ack', type: 'checkbox' })}
        <button class="btn btn-primary btn-lg" type="submit">${icon('shield')} Create vault</button>
      </form>
    </div>`);
  const form = root.querySelector('[data-setup]');
  form.master.addEventListener('input', () => mount(root.querySelector('[data-meter]'), strengthMeter(form.master.value)));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const pw = form.master.value;
    if (pw.length < 10) { toast('Use at least 10 characters for the master password.', 'warning'); return; }
    if (pw !== form.confirm.value) { toast('The master passwords do not match.', 'warning'); return; }
    if (!form.ack.checked) { toast('Please confirm that you understand how the master password works.', 'warning'); return; }
    const btn = form.querySelector('[type=submit]');
    setBusy(btn, true);
    try {
      const key = await vault.setupVault(pw);
      form.reset();
      await showRecoveryKey(key, 'Your vault is ready');
    } catch (err) {
      toastError(err);
      setBusy(btn, false);
    }
  });
}

/** Shows a new recovery key once. The dialog cannot be dismissed until the user confirms. */
export function showRecoveryKey(key, title = 'Your new recovery key') {
  const m = openModal({
    title, icon: 'key', dismissible: false,
    body: html`<p class="muted">This recovery key unlocks your vault if you forget your master password. <b>It is shown only once.</b> Store it somewhere safe and offline: printed, or in a separate password manager.</p>
      <div class="recovery-key mt-2" data-key>${key}</div>
      <div class="row wrap gap-sm mt-2"><button class="btn btn-sm" data-copy>${icon('copy', 'sm')} Copy</button><button class="btn btn-sm" data-dl>${icon('download', 'sm')} Download as text file</button><button class="btn btn-sm" data-print>${icon('printer', 'sm')} Print</button></div>
      <div class="mt-3">${field({ label: 'I have stored my recovery key somewhere safe.', name: 'saved', type: 'checkbox' })}</div>`,
    footer: html`<button class="btn btn-primary" data-done disabled>Done</button>`,
    onMount: (api) => {
      const done = api.dlg.querySelector('[data-done]');
      api.dlg.querySelector('[name=saved]').addEventListener('change', (e) => { done.disabled = !e.target.checked; });
      done.onclick = () => api.close(true);
      api.dlg.querySelector('[data-copy]').onclick = async () => { try { await vault.copySecret(key, 120); toast('Recovery key copied. The clipboard is cleared in 2 minutes.', 'success'); } catch (e) { toastError(e); } };
      api.dlg.querySelector('[data-dl]').onclick = () => downloadBlob(new Blob([`MY P.A. — Personal Vault recovery key\r\n\r\n${key}\r\n\r\nCreated: ${new Date().toISOString()}\r\nKeep this file offline and private. Anyone with this key and access to your account can open your vault.\r\n`], { type: 'text/plain' }), 'mypa-vault-recovery-key.txt');
      api.dlg.querySelector('[data-print]').onclick = () => {
        const w = window.open('', '_blank', 'noopener=no,width=600,height=400');
        if (!w) { toast('Allow pop-ups to print, or copy the key instead.', 'warning'); return; }
        w.document.title = 'MY P.A. recovery key';
        const p = w.document.createElement('pre');
        p.style.cssText = 'font:16px monospace;padding:24px;white-space:pre-wrap';
        p.textContent = `MY P.A. — Personal Vault recovery key\n\n${key}\n\nCreated: ${new Date().toLocaleString()}`;
        w.document.body.appendChild(p);
        w.print();
      };
    }
  });
  return m.done;
}

export function recoverFlow() {
  return formModal({
    title: 'Recover your vault', icon: 'key', submitLabel: 'Recover vault',
    body: html`<p class="muted">Enter the recovery key you saved when you created the vault, then choose a new master password.</p>
      ${field({ label: 'Recovery key', name: 'key', required: true, placeholder: 'XXXX-XXXX-XXXX-…', attrs: 'autocomplete="off" spellcheck="false" autofocus' })}
      <div class="field"><label>New master password <span class="req">*</span></label><input class="input" type="password" name="master" required autocomplete="new-password"><div data-meter>${strengthMeter('')}</div></div>
      ${field({ label: 'Confirm new master password', name: 'confirm', type: 'password', required: true, autocomplete: 'new-password' })}`,
    onMount: (api) => {
      const f = api.form;
      f.master.addEventListener('input', () => mount(api.dlg.querySelector('[data-meter]'), strengthMeter(f.master.value)));
    },
    onSubmit: async (d) => {
      if (d.master.length < 10) { toast('Use at least 10 characters for the master password.', 'warning'); return false; }
      if (d.master !== d.confirm) { toast('The master passwords do not match.', 'warning'); return false; }
      await vault.recover(d.key, d.master);
      toast('Vault recovered and unlocked with your new master password. Consider generating a new recovery key in Security & Privacy.', 'success', 8000);
    }
  }).done;
}

// ---------- entry storage ----------

export async function saveEntry(kind, id, data) {
  if (id) {
    await store.update('vault', id, await vault.encryptEntry(id, data));
    audit('vault.item_updated', kind, id);
    return id;
  }
  const newId = store.newId('vault');
  await store.create('vault', { kind, ...(await vault.encryptEntry(newId, data)) }, newId);
  audit('vault.item_created', kind, newId);
  return newId;
}

/** Moves an entry and its secret files to the recycle bin with one shared timestamp. */
export async function trashEntry(id) {
  const now = Date.now();
  const batch = F.writeBatch(store._db());
  batch.update(store.docRef('vault', id), { deletedAt: now, updatedAt: F.serverTimestamp() });
  for (const f of store.all('files')) if (f.vault && f.ownerEntry === id) batch.update(store.docRef('files', f.id), { deletedAt: now, updatedAt: F.serverTimestamp() });
  await batch.commit();
  const e = store.get('vault', id);
  audit('vault.item_deleted', e ? e.kind : 'vault', id);
}

export async function confirmTrash(id, label = 'this item') {
  if (!(await confirmDialog({ title: `Delete ${label}?`, message: 'It moves to the recycle bin (still encrypted) together with its attached files. You can restore it until it is permanently deleted.', confirmLabel: 'Move to bin', danger: true }))) return false;
  await trashEntry(id);
  toast('Moved to the recycle bin.', 'success');
  return true;
}

// ---------- secrets in the UI ----------

const MASK = '••••••••••';

/**
 * Builds a reveal/copy helper for one dialog or page section. Secret values stay in a local
 * array and only reach the DOM when the user reveals them.
 */
export function secretKit(kind, entryId) {
  const values = [];
  return {
    cell(value) {
      if (!value) return html`<span class="faint">—</span>`;
      const i = values.push(String(value)) - 1;
      return html`<span class="row gap-xs wrap"><span class="secret" data-secret="${i}">${MASK}</span>
        <button type="button" class="icon-btn sm" data-reveal="${i}" aria-label="Reveal">${icon('eye', 'sm')}</button>
        <button type="button" class="icon-btn sm" data-copy-secret="${i}" aria-label="Copy">${icon('copy', 'sm')}</button></span>`;
    },
    wire(el) {
      el.addEventListener('click', async (e) => {
        const r = e.target.closest('[data-reveal]');
        if (r) {
          e.preventDefault();
          const i = +r.dataset.reveal;
          const span = el.querySelector(`[data-secret="${i}"]`);
          const shown = span.dataset.shown === '1';
          span.textContent = shown ? MASK : values[i];
          span.dataset.shown = shown ? '0' : '1';
          mount(r, html`${icon(shown ? 'eye' : 'eyeOff', 'sm')}`);
          if (!shown) { vault.touchVault(); audit('vault.secret_revealed', kind, entryId); }
          return;
        }
        const c = e.target.closest('[data-copy-secret]');
        if (c) {
          e.preventDefault();
          try {
            await vault.copySecret(values[+c.dataset.copySecret]);
            vault.touchVault();
            audit('vault.secret_copied', kind, entryId);
            toast('Copied. The clipboard is cleared in 30 seconds.', 'success');
          } catch (err) { toastError(err); }
        }
      });
    }
  };
}

// ---------- structured entries (identity, financial, records) ----------

export const ID_TYPES = ['Passport', 'National ID card', "Driver's licence", 'Birth certificate', 'Residence permit', 'Visa', 'Voter ID', 'Tax ID / social security', 'Health insurance card', 'Student ID', 'Work permit', 'Other'];
export const FIN_TYPES = ['Bank account', 'Debit / credit card', 'Mobile money', 'Insurance policy', 'Investment', 'Pension', 'Loan / mortgage', 'Tax record', 'Other'];
export const FIELD_TYPES = [
  { value: 'text', label: 'Text' }, { value: 'secret', label: 'Secret (hidden)' }, { value: 'date', label: 'Date' },
  { value: 'number', label: 'Number' }, { value: 'url', label: 'Web address' }, { value: 'multiline', label: 'Long text' }
];

export const RECORD_TEMPLATES = {
  'Secure note': [],
  'Medical information': [['Blood type', 'text'], ['Allergies', 'multiline'], ['Medications', 'multiline'], ['Conditions', 'multiline'], ['Doctor', 'text'], ['Doctor phone', 'text'], ['Health insurance number', 'secret']],
  'Emergency information': [['Emergency contacts', 'multiline'], ['Instructions', 'multiline']],
  'Vehicle': [['Make and model', 'text'], ['Registration number', 'text'], ['VIN / chassis number', 'secret'], ['Insurance policy', 'text'], ['Next service', 'date']],
  'Wi-Fi network': [['Network name', 'text'], ['Password', 'secret'], ['Security type', 'text']],
  'Software licence': [['Product', 'text'], ['Licence key', 'secret'], ['Registered email', 'text'], ['Purchase date', 'date']],
  'Membership': [['Organisation', 'text'], ['Member number', 'text'], ['Renewal date', 'date']],
  'Education': [['Institution', 'text'], ['Qualification', 'text'], ['Year', 'number'], ['Certificate number', 'text']],
  'Property': [['Address', 'multiline'], ['Title / deed number', 'secret'], ['Purchase date', 'date']],
  'Custom': []
};

/** Fixed fields per kind: [key, label, type, options?] */
const FIXED = {
  identity: [['docType', 'Document type', 'select', ID_TYPES], ['holder', 'Name on document', 'text'], ['number', 'Document number', 'secret'], ['issuer', 'Issuing authority', 'text'], ['country', 'Country', 'text'], ['issueDate', 'Issue date', 'date'], ['expiryDate', 'Expiry date', 'date']],
  financial: [['finType', 'Type', 'select', FIN_TYPES], ['institution', 'Institution / provider', 'text'], ['holder', 'Account holder', 'text'], ['number', 'Account / card / policy number', 'secret'], ['code', 'Branch, sort or routing code', 'text'], ['pin', 'PIN or access code', 'secret'], ['expiryDate', 'Expiry / renewal date', 'date'], ['phone', 'Support phone', 'text'], ['website', 'Website', 'url']],
  record: []
};

export function fixedFields(kind) { return FIXED[kind] || []; }

export function customFieldRow(f = { label: '', type: 'text', value: '' }) {
  const inputType = { secret: 'password', date: 'date', number: 'number', url: 'url' }[f.type] || 'text';
  return html`<div class="field-row" data-cf>
    <input class="input" name="cf_label[]" placeholder="Label" value="${f.label}" maxlength="80" aria-label="Field label">
    <select class="select" name="cf_type[]" aria-label="Field type">${FIELD_TYPES.map((t) => html`<option value="${t.value}" ${t.value === f.type ? raw('selected') : ''}>${t.label}</option>`)}</select>
    ${f.type === 'multiline' ? html`<textarea class="textarea" rows="2" name="cf_value[]" placeholder="Value" aria-label="Field value">${f.value}</textarea>` : html`<input class="input" type="${inputType}" name="cf_value[]" placeholder="Value" value="${f.value}" autocomplete="off" aria-label="Field value">`}
    <button type="button" class="icon-btn sm" data-cf-remove aria-label="Remove field">${icon('x', 'sm')}</button>
  </div>`;
}

export function readCustomFields(d) {
  const labels = d.cf_label || [], types = d.cf_type || [], vals = d.cf_value || [];
  const out = [];
  for (let i = 0; i < labels.length; i++) {
    const label = String(labels[i] || '').trim().slice(0, 80);
    const value = String(vals[i] ?? '').slice(0, 5000);
    if (!label && !value) continue;
    out.push({ label: label || 'Field', type: FIELD_TYPES.some((t) => t.value === types[i]) ? types[i] : 'text', value });
  }
  return out.slice(0, 40);
}

export function wireCustomFields(dlg) {
  const box = dlg.querySelector('[data-cf-list]');
  dlg.querySelector('[data-cf-add]').onclick = () => { box.insertAdjacentHTML('beforeend', customFieldRow().s); box.lastElementChild.querySelector('input').focus(); };
  box.addEventListener('click', (e) => { const b = e.target.closest('[data-cf-remove]'); if (b) b.closest('[data-cf]').remove(); });
  box.addEventListener('change', (e) => {
    if (e.target.name !== 'cf_type[]') return;
    const row = e.target.closest('[data-cf]');
    const label = row.querySelector('[name="cf_label[]"]').value;
    const value = row.querySelector('[name="cf_value[]"]').value;
    row.outerHTML = customFieldRow({ label, type: e.target.value, value }).s;
  });
}

/** Editor for identity, financial and personal-record entries. */
export function editEntry(kind, id = null, { template = null } = {}) {
  const e = id ? vault.entry(id) : null;
  const d = e ? e.data : {};
  const fixed = fixedFields(kind);
  let custom = d.fields || [];
  if (!e && kind === 'record' && template && RECORD_TEMPLATES[template]) custom = RECORD_TEMPLATES[template].map(([label, type]) => ({ label, type, value: '' }));
  const titleHint = { identity: 'e.g. My passport', financial: 'e.g. Main current account', record: 'e.g. Family medical information' }[kind];
  return formModal({
    title: `${e ? 'Edit' : 'New'} ${KIND_LABELS[kind].toLowerCase()}`, size: 'lg', icon: KIND_ICONS[kind], submitLabel: e ? 'Save changes' : 'Save to vault',
    body: html`
      <div class="banner info">${icon('lock')}<div class="grow small">Everything in this form is encrypted on this device before it is saved.</div></div>
      <div class="form-row">${field({ label: 'Title', name: 'title', required: true, value: d.title || '', placeholder: titleHint, attrs: 'maxlength="120" autofocus' })}
        ${kind === 'record' ? field({ label: 'Category', name: 'category', type: 'select', options: Object.keys(RECORD_TEMPLATES), value: d.category || template || 'Custom' }) : html`<div></div>`}</div>
      ${chunkPairs(fixed).map((pair) => html`<div class="form-row">${pair.map(([k, label, type, opts]) => fixedControl(k, label, type, opts, d[k]))}</div>`)}
      ${kind === 'identity' ? field({ label: 'Remind me before it expires', name: 'remindDays', type: 'select', value: String(d.remindDays ?? 90), options: [{ value: '0', label: 'No reminder' }, { value: '30', label: '30 days before' }, { value: '60', label: '60 days before' }, { value: '90', label: '90 days before' }, { value: '180', label: '6 months before' }], hint: 'Expiry reminders appear when your vault is unlocked, because the date is encrypted.' }) : ''}
      <div class="field"><label>${kind === 'record' ? 'Fields' : 'Additional fields'}</label>
        <div class="col" data-cf-list>${custom.map((f) => customFieldRow(f))}</div>
        <div><button type="button" class="btn btn-sm" data-cf-add>${icon('plus', 'sm')} Add field</button></div></div>
      ${field({ label: 'Notes', name: 'notes', type: 'textarea', rows: 3, value: d.notes || '', attrs: 'maxlength="10000"' })}
      <div class="form-row">${field({ label: 'Tags', name: 'tags', value: (d.tags || []).join(', '), hint: 'Separate tags with commas.' })}<div class="field" style="align-content:end">${field({ label: 'Favourite', name: 'favorite', type: 'switch', value: d.favorite })}</div></div>`,
    onMount: (api) => {
      wireCustomFields(api.dlg);
      wireSecretToggles(api.dlg);
      if (kind === 'record' && !e) {
        api.form.category.addEventListener('change', (ev) => {
          const box = api.dlg.querySelector('[data-cf-list]');
          const hasValues = Array.from(box.querySelectorAll('[name="cf_value[]"]')).some((x) => x.value);
          if (hasValues) return;
          box.innerHTML = (RECORD_TEMPLATES[ev.target.value] || []).map(([label, type]) => customFieldRow({ label, type, value: '' }).s).join('');
        });
      }
    },
    onSubmit: async (f) => {
      const data = { title: f.title.slice(0, 120), notes: (f.notes || '').slice(0, 10000), tags: parseTags(f.tags), favorite: Boolean(f.favorite), fields: readCustomFields(f) };
      for (const [k, , type] of fixed) data[k] = type === 'url' ? safeHref(f[k]) : String(f[k] ?? '').slice(0, 500);
      if (kind === 'record') data.category = f.category;
      if (kind === 'identity') data.remindDays = Number(f.remindDays) || 0;
      await saveEntry(kind, id, data);
      toast(e ? 'Saved.' : 'Saved to your vault.', 'success');
      return true;
    }
  }).done;
}

function chunkPairs(arr) { const out = []; for (let i = 0; i < arr.length; i += 2) out.push(arr.slice(i, i + 2)); return out; }

function fixedControl(k, label, type, opts, value) {
  if (type === 'select') return field({ label, name: k, type: 'select', options: opts, value: value || opts[0] });
  if (type === 'secret') {
    return html`<div class="field"><label>${label}</label><div class="input-group"><input class="input secret" type="password" name="${k}" value="${value || ''}" autocomplete="off" maxlength="500">
      <div class="addon"><button type="button" class="icon-btn sm" data-show-secret aria-label="Show">${icon('eye', 'sm')}</button></div></div></div>`;
  }
  return field({ label, name: k, type: type === 'url' ? 'url' : type, value: value || '', attrs: 'maxlength="500"' });
}

export function wireSecretToggles(el) {
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-show-secret]');
    if (!b) return;
    const inp = b.closest('.input-group').querySelector('input');
    inp.type = inp.type === 'password' ? 'text' : 'password';
    mount(b, html`${icon(inp.type === 'password' ? 'eye' : 'eyeOff', 'sm')}`);
  });
}

/** Read-only detail dialog for identity, financial and record entries. */
export function showEntry(id, { onEdit } = {}) {
  const e = vault.entry(id);
  if (!e) { toast('This item is not available.', 'warning'); return; }
  const d = e.data || {};
  const kit = secretKit(e.kind, id);
  const val = (type, v) => {
    if (v === undefined || v === null || v === '') return html`<span class="faint">—</span>`;
    if (type === 'secret') return kit.cell(v);
    if (type === 'date') return isKey(v) ? fmtDate(v) : v;
    if (type === 'url') { const h = safeHref(v); return h ? html`<a href="${h}" target="_blank" rel="noopener noreferrer">${v}</a>` : v; }
    return v;
  };
  const exp = d.expiryDate && isKey(d.expiryDate) ? expiryBadge(d.expiryDate) : '';
  const m = openModal({
    title: d.title || KIND_LABELS[e.kind], size: 'lg', icon: KIND_ICONS[e.kind],
    body: html`<div class="row wrap gap-sm mb-2"><span class="badge primary">${KIND_LABELS[e.kind]}</span>${d.category ? html`<span class="badge">${d.category}</span>` : ''}${d.docType ? html`<span class="badge">${d.docType}</span>` : ''}${d.finType ? html`<span class="badge">${d.finType}</span>` : ''}${exp}${(d.tags || []).map((t) => html`<span class="tag">${t}</span>`)}</div>
      <div class="kv">
        ${fixedFields(e.kind).map(([k, label, type]) => d[k] ? html`<div class="k">${label}</div><div class="v">${val(type, d[k])}</div>` : '')}
        ${(d.fields || []).map((f) => html`<div class="k">${f.label}</div><div class="v">${val(f.type, f.value)}</div>`)}
        ${d.notes ? html`<div class="k">Notes</div><div class="v">${d.notes}</div>` : ''}
        <div class="k">Created</div><div class="v">${fmtDateTime(e.createdAt)}</div>
        <div class="k">Last updated</div><div class="v">${fmtDateTime(e.updatedAt)}</div>
      </div>
      <h4 class="mt-3 mb-1">Encrypted attachments</h4>
      <div data-att></div>`,
    footer: html`<div class="left"><button class="btn btn-sm" data-del>${icon('trash', 'sm')} Delete</button></div><button class="btn btn-sm btn-primary" data-edit>${icon('edit', 'sm')} Edit</button>`
  });
  kit.wire(m.dlg);
  const att = m.dlg.querySelector('[data-att]');
  const stopAtt = attachmentsBlock(att, id);
  m.done.then(stopAtt);
  m.dlg.querySelector('[data-edit]').onclick = () => { m.close(); (onEdit || ((x) => editEntry(e.kind, x)))(id); };
  m.dlg.querySelector('[data-del]').onclick = async () => { if (await confirmTrash(id, 'this item').catch((err) => { toastError(err); return false; })) m.close(); };
  vault.touchVault();
  return m;
}

export function expiryBadge(key) {
  const days = daysBetween(todayKey(), key);
  if (days < 0) return html`<span class="badge danger">${icon('alert', 'sm')} Expired ${fmtDate(key)}</span>`;
  if (days <= 90) return html`<span class="badge warning">${icon('clock', 'sm')} Expires in ${days} day${days === 1 ? '' : 's'}</span>`;
  return html`<span class="badge success">Valid until ${fmtDate(key)}</span>`;
}

// ---------- encrypted files ----------

const metaCache = new Map();
vault.onVaultChange(() => { if (!vault.isUnlocked()) metaCache.clear(); });

export async function vaultFileMeta(f) {
  const sig = f.id + ':' + (f.updatedAt || 0);
  if (metaCache.has(sig)) return metaCache.get(sig);
  let meta;
  try { meta = await vault.decryptFileMeta(f); } catch { meta = { name: 'Unreadable file', ext: 'bin', mime: 'application/octet-stream', kind: 'other', error: true }; }
  metaCache.set(sig, meta);
  return meta;
}

export function vaultFiles({ ownerEntry, deleted = false } = {}) {
  return store.all('files', { deleted }).filter((f) => f.vault && (ownerEntry === undefined || (f.ownerEntry || null) === ownerEntry));
}

/** Renders the encrypted files of one entry into el, with upload / open / delete. */
export function attachmentsBlock(el, entryId) {
  let alive = true;
  const draw = async () => {
    if (!alive) return;
    const list = sortBy(vaultFiles({ ownerEntry: entryId }), 'createdAt', -1);
    const metas = await Promise.all(list.map(vaultFileMeta));
    if (!alive) return;
    mount(el, html`${list.length ? html`<div class="list" style="border:1px solid var(--border);border-radius:12px">${list.map((f, i) => html`<div class="list-item">
        <span class="file-ico tone-violet">${icon('fileLock')}</span>
        <div class="main-text"><div class="title truncate">${metas[i].name}</div><div class="meta">${formatBytes(f.size)} · ${fmtDate(f.createdAt)}${f.status !== 'ready' ? ' · upload incomplete' : ''}</div></div>
        <button type="button" class="btn btn-xs" data-vf-open="${f.id}">${icon('eye', 'sm')} Open</button>
        <button type="button" class="icon-btn sm" data-vf-del="${f.id}" aria-label="Delete file">${icon('trash', 'sm')}</button></div>`)}</div>`
      : html`<p class="faint small">No files attached. Scans and photos you add here are encrypted before upload.</p>`}
      <label class="btn btn-sm mt-1">${icon('upload', 'sm')} Add encrypted file<input type="file" multiple accept="${files.ACCEPT}" hidden data-vf-up></label>`);
  };
  const onClick = async (e) => {
    const o = e.target.closest('[data-vf-open]');
    if (o) { e.preventDefault(); const v = await import('./viewer.js'); v.openViewer(o.dataset.vfOpen); return; }
    const d = e.target.closest('[data-vf-del]');
    if (d) {
      e.preventDefault();
      if (!(await confirmDialog({ title: 'Delete this file?', message: 'The encrypted file moves to the recycle bin.', confirmLabel: 'Move to bin', danger: true }))) return;
      try { await files.trashFile(d.dataset.vfDel); toast('Moved to the recycle bin.', 'success'); } catch (err) { toastError(err); }
    }
  };
  const onChange = async (e) => {
    if (!e.target.matches('[data-vf-up]')) return;
    const list = Array.from(e.target.files || []);
    e.target.value = '';
    if (!list.length) return;
    const { failed } = await files.enqueueUploads(list, { inVault: true, ownerEntry: entryId });
    if (failed.length) toast(failed.map((f) => f.error).join(' '), 'error', 8000);
  };
  el.addEventListener('click', onClick);
  el.addEventListener('change', onChange);
  const unsub = store.onChange(['files'], draw);
  draw().catch(toastError);
  return () => { alive = false; unsub(); el.removeEventListener('click', onClick); el.removeEventListener('change', onChange); };
}

// ---------- password health ----------

export function credentialHealth(list = vault.entries('credential')) {
  const usable = list.filter((e) => e.data);
  const counts = new Map();
  for (const e of usable) if (e.data.password) counts.set(e.data.password, (counts.get(e.data.password) || 0) + 1);
  const now = Date.now();
  const out = { total: usable.length, weak: [], reused: [], old: [], due: [] };
  for (const e of usable) {
    const pw = e.data.password || '';
    if (!pw) continue;
    if (strengthScore(pw) <= 1) out.weak.push(e);
    if (counts.get(pw) > 1) out.reused.push(e);
    const changed = e.data.passwordChangedAt || e.createdAt || now;
    if (now - changed > 365 * 86400000) out.old.push(e);
    if (e.data.rotateDays && now - changed > e.data.rotateDays * 86400000) out.due.push(e);
  }
  const issues = new Set([...out.weak, ...out.reused, ...out.old, ...out.due].map((e) => e.id)).size;
  out.score = out.total ? Math.round(((out.total - issues) / out.total) * 100) : 100;
  out.issues = issues;
  return out;
}

function strengthScore(pw) { return passwordStrength(pw).score; }

// ---------- alerts (run when the vault unlocks) ----------

/**
 * Expiry and password-change alerts. The dates live inside encrypted entries, so they can
 * only be checked while the vault is unlocked. Notification text is deliberately generic:
 * no titles, numbers or names from the vault are copied into the unencrypted notifications.
 */
export async function checkVaultAlerts() {
  if (!vault.isUnlocked()) return;
  const today = todayKey();
  for (const e of vault.entries('identity')) {
    const d = e.data || {};
    if (!d.expiryDate || !isKey(d.expiryDate) || !d.remindDays) continue;
    const days = daysBetween(today, d.expiryDate);
    if (days > d.remindDays) continue;
    await notify({
      key: `x_${e.id}_${d.expiryDate}`, type: 'expiry',
      title: days < 0 ? 'An identity document has expired' : 'An identity document expires soon',
      body: days < 0 ? `A document in your vault expired on ${fmtDate(d.expiryDate)}.` : `A document in your vault expires on ${fmtDate(d.expiryDate)} (in ${days} day${days === 1 ? '' : 's'}).`,
      link: `#/vault?tab=identity&open=${e.id}`
    }).catch(() => {});
  }
  const h = credentialHealth();
  for (const e of h.due) {
    await notify({
      key: `p_${e.id}_${e.data.passwordChangedAt || e.createdAt}`, type: 'password',
      title: 'A password is due for a change', body: 'One of your saved passwords has reached the change interval you set.',
      link: `#/passwords?open=${e.id}`
    }).catch(() => {});
  }
}

export function emptyVaultList({ icon: ic, title, text, action }) {
  return emptyState({ icon: ic, title, text, action });
}
