// Security & Privacy: login password, email verification, two-factor authentication (TOTP),
// sessions, automatic locking, vault key management and the security activity log.
import * as store from '../core/store.js';
import * as vault from '../core/crypto.js';
import { auth, A } from '../core/firebase.js';
import { audit, loadAudit, AUDIT_LABELS, deviceLabel } from '../core/audit.js';
import { html, mount, toCSV, downloadBlob, matches } from '../core/utils.js';
import { icon } from '../core/icons.js';
import { field, formModal, toast, toastError, setBusy, confirmDialog, strengthMeter, emptyState, openModal, dialogOpen, passwordInput } from '../core/ui.js';
import { fmtDateTime, fmtRelative } from '../core/time.js';
import { APP } from '../config.js';
import { reauthenticate, passwordOk, passwordRules } from './auth.js';
import { showRecoveryKey, recoverFlow } from './vault-common.js';
import { signOut } from '../app.js';

export async function render(ctx) {
  const { root } = ctx;
  const ui = { auditQ: '' };
  let auditRows = null;

  function draw() {
    const user = auth.currentUser;
    const prefs = (store.profile() && store.profile().prefs) || {};
    const factors = A.multiFactor(user).enrolledFactors || [];
    const meta = store.vaultMeta();
    mount(root, html`
      <div class="page-header"><div><h1>Security & Privacy</h1><div class="sub">Protect your account, your vault and your data.</div></div></div>
      <div class="grid cols-2" style="align-items:start">
        <div class="card"><div class="card-header"><h3>${icon('key')} Sign-in password</h3></div><div class="card-body">
          <p class="muted small">Your sign-in password is never stored by MY P.A.: Firebase Authentication keeps only a salted, memory-hard hash (scrypt). Changing it signs out your other devices.</p>
          <button class="btn mt-1" data-action="change-password">${icon('edit', 'sm')} Change password</button>
          <div class="divider"></div>
          <div class="row between"><div><div class="strong">Email verification</div><div class="faint small">${user.email}</div></div>
            ${user.emailVerified ? html`<span class="badge success">${icon('checkCircle', 'sm')} Verified</span>` : html`<button class="btn btn-sm" data-action="verify">Send verification link</button>`}</div>
        </div></div>

        <div class="card"><div class="card-header"><h3>${icon('smartphone')} Two-factor authentication</h3>${factors.length ? html`<span class="badge success">On</span>` : html`<span class="badge">Off</span>`}</div><div class="card-body">
          <p class="muted small">Ask for a 6-digit code from an authenticator app (Google Authenticator, Microsoft Authenticator, Authy, 1Password…) whenever you sign in on a new device.</p>
          ${factors.length ? html`<div class="list mt-1">${factors.map((f) => html`<div class="list-item" style="padding:8px 0"><span class="file-ico tone-success">${icon('smartphone')}</span><div class="main-text"><div class="title">${f.displayName || 'Authenticator app'}</div><div class="meta">Added ${f.enrollmentTime ? fmtDateTime(Date.parse(f.enrollmentTime)) : ''}</div></div><button class="btn btn-sm" data-action="mfa-remove" data-id="${f.uid}">Remove</button></div>`)}</div>`
            : html`${user.emailVerified ? '' : html`<div class="banner warning mt-1">${icon('mail')}<div class="grow small">Verify your email address before turning on two-factor authentication.</div></div>`}
              <button class="btn btn-primary mt-1" data-action="mfa-enroll" ${user.emailVerified ? '' : 'disabled'}>${icon('shieldCheck', 'sm')} Set up authenticator app</button>`}
        </div></div>

        <div class="card"><div class="card-header"><h3>${icon('lock')} Automatic locking</h3></div><div class="card-body">
          <form class="form" data-locks novalidate>
            ${field({ label: 'Lock MY P.A. after inactivity', name: 'appLockMinutes', type: 'select', value: String(prefs.appLockMinutes ?? APP.defaults.appLockMinutes), options: [{ value: '0', label: 'Never' }, { value: '5', label: '5 minutes' }, { value: '15', label: '15 minutes' }, { value: '30', label: '30 minutes' }, { value: '60', label: '1 hour' }, { value: '240', label: '4 hours' }], hint: 'Your sign-in password is needed to continue.' })}
            ${field({ label: 'Lock the vault after inactivity', name: 'vaultLockMinutes', type: 'select', value: String(prefs.vaultLockMinutes ?? APP.defaults.vaultLockMinutes), options: [{ value: '1', label: '1 minute' }, { value: '5', label: '5 minutes' }, { value: '10', label: '10 minutes' }, { value: '15', label: '15 minutes' }, { value: '30', label: '30 minutes' }, { value: '60', label: '1 hour' }], hint: 'The vault always locks when you sign out, reload or close the tab.' })}
            <div class="form-actions"><button class="btn btn-primary" type="submit">Save</button></div>
          </form></div></div>

        <div class="card"><div class="card-header"><h3>${icon('monitor')} This session</h3></div><div class="card-body">
          <div class="kv"><div class="k">Device</div><div class="v">${deviceLabel}</div>
            <div class="k">Signed in</div><div class="v">${user.metadata && user.metadata.lastSignInTime ? fmtDateTime(Date.parse(user.metadata.lastSignInTime)) : '—'}</div></div>
          <p class="faint small mt-2">To sign out every other device, change your sign-in password: Firebase then revokes all other sessions.</p>
          <button class="btn mt-1" data-action="signout">${icon('logout', 'sm')} Sign out of this device</button>
        </div></div>
      </div>

      <div class="section-title"><h2>${icon('shield')} Personal Vault keys</h2></div>
      ${meta ? html`<div class="card"><div class="card-body">
          <div class="grid cols-2">
            <div class="kv">
              <div class="k">Status</div><div class="v"><span class="vault-status ${vault.isUnlocked() ? 'unlocked' : 'locked'}">${icon(vault.isUnlocked() ? 'unlock' : 'lock', 'sm')} ${vault.isUnlocked() ? 'Unlocked' : 'Locked'}</span></div>
              <div class="k">Encryption</div><div class="v">${meta.cipher}, key version ${meta.keyVersion}</div>
              <div class="k">Key derivation</div><div class="v">${meta.kdf}, ${(meta.iter || 0).toLocaleString()} iterations</div>
            </div>
            <div class="kv">
              <div class="k">Master password</div><div class="v">changed ${fmtRelative(meta.passwordChangedAt)}</div>
              <div class="k">Recovery key</div><div class="v">created ${fmtRelative(meta.recoveryCreatedAt)}</div>
              <div class="k">Last rotation</div><div class="v">${meta.rotatedAt ? fmtDateTime(meta.rotatedAt) : 'Never'}</div>
            </div>
          </div>
          <div class="row wrap gap-sm mt-3">
            <button class="btn" data-action="master">${icon('key', 'sm')} Change master password</button>
            <button class="btn" data-action="recovery">${icon('refresh', 'sm')} New recovery key</button>
            <button class="btn" data-action="rotate">${icon('repeat', 'sm')} Rotate encryption key</button>
            <button class="btn btn-ghost" data-action="recover">${icon('unlock', 'sm')} Forgot master password</button>
            ${vault.isUnlocked() ? html`<button class="btn btn-ghost" data-action="lock">${icon('lock', 'sm')} Lock now</button>` : ''}
          </div>
          <p class="faint small mt-2">Rotation creates a new data key, re-encrypts every vault item and secret-file key with it in one atomic step, and issues a new recovery key. Do it if you think your master password or recovery key may have been seen by someone else.</p>
        </div></div>`
        : html`<div class="card pad">${emptyState({ icon: 'shield', title: 'No vault yet', text: 'Create your Personal Vault to store passwords and private records with zero-knowledge encryption.', small: true, action: html`<a class="btn btn-primary" href="#/vault">Set up vault</a>` })}</div>`}

      <div class="section-title"><h2>${icon('history')} Security activity</h2>
        <div class="row gap-sm"><div class="input-icon">${icon('search')}<input class="input" placeholder="Filter…" data-audit-q value="${ui.auditQ}" aria-label="Filter activity"></div><button class="btn btn-sm" data-action="audit-csv">${icon('download', 'sm')} Export</button></div></div>
      <div data-audit><div class="row" style="padding:30px;justify-content:center"><div class="spinner"></div></div></div>
      <p class="faint xsmall mt-1">The activity log is append-only and records what happened, never the content: no passwords, secrets, file names or record text are written to it.</p>`);

    const lf = root.querySelector('[data-locks]');
    lf.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = lf.querySelector('[type=submit]');
      setBusy(btn, true);
      try {
        await store.savePrefs({ appLockMinutes: Number(lf.appLockMinutes.value), vaultLockMinutes: Number(lf.vaultLockMinutes.value) });
        audit('settings.updated', 'security');
        toast('Locking settings saved.', 'success');
      } catch (err) { toastError(err); } finally { setBusy(btn, false); }
    });
    const aq = root.querySelector('[data-audit-q]');
    aq.addEventListener('input', () => { ui.auditQ = aq.value; drawAudit(); });
    drawAudit();
  }

  async function drawAudit() {
    const el = root.querySelector('[data-audit]');
    if (!el) return;
    try {
      if (!auditRows) auditRows = await loadAudit(300);
    } catch (e) {
      mount(el, html`<div class="banner danger">${icon('alert')}<div class="grow small">The activity log could not be loaded.</div></div>`);
      console.warn(e);
      return;
    }
    const rows = auditRows.filter((r) => matches(ui.auditQ, AUDIT_LABELS[r.action] || r.action, r.target, r.device));
    mount(el, rows.length ? html`<div class="table-wrap"><table class="table"><thead><tr><th>When</th><th>Event</th><th class="hide-sm">Item</th><th class="hide-sm">Device</th></tr></thead><tbody>
      ${rows.slice(0, 200).map((r) => html`<tr><td class="small" title="${fmtDateTime(r.at)}">${fmtRelative(r.at)}</td><td><span class="${/failed|deleted|purged|deletion/.test(r.action) ? 'danger-text' : ''}">${AUDIT_LABELS[r.action] || r.action}</span>${r.meta && r.meta.method ? html` <span class="faint small">(${r.meta.method})</span>` : ''}${r.meta && r.meta.count ? html` <span class="faint small">(${r.meta.count})</span>` : ''}</td><td class="hide-sm small faint">${r.target || ''}</td><td class="hide-sm small faint">${r.device || ''}</td></tr>`)}
    </tbody></table></div>` : emptyState({ icon: 'history', title: 'No activity recorded', small: true }));
  }

  ctx.actions({
    'change-password': () => changePassword(),
    verify: async () => { await A.sendEmailVerification(auth.currentUser); audit('auth.verification_sent', 'account'); toast('Verification email sent.', 'success'); },
    'mfa-enroll': () => enrollTotp().then(() => draw()),
    'mfa-remove': async (el) => {
      if (!(await confirmDialog({ title: 'Turn off two-factor authentication?', message: 'You will only need your password to sign in.', confirmLabel: 'Turn off', danger: true }))) return;
      const pw = await askPassword();
      if (!pw) return;
      await reauthenticate(pw);
      const f = (A.multiFactor(auth.currentUser).enrolledFactors || []).find((x) => x.uid === el.dataset.id);
      await A.multiFactor(auth.currentUser).unenroll(f);
      audit('auth.mfa_removed', 'account');
      toast('Two-factor authentication turned off.', 'success');
      draw();
    },
    signout: () => signOut(),
    lock: () => { vault.lock('manual'); toast('Vault locked.', 'success'); draw(); },
    master: () => formModal({
      title: 'Change master password', icon: 'key', submitLabel: 'Change master password',
      body: html`<p class="muted small">Your data key does not change; it is re-wrapped under the new master password. Your recovery key keeps working.</p>
        ${field({ label: 'Current master password', name: 'current', type: 'password', required: true, autocomplete: 'off', attrs: 'autofocus' })}
        <div class="field"><label>New master password <span class="req">*</span></label>${passwordInput({ name: 'next', autocomplete: 'new-password', attrs: 'required' })}<div data-meter>${strengthMeter('')}</div></div>
        ${field({ label: 'Confirm new master password', name: 'confirm', type: 'password', required: true, autocomplete: 'new-password' })}`,
      onMount: (api) => api.form.next.addEventListener('input', () => mount(api.dlg.querySelector('[data-meter]'), strengthMeter(api.form.next.value))),
      onSubmit: async (d) => {
        if (d.next.length < 10) { toast('Use at least 10 characters.', 'warning'); return false; }
        if (d.next !== d.confirm) { toast('The new master passwords do not match.', 'warning'); return false; }
        await vault.changeMasterPassword(d.current, d.next);
        toast('Master password changed.', 'success');
      }
    }).done.then(() => draw()),
    recovery: async () => {
      const pw = await askMaster('Generate a new recovery key', 'The old recovery key stops working immediately.');
      if (!pw) return;
      const key = await vault.regenerateRecoveryKey(pw);
      await showRecoveryKey(key);
      draw();
    },
    rotate: async () => {
      const pw = await askMaster('Rotate the vault encryption key', 'Every vault item is re-encrypted with a new key in one step. You will receive a new recovery key; the old one stops working.');
      if (!pw) return;
      toast('Re-encrypting your vault…', 'info');
      const key = await vault.rotateKey(pw);
      await showRecoveryKey(key, 'Key rotated — your new recovery key');
      draw();
    },
    recover: () => recoverFlow().then(() => draw()),
    'audit-csv': async () => {
      const rows = auditRows || await loadAudit(300);
      const csv = toCSV(rows, [{ label: 'Time (UTC)', value: (r) => (r.at ? new Date(r.at).toISOString() : '') }, { label: 'Event', value: (r) => AUDIT_LABELS[r.action] || r.action }, { label: 'Code', value: 'action' }, { label: 'Item type', value: 'target' }, { label: 'Item id', value: 'targetId' }, { label: 'Device', value: 'device' }]);
      downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), 'mypa-security-activity.csv');
    }
  });

  draw();
  ctx.watch(['vaultMeta', 'profile'], () => { if (!dialogOpen()) draw(); });
  ctx.onCleanup(vault.onVaultChange(() => draw()));
}

function askPassword() {
  return formModal({
    title: 'Confirm your password', size: 'sm', icon: 'lock', submitLabel: 'Continue',
    body: field({ label: 'Account password', name: 'password', type: 'password', required: true, autocomplete: 'current-password', attrs: 'autofocus' }),
    onSubmit: (d) => d.password
  }).done;
}

function askMaster(title, message) {
  return formModal({
    title, size: 'sm', icon: 'key', submitLabel: 'Continue',
    body: html`<p class="muted small">${message}</p>${field({ label: 'Master password', name: 'master', type: 'password', required: true, autocomplete: 'off', attrs: 'autofocus' })}`,
    onSubmit: (d) => d.master
  }).done;
}

function changePassword() {
  return formModal({
    title: 'Change sign-in password', icon: 'key', submitLabel: 'Change password',
    body: html`${field({ label: 'Current password', name: 'current', type: 'password', required: true, autocomplete: 'current-password', attrs: 'autofocus' })}
      <div class="field"><label>New password <span class="req">*</span></label>${passwordInput({ name: 'next', autocomplete: 'new-password', attrs: 'required' })}<div data-meter>${strengthMeter('')}</div><div data-rules>${passwordRules('')}</div></div>
      ${field({ label: 'Confirm new password', name: 'confirm', type: 'password', required: true, autocomplete: 'new-password' })}`,
    onMount: (api) => api.form.next.addEventListener('input', () => {
      mount(api.dlg.querySelector('[data-meter]'), strengthMeter(api.form.next.value));
      mount(api.dlg.querySelector('[data-rules]'), passwordRules(api.form.next.value));
    }),
    onSubmit: async (d) => {
      if (!passwordOk(d.next)) { toast('Choose a password that meets every requirement.', 'warning'); return false; }
      if (d.next !== d.confirm) { toast('The new passwords do not match.', 'warning'); return false; }
      if (d.next === d.current) { toast('Choose a password different from your current one.', 'warning'); return false; }
      await reauthenticate(d.current);
      await A.updatePassword(auth.currentUser, d.next);
      audit('auth.password_changed', 'account');
      toast('Password changed. Your other devices have been signed out.', 'success');
    }
  }).done;
}

async function enrollTotp() {
  const pw = await askPassword();
  if (!pw) return;
  await reauthenticate(pw);
  let secret;
  try {
    const session = await A.multiFactor(auth.currentUser).getSession();
    secret = await A.TotpMultiFactorGenerator.generateSecret(session);
  } catch (e) {
    if (e.code === 'auth/operation-not-allowed' || e.code === 'auth/admin-restricted-operation') {
      openModal({ title: 'Two-factor authentication is not available yet', icon: 'info', size: 'sm', body: html`<p class="muted">Authenticator-app sign-in has not been switched on for this MY P.A. installation. The administrator needs to enable TOTP multi-factor authentication for the Firebase project (Identity Platform). Nothing was changed on your account.</p>` });
      return;
    }
    throw e;
  }
  const issuer = 'MY P.A.';
  const url = secret.generateQrCodeUrl(auth.currentUser.email, issuer);
  const key = secret.secretKey.match(/.{1,4}/g).join(' ');
  await formModal({
    title: 'Set up your authenticator app', icon: 'smartphone', submitLabel: 'Verify and turn on',
    body: html`<ol class="muted small" style="padding-left:18px;margin:0 0 8px">
        <li>Open your authenticator app and choose <b>Add account → Enter a setup key</b>.</li>
        <li>Account: <b>${auth.currentUser.email}</b> · Key type: <b>time-based</b>.</li>
        <li>Enter this setup key:</li></ol>
      <div class="recovery-key">${key}</div>
      <p class="faint xsmall mt-1">On a phone you can also <a href="${url}">open the setup link</a> directly in your authenticator app.</p>
      ${field({ label: 'Then enter the 6-digit code it shows', name: 'code', required: true, attrs: 'inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="one-time-code"' })}
      ${field({ label: 'Name for this authenticator', name: 'name', value: 'Authenticator app', attrs: 'maxlength="40"' })}`,
    onSubmit: async (d) => {
      const assertion = A.TotpMultiFactorGenerator.assertionForEnrollment(secret, d.code);
      await A.multiFactor(auth.currentUser).enroll(assertion, d.name || 'Authenticator app');
      audit('auth.mfa_enrolled', 'account');
      toast('Two-factor authentication is on. You will need a code from your app when you sign in.', 'success', 7000);
    }
  }).done;
}
