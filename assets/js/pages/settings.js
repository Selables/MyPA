// Settings: appearance and defaults, notifications per type, categories, data retention,
// account export (JSON + files ZIP) and account deletion.
import * as store from '../core/store.js';
import * as vault from '../core/crypto.js';
import * as files from '../core/files.js';
import * as engine from '../core/reminders.js';
import { auth, A, F, db } from '../core/firebase.js';
import { audit } from '../core/audit.js';
import { zip } from '../core/zip.js';
import * as install from '../core/install.js';
import { html, raw, mount, downloadBlob, formatBytes, safeFilename } from '../core/utils.js';
import { icon } from '../core/icons.js';
import { field, toast, toastError, setBusy, confirmDialog, formModal, openModal } from '../core/ui.js';
import { APP } from '../config.js';
import { DEFAULT_CATEGORIES, reminderOptions } from './common.js';
import { applyTheme } from '../app.js';
import { reauthenticate } from './auth.js';
import { vaultFileMeta } from './vault-common.js';

const TABS = [['general', 'General', 'settings'], ['notifications', 'Notifications', 'bell'], ['categories', 'Categories', 'tag'], ['data', 'Data & privacy', 'database'], ['account', 'Account', 'user']];
const MODULE_LABELS = { schedule: 'Schedule', activity: 'Activities', meeting: 'Meetings & engagements', memory: 'Memories', contact: 'Contact groups' };

export async function render(ctx) {
  const { root, params } = ctx;
  const ui = { tab: TABS.some((t) => t[0] === params.tab) ? params.tab : 'general' };

  mount(root, html`
    <div class="page-header"><div><h1>Settings</h1><div class="sub">Make MY P.A. work the way you do.</div></div></div>
    <div class="tabs" data-tabs>${TABS.map(([v, l, i]) => html`<button type="button" data-tab="${v}">${icon(i, 'sm')} ${l}</button>`)}</div>
    <div data-body style="max-width:860px"></div>`);
  root.querySelector('[data-tabs]').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tab]');
    if (!b) return;
    ui.tab = b.dataset.tab;
    ctx.setQuery({ tab: ui.tab });
    draw();
  });

  const prefs = () => ((store.profile() || {}).prefs) || {};

  function draw() {
    root.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('active', b.dataset.tab === ui.tab));
    const body = root.querySelector('[data-body]');
    ({ general, notifications, categories, data, account })[ui.tab](body);
  }

  function saveForm(form, toPrefs, msg = 'Settings saved.') {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = form.querySelector('[type=submit]');
      setBusy(btn, true);
      try {
        const patch = toPrefs(form);
        if (!patch) return;
        await store.savePrefs(patch);
        audit('settings.updated', 'settings');
        toast(msg, 'success');
      } catch (err) { toastError(err); } finally { setBusy(btn, false); }
    });
  }

  function general(body) {
    const p = prefs();
    mount(body, html`<form class="card pad form" data-form novalidate>
      <h3>${icon('sun')} Appearance</h3>
      ${field({ label: 'Theme', name: 'theme', type: 'select', value: p.theme || 'system', options: [{ value: 'system', label: 'Match my device' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }] })}
      <div class="divider"></div>
      <h3>${icon('alarm')} Defaults</h3>
      <div class="form-row">${field({ label: 'Default reminder for new schedule items', name: 'defaultReminderMinutes', type: 'select', value: String(p.defaultReminderMinutes ?? APP.defaults.defaultReminderMinutes), options: [{ value: '-1', label: 'No reminder' }, ...reminderOptions()] })}
        ${field({ label: 'Warn me before an activity deadline', name: 'activityLeadMinutes', type: 'select', value: String(p.activityLeadMinutes ?? APP.defaults.activityLeadMinutes), options: [{ value: '0', label: 'Only when overdue' }, { value: '60', label: '1 hour before' }, { value: '180', label: '3 hours before' }, { value: '1440', label: '1 day before' }, { value: '2880', label: '2 days before' }, { value: '10080', label: '1 week before' }] })}</div>
      <p class="faint small">Date and time formats and your time zone are in <a href="#/profile">Profile</a>. Choose dashboard panels from the <a href="#/dashboard">dashboard</a> (Customize). Locking options are in <a href="#/security">Security & Privacy</a>.</p>
      <div class="form-actions"><button class="btn btn-primary" type="submit">Save</button></div></form>
      <div class="card pad mt-3" data-install-card></div>`);
    const form = body.querySelector('[data-form]');
    form.theme.addEventListener('change', () => applyTheme(form.theme.value));
    drawInstallCard(body.querySelector('[data-install-card]'));
    saveForm(form, (f) => ({ theme: ['system', 'light', 'dark'].includes(f.theme.value) ? f.theme.value : 'system', defaultReminderMinutes: Number(f.defaultReminderMinutes.value), activityLeadMinutes: Number(f.activityLeadMinutes.value) }));
  }

  function notifications(body) {
    const n = prefs().notify || {};
    const perm = engine.browserPermission();
    mount(body, html`<form class="card pad form" data-form novalidate>
      <h3>${icon('bell')} What should notify you?</h3>
      <p class="muted small">In-app notifications appear in the bell and the Notifications page. Browser notifications pop up on this device while MY P.A. is open in a tab.</p>
      <div class="banner ${perm === 'granted' ? 'success' : 'warning'}">${icon(perm === 'granted' ? 'checkCircle' : 'info')}<div class="grow small">Browser notifications on this device: <b>${{ granted: 'allowed', denied: 'blocked in your browser settings', default: 'not yet allowed', unsupported: 'not supported by this browser' }[perm]}</b>.</div>${perm === 'default' ? html`<button type="button" class="btn btn-sm btn-primary" data-perm>Allow</button>` : ''}</div>
      <div class="table-wrap"><table class="table"><thead><tr><th>Type</th><th class="text-center">In-app</th><th class="text-center">Browser</th></tr></thead><tbody>
        ${Object.entries(engine.TYPES).map(([k, t]) => html`<tr><td><span class="row gap-sm">${icon(t.icon, 'sm')} ${t.label}</span></td>
          <td class="text-center"><input type="checkbox" name="in_${k}" ${n[k] && n[k].inApp === false ? '' : raw('checked')} aria-label="${t.label} in-app" style="width:17px;height:17px;accent-color:var(--primary)"></td>
          <td class="text-center"><input type="checkbox" name="br_${k}" ${n[k] && n[k].browser === false ? '' : raw('checked')} aria-label="${t.label} browser" style="width:17px;height:17px;accent-color:var(--primary)"></td></tr>`)}
      </tbody></table></div>
      <p class="faint xsmall">Email and SMS notifications are not available: they need a server-side service that this installation (free hosting plan) does not have. Reminders are checked while MY P.A. is open on any of your devices; anything missed while it was closed shows as "missed" next time you open it (up to 48 hours back).</p>
      <div class="form-actions"><button class="btn btn-primary" type="submit">Save</button></div></form>`);
    const pb = body.querySelector('[data-perm]');
    if (pb) pb.onclick = async () => { await engine.requestBrowserPermission(); draw(); };
    saveForm(body.querySelector('[data-form]'), (f) => {
      const notify = {};
      for (const k of Object.keys(engine.TYPES)) notify[k] = { inApp: f.elements['in_' + k].checked, browser: f.elements['br_' + k].checked };
      return { notify };
    });
  }

  function categories(body) {
    const cur = prefs().categories || {};
    mount(body, html`<form class="card pad form" data-form novalidate>
      <h3>${icon('tag')} Categories</h3>
      <p class="muted small">One category per line. Existing items keep their category even if you remove it here.</p>
      <div class="grid cols-2">${Object.keys(DEFAULT_CATEGORIES).map((k) => field({ label: MODULE_LABELS[k], name: 'cat_' + k, type: 'textarea', rows: 7, value: ((cur[k] && cur[k].length ? cur[k] : DEFAULT_CATEGORIES[k]) || []).join('\n') }))}</div>
      <div class="form-actions"><button type="button" class="btn" data-reset>Restore defaults</button><button class="btn btn-primary" type="submit">Save</button></div></form>`);
    body.querySelector('[data-reset]').onclick = async () => {
      if (!(await confirmDialog({ title: 'Restore default categories?', message: 'Your custom category lists are replaced with the defaults.', confirmLabel: 'Restore' }))) return;
      await store.savePrefs({ categories: {} });
      toast('Default categories restored.', 'success');
      draw();
    };
    saveForm(body.querySelector('[data-form]'), (f) => {
      const out = {};
      for (const k of Object.keys(DEFAULT_CATEGORIES)) {
        const list = [...new Set(f.elements['cat_' + k].value.split('\n').map((s) => s.trim().slice(0, 40)).filter(Boolean))].slice(0, 40);
        if (!list.length) { toast(`Keep at least one category for ${MODULE_LABELS[k]}.`, 'warning'); return null; }
        out[k] = list;
      }
      return { categories: out };
    }, 'Categories saved.');
  }

  function data(body) {
    const p = prefs();
    const br = files.storageBreakdown();
    mount(body, html`
      <form class="card pad form" data-form novalidate>
        <h3>${icon('trash')} Recycle bin</h3>
        ${field({ label: 'Permanently remove deleted items after', name: 'retentionDays', type: 'select', value: String(p.retentionDays ?? APP.defaults.retentionDays), options: [{ value: '7', label: '7 days' }, { value: '14', label: '14 days' }, { value: '30', label: '30 days' }, { value: '60', label: '60 days' }, { value: '90', label: '90 days' }, { value: '0', label: 'Never — I empty it myself' }] })}
        <div class="form-actions"><button class="btn btn-primary" type="submit">Save</button></div></form>
      <div class="card pad mt-3">
        <h3>${icon('download')} Export your data</h3>
        <p class="muted small mt-1">Download a copy of everything in your account. Exports are created in your browser; nothing is sent anywhere else.</p>
        <div class="row wrap gap-sm mt-2">
          <button class="btn" data-export-json>${icon('fileText', 'sm')} Records (JSON)</button>
          <button class="btn" data-export-files>${icon('archive', 'sm')} Files (ZIP, ${formatBytes(br.total - br.vault - br.trash)})</button>
        </div>
        <p class="faint xsmall mt-2">The JSON export contains schedules, activities, meetings, contacts, memories, reminders, notifications, folders and file details. Vault items are included <b>encrypted</b> unless your vault is unlocked and you choose to include them decrypted.</p>
      </div>
      <div class="card pad mt-3"><h3>${icon('shieldCheck')} Privacy</h3>
        <ul class="muted small" style="padding-left:18px;line-height:1.7;margin:8px 0 0">
          <li>Your records are visible only to your signed-in account; database rules reject every other account.</li>
          <li>No analytics, advertising or tracking scripts are loaded.</li>
          <li>Vault contents and secret files are encrypted on your device; the service cannot read them.</li>
          <li>Files have no public links; they are read through your signed-in session only.</li>
        </ul></div>`);
    saveForm(body.querySelector('[data-form]'), (f) => ({ retentionDays: Number(f.retentionDays.value) }));
    body.querySelector('[data-export-json]').onclick = (e) => exportJson(e.currentTarget).catch(toastError);
    body.querySelector('[data-export-files]').onclick = (e) => exportFiles(e.currentTarget).catch(toastError);
  }

  function account(body) {
    const user = auth.currentUser;
    mount(body, html`<div class="card pad">
        <h3>${icon('user')} Account</h3>
        <div class="kv mt-2"><div class="k">Email</div><div class="v">${user.email}</div><div class="k">Name</div><div class="v">${(store.profile() || {}).displayName || user.displayName || '—'}</div></div>
        <div class="row wrap gap-sm mt-2"><a class="btn btn-sm" href="#/profile">Edit profile</a><a class="btn btn-sm" href="#/security">Security & Privacy</a><button class="btn btn-sm" data-goto-data>Export my data</button></div>
      </div>
      <div class="card pad mt-3" style="border-color:color-mix(in srgb,var(--danger) 40%,var(--border))">
        <h3 class="danger-text">${icon('alert')} Delete account</h3>
        <p class="muted small mt-1">Permanently deletes your account and everything in it: schedules, activities, meetings, contacts, memories, reminders, notifications, files, your vault and your security log. <b>This cannot be undone.</b> Export your data first if you want to keep a copy.</p>
        <button class="btn btn-danger mt-2" data-delete>${icon('trash', 'sm')} Delete my account</button>
      </div>`);
    body.querySelector('[data-goto-data]').onclick = () => { ui.tab = 'data'; ctx.setQuery({ tab: 'data' }); draw(); };
    body.querySelector('[data-delete]').onclick = () => deleteAccount().catch(toastError);
  }

  draw();
}

// ---------- install as an app ----------

function drawInstallCard(el) {
  if (!el) return;
  const address = location.origin + location.pathname;
  const draw = () => {
    if (!el.isConnected) { unsub(); return; }
    const installed = install.isInstalled();
    mount(el, html`<h3>${icon('download')} Install MY P.A. as an app</h3>
      ${installed
        ? html`<div class="banner success mt-2">${icon('checkCircle')}<div class="grow small">You are using the installed app on this device.</div></div>`
        : html`<p class="muted small mt-1">Install MY P.A. on this computer or phone. It opens in its own window from the desktop, Start menu, taskbar, dock or home screen, like any other app. It is the same private site, so it updates itself and needs no separate download.</p>
          <div class="row wrap gap-sm mt-2"><button type="button" class="btn btn-primary" data-install-now>${icon('download', 'sm')} Install on this device</button><button type="button" class="btn" data-install-help>How to install</button></div>`}
      <div class="divider"></div>
      <div class="kv small">
        <div class="k">${icon('monitor', 'sm')} Windows, Mac, Linux</div><div class="v">Chrome or Microsoft Edge: the install icon in the address bar, or the Install button above. Safari on Mac: File → Add to Dock.</div>
        <div class="k">${icon('smartphone', 'sm')} Android</div><div class="v">Chrome: ⋮ menu → Install app.</div>
        <div class="k">${icon('smartphone', 'sm')} iPhone, iPad</div><div class="v">Safari: Share → Add to Home Screen.</div>
        <div class="k">Address</div><div class="v"><span class="mono">${address}</span> <button type="button" class="btn btn-xs" data-copy-address>${icon('copy', 'sm')} Copy</button></div>
      </div>`);
    const now = el.querySelector('[data-install-now]');
    if (now) now.onclick = () => install.promptInstall();
    const help = el.querySelector('[data-install-help]');
    if (help) help.onclick = () => install.showInstallHelp();
    el.querySelector('[data-copy-address]').onclick = async () => {
      try { await navigator.clipboard.writeText(address); toast('Address copied. Open it on your phone to install there.', 'success'); } catch { toast(address, 'info', 10000); }
    };
  };
  const unsub = install.onInstallChange(draw);
  draw();
}

// ---------- export ----------

function plain(v) {
  if (v === null || v === undefined) return v;
  if (typeof v === 'object' && typeof v.toBase64 === 'function') return { $bytes: v.toBase64() };
  if (Array.isArray(v)) return v.map(plain);
  if (typeof v === 'object') { const o = {}; for (const [k, x] of Object.entries(v)) o[k] = plain(x); return o; }
  return v;
}

async function exportJson(btn) {
  let includeVault = 'encrypted';
  if (vault.isUnlocked() && vault.entries().length) {
    const choice = await new Promise((resolve) => {
      const m = openModal({
        title: 'Include your vault?', icon: 'shield', size: 'sm',
        body: html`<p class="muted">Your vault is unlocked. You can include vault items <b>decrypted</b> (readable by anyone who opens the file) or keep them <b>encrypted</b> (useless without your vault key).</p>`,
        footer: html`<button class="btn" data-v="encrypted">Keep encrypted</button><button class="btn btn-danger" data-v="decrypted">Include decrypted</button>`,
        onMount: (api) => api.dlg.querySelectorAll('[data-v]').forEach((b) => { b.onclick = () => api.close(b.dataset.v); })
      });
      m.done.then(resolve);
    });
    if (!choice) return;
    includeVault = choice;
  }
  setBusy(btn, true);
  try {
    const user = auth.currentUser;
    const p = store.profile() || {};
    const out = {
      format: 'mypa-export', version: 1, exportedAt: new Date().toISOString(), app: APP.name,
      account: { uid: user.uid, email: user.email, displayName: p.displayName || '', prefs: p.prefs || {} },
      usage: store.usage()
    };
    for (const c of ['schedules', 'activities', 'meetings', 'contacts', 'memories', 'reminders', 'notifications', 'folders', 'birthdays']) out[c] = plain(store.all(c, { deleted: true }));
    out.files = store.all('files', { deleted: true }).map((f) => plain({ ...f, thumb: undefined }));
    if (includeVault === 'decrypted') out.vault = { mode: 'decrypted', items: vault.entries(null, { deleted: true }) };
    else out.vault = { mode: 'encrypted', note: 'AES-256-GCM ciphertext; decrypt with your vault key in MY P.A.', meta: plain(store.vaultMeta()), items: plain(store.all('vault', { deleted: true })) };
    downloadBlob(new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' }), `mypa-export-${new Date().toISOString().slice(0, 10)}.json`);
    audit('account.exported', 'account', '', { kind: 'json', method: includeVault });
  } finally { setBusy(btn, false); }
}

async function exportFiles(btn) {
  const list = store.all('files').filter((f) => f.status === 'ready' && (!f.vault || vault.isUnlocked()));
  if (!list.length) { toast('There are no files to export.', 'info'); return; }
  const skippedVault = store.all('files').filter((f) => f.vault && !vault.isUnlocked()).length;
  setBusy(btn, true);
  try {
    const entries = [];
    let done = 0;
    for (const f of list) {
      try {
        const res = await files.getFile(f.id);
        const folder = f.vault ? ['Vault'] : files.folderPath(f.folderId).map((x) => safeFilename(x.name));
        entries.push({ name: [...folder, safeFilename(f.vault ? (await vaultFileMeta(f)).name : f.name)].join('/'), data: new Uint8Array(await res.blob.arrayBuffer()), date: new Date(f.createdAt || Date.now()) });
      } catch (e) { console.warn('export skipped', f.id, e.code || e.message); }
      done++;
      btn.title = `${done}/${list.length}`;
    }
    downloadBlob(zip(entries), `mypa-files-${new Date().toISOString().slice(0, 10)}.zip`);
    audit('account.exported', 'account', '', { kind: 'files', count: entries.length });
    toast(`${entries.length} file${entries.length === 1 ? '' : 's'} exported.${skippedVault ? ` ${skippedVault} secret file(s) skipped because the vault is locked.` : ''}`, 'success', 7000);
  } finally { setBusy(btn, false); }
}

// ---------- account deletion ----------

async function deleteAccount() {
  if (!(await confirmDialog({ title: 'Delete your account permanently?', message: 'Everything in your account is deleted and cannot be recovered.', confirmLabel: 'Continue', danger: true, requireText: 'DELETE' }))) return;
  const pw = await formModal({
    title: 'Confirm with your password', icon: 'lock', size: 'sm', submitLabel: 'Delete everything', danger: true,
    body: field({ label: 'Account password', name: 'password', type: 'password', required: true, autocomplete: 'current-password', attrs: 'autofocus' }),
    onSubmit: async (d) => { await reauthenticate(d.password); return true; }
  }).done;
  if (pw !== true) return;
  const progress = openModal({ title: 'Deleting your account…', icon: 'trash', dismissible: false, size: 'sm', body: html`<p class="muted" data-step>Starting…</p><div class="row mt-2" style="justify-content:center"><div class="spinner"></div></div>` });
  const step = (t) => { const el = progress.dlg.querySelector('[data-step]'); if (el) el.textContent = t; };
  const user = auth.currentUser;
  const uid = user.uid;
  try {
    engine.stopEngine();
    vault.lock('signout');
    await store.saveProfile({ status: 'deleting' });
    audit('account.deletion_started', 'account');
    const ops = [];
    const allFiles = store.all('files', { deleted: true });
    step(`Deleting ${allFiles.length} file(s)…`);
    for (const f of allFiles) {
      for (let i = 0; i < (f.chunkCount || 0); i++) ops.push(F.doc(db, 'users', uid, 'files', f.id, 'chunks', String(i)));
      ops.push(F.doc(db, 'users', uid, 'files', f.id));
    }
    for (const c of ['schedules', 'activities', 'meetings', 'contacts', 'memories', 'reminders', 'notifications', 'folders', 'vault', 'birthdays']) {
      const snap = await F.getDocs(F.collection(db, 'users', uid, c));
      snap.docs.forEach((d) => ops.push(d.ref));
    }
    store.stop();
    await commitDeletes(ops, step, 'Deleting records');
    step('Deleting the security log…');
    for (;;) {
      const snap = await F.getDocs(F.query(F.collection(db, 'users', uid, 'audit'), F.limit(400)));
      if (snap.empty) break;
      await commitDeletes(snap.docs.map((d) => d.ref));
    }
    await commitDeletes([F.doc(db, 'users', uid, 'meta', 'vault'), F.doc(db, 'users', uid, 'meta', 'usage')]);
    step('Deleting your sign-in account…');
    await F.deleteDoc(F.doc(db, 'users', uid));
    await A.deleteUser(user);
    progress.close();
    try { Object.keys(localStorage).filter((k) => k.startsWith('mypa.') && k.includes(uid)).forEach((k) => localStorage.removeItem(k)); } catch { /* ignore */ }
    toast('Your account and all of its data have been deleted.', 'success', 8000);
  } catch (e) {
    progress.close();
    toastError(e);
    toast('Deletion did not finish. Sign in again and repeat "Delete my account" to complete it.', 'error', 10000);
  }
}

async function commitDeletes(refs, step = null, label = '') {
  for (let i = 0; i < refs.length; i += 450) {
    const b = F.writeBatch(db);
    refs.slice(i, i + 450).forEach((r) => b.delete(r));
    await b.commit();
    if (step && label) step(`${label}… ${Math.min(refs.length, i + 450)} of ${refs.length}`);
  }
}
