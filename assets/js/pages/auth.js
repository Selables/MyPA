// Sign in, registration, password reset, MFA challenge and re-authentication.
import { APP } from '../config.js';
import { auth, A } from '../core/firebase.js';
import * as store from '../core/store.js';
import { audit } from '../core/audit.js';
import { html, mount } from '../core/utils.js';
import { icon } from '../core/icons.js';
import { toast, toastError, formModal, field, setBusy, strengthMeter, passwordInput } from '../core/ui.js';
import { clearRememberedLock } from '../core/session.js';
import { deviceTz } from '../core/time.js';
import { mountInstallButton } from '../core/install.js';

export const PASSWORD_RULES = [
  { test: (p) => p.length >= 10, label: 'At least 10 characters' },
  { test: (p) => /[a-z]/.test(p), label: 'A lowercase letter' },
  { test: (p) => /[A-Z]/.test(p), label: 'An uppercase letter' },
  { test: (p) => /\d/.test(p), label: 'A number' },
  { test: (p) => /[^A-Za-z0-9]/.test(p), label: 'A symbol' }
];
export const passwordOk = (p) => PASSWORD_RULES.every((r) => r.test(p));

export function passwordRules(p) {
  return html`<div class="pw-rules">${PASSWORD_RULES.map((r) => html`<span class="${r.test(p) ? 'ok' : ''}">${icon(r.test(p) ? 'checkCircle' : 'info', 'sm')} ${r.label}</span>`)}</div>`;
}

function shell(inner) {
  return html`<div class="auth">
    <section class="auth-hero">
      <a class="brand" href="#/login"><img src="assets/img/logo.svg" alt=""><div><div class="brand-name">MY P.A.</div><div class="brand-sub" style="color:rgba(255,255,255,.6)">Personal Assistant</div></div></a>
      <div>
        <h1>Your personal life, records and digital space — in one private place.</h1>
        <p class="mt-2">Plan your days, track what matters, keep secrets truly secret and preserve the moments worth remembering.</p>
        <div class="auth-features">
          <div class="auth-feature"><div class="fi">${icon('shieldCheck')}</div><div><b>Zero-knowledge vault</b><span>Passwords and private records are encrypted in your browser with AES-256-GCM before they are stored.</span></div></div>
          <div class="auth-feature"><div class="fi">${icon('calendarClock')}</div><div><b>Schedules, activities & meetings</b><span>Calendars, deadlines, reminders and engagement history that work together.</span></div></div>
          <div class="auth-feature"><div class="fi">${icon('layers')}</div><div><b>Files, media & memories</b><span>Documents, photos, videos and audio in private storage, with a personal timeline.</span></div></div>
        </div>
      </div>
      <div class="small" style="color:rgba(255,255,255,.55)">${APP.tagline}</div>
    </section>
    <section class="auth-panel"><div class="auth-card">
      <div class="auth-mobile-brand"><a class="brand" href="#/login"><img src="assets/img/logo.svg" alt=""><div><div class="brand-name">MY P.A.</div><div class="brand-sub">Personal Assistant</div></div></a></div>
      ${inner}
      <div class="auth-install" data-install-slot></div>
    </div></section>
  </div>`;
}

let unsubInstall = null;
export function render(el, mode, params = {}) {
  const r = mode === 'register' ? renderRegister(el) : mode === 'forgot' ? renderForgot(el, params) : renderLogin(el, params);
  if (unsubInstall) unsubInstall();
  unsubInstall = mountInstallButton(el.querySelector('[data-install-slot]'), { label: 'Install MY P.A. as an app', cls: 'btn btn-ghost btn-sm btn-block' });
  return r;
}

function renderLogin(el, params) {
  mount(el, shell(html`
    <h2>Welcome back</h2>
    <p class="sub">Sign in to your private workspace.</p>
    <form class="form" data-form novalidate>
      ${field({ label: 'Email address', name: 'email', type: 'email', required: true, autocomplete: 'username', value: params.email || '', attrs: 'autofocus' })}
      <div class="field"><div class="row between"><label for="login-pw">Password</label><a href="#/forgot" class="small">Forgot password?</a></div>
        ${passwordInput({ id: 'login-pw', name: 'password', autocomplete: 'current-password', attrs: 'required' })}</div>
      ${field({ label: 'Keep me signed in on this device', name: 'remember', type: 'checkbox', value: true })}
      <button class="btn btn-primary btn-lg btn-block" type="submit">Sign in</button>
    </form>
    <div class="auth-switch">New to MY P.A.? <a href="#/register">Create an account</a></div>`));
  el.querySelector('[data-form]').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    if (!f.checkValidity()) { f.reportValidity(); return; }
    const btn = f.querySelector('[type=submit]');
    setBusy(btn, true);
    try {
      // A fresh sign-in replaces any inactivity lock left over from an earlier visit.
      clearRememberedLock();
      await A.setPersistence(auth, f.remember.checked ? A.indexedDBLocalPersistence : A.browserSessionPersistence);
      try {
        await A.signInWithEmailAndPassword(auth, f.email.value.trim(), f.password.value);
      } catch (err) {
        if (err.code !== 'auth/multi-factor-auth-required') throw err;
        await mfaChallenge(A.getMultiFactorResolver(auth, err));
      }
      audit('auth.login', 'session', '', { method: 'password' });
    } catch (err) {
      toastError(err);
      setBusy(btn, false);
    }
  });
}

function renderRegister(el) {
  mount(el, shell(html`
    <h2>Create your account</h2>
    <p class="sub">Your workspace is private: only you can see what you store in it.</p>
    <form class="form" data-form novalidate>
      ${field({ label: 'Full name', name: 'name', required: true, autocomplete: 'name', attrs: 'maxlength="80" autofocus' })}
      ${field({ label: 'Email address', name: 'email', type: 'email', required: true, autocomplete: 'email' })}
      <div class="field"><label for="reg-pw">Password <span class="req">*</span></label>
        ${passwordInput({ id: 'reg-pw', name: 'password', autocomplete: 'new-password', attrs: 'required' })}
        <div data-meter>${strengthMeter('')}</div><div data-rules>${passwordRules('')}</div></div>
      ${field({ label: 'Confirm password', name: 'confirm', type: 'password', required: true, autocomplete: 'new-password' })}
      ${field({ label: 'I understand that my data is private to my account and that I am responsible for keeping my password safe.', name: 'agree', type: 'checkbox' })}
      <button class="btn btn-primary btn-lg btn-block" type="submit">Create account</button>
    </form>
    <div class="auth-switch">Already have an account? <a href="#/login">Sign in</a></div>`));
  const f = el.querySelector('[data-form]');
  f.password.addEventListener('input', () => {
    mount(el.querySelector('[data-meter]'), strengthMeter(f.password.value));
    mount(el.querySelector('[data-rules]'), passwordRules(f.password.value));
  });
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!f.checkValidity()) { f.reportValidity(); return; }
    const name = f.elements.namedItem('name').value.trim(), email = f.email.value.trim(), pw = f.password.value;
    if (!passwordOk(pw)) { toast('Choose a password that meets every requirement.', 'warning'); return; }
    if (pw !== f.confirm.value) { toast('The passwords do not match.', 'warning'); return; }
    if (!f.agree.checked) { toast('Please confirm that you understand how your account works.', 'warning'); return; }
    const btn = f.querySelector('[type=submit]');
    setBusy(btn, true);
    try {
      await A.setPersistence(auth, A.indexedDBLocalPersistence);
      const cred = await A.createUserWithEmailAndPassword(auth, email, pw);
      await A.updateProfile(cred.user, { displayName: name });
      await store.ensureAccountDocs(cred.user, { displayName: name });
      await store.saveProfile({ displayName: name, prefs: { timezone: deviceTz } });
      audit('auth.register', 'account');
      try { await A.sendEmailVerification(cred.user); toast('Welcome! We sent a verification link to ' + email + '.', 'success', 7000); } catch (err) { console.warn('verification email', err.code); }
    } catch (err) {
      toastError(err);
      setBusy(btn, false);
    }
  });
}

function renderForgot(el, params) {
  mount(el, shell(html`
    <h2>Reset your password</h2>
    <p class="sub">Enter the email address of your account and we'll send you a secure reset link.</p>
    <form class="form" data-form novalidate>
      ${field({ label: 'Email address', name: 'email', type: 'email', required: true, autocomplete: 'email', value: params.email || '', attrs: 'autofocus' })}
      <button class="btn btn-primary btn-lg btn-block" type="submit">Send reset link</button>
    </form>
    <div class="banner info mt-3">${icon('info')}<div class="grow small">Your vault is protected by a separate master password. Resetting your account password does not reveal or reset vault contents; use your vault recovery key for that.</div></div>
    <div class="auth-switch"><a href="#/login">${icon('chevronLeft', 'sm')} Back to sign in</a></div>`));
  const f = el.querySelector('[data-form]');
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!f.checkValidity()) { f.reportValidity(); return; }
    const btn = f.querySelector('[type=submit]');
    setBusy(btn, true);
    try {
      await A.sendPasswordResetEmail(auth, f.email.value.trim());
    } catch (err) {
      if (err.code !== 'auth/user-not-found') { toastError(err); setBusy(btn, false); return; }
    }
    // Same answer whether or not the account exists, so the form cannot be used to probe emails.
    mount(f, html`<div class="banner success">${icon('checkCircle')}<div class="grow">If an account exists for <b>${f.email.value.trim()}</b>, a reset link is on its way. The link expires after a short time.</div></div>
      <a class="btn btn-block" href="#/login">Back to sign in</a>`);
  });
}

/** Second step of sign-in when the account has an authenticator app enrolled. */
export function mfaChallenge(resolver) {
  const hint = resolver.hints.find((h) => h.factorId === A.TotpMultiFactorGenerator.FACTOR_ID) || resolver.hints[0];
  return new Promise((resolve, reject) => {
    const m = formModal({
      title: 'Two-factor authentication', size: 'sm', submitLabel: 'Verify', icon: 'smartphone',
      body: html`<p class="muted">Enter the 6-digit code from your authenticator app${hint && hint.displayName ? ` (${hint.displayName})` : ''}.</p>
        ${field({ label: 'Verification code', name: 'code', required: true, attrs: 'inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="one-time-code" autofocus' })}`,
      onSubmit: async (d) => {
        const assertion = A.TotpMultiFactorGenerator.assertionForSignIn(hint.uid, d.code);
        const cred = await resolver.resolveSignIn(assertion);
        resolve(cred);
      }
    });
    m.done.then((v) => { if (v === null) reject(Object.assign(new Error('cancelled'), { userMessage: 'Two-factor verification was cancelled.' })); });
  });
}

/** "se•••••@gmail.com": enough to recognise the inbox without showing the whole address. */
export function maskEmail(email) {
  const at = String(email || '').lastIndexOf('@');
  if (at < 1) return '•••';
  const user = email.slice(0, at);
  return user.slice(0, Math.min(2, user.length - 1)) + '•'.repeat(Math.max(3, Math.min(8, user.length - 2))) + email.slice(at);
}

/**
 * Emails a password-reset link to the signed-in user's own address, so someone who forgot
 * their password on the lock screen can recover without signing out first. Resolves with the
 * address it was sent to.
 */
export async function sendResetToSelf() {
  const email = auth.currentUser && auth.currentUser.email;
  if (!email) throw Object.assign(new Error('no email'), { userMessage: 'This account has no email address to send a reset link to.' });
  await A.sendPasswordResetEmail(auth, email);
  audit('auth.password_reset_requested', 'account').catch(() => {});
  return email;
}

/** Confirms the current user's password (and second factor, if enrolled). */
export async function reauthenticate(password) {
  const u = auth.currentUser;
  const cred = A.EmailAuthProvider.credential(u.email, password);
  try {
    await A.reauthenticateWithCredential(u, cred);
  } catch (err) {
    if (err.code !== 'auth/multi-factor-auth-required') throw err;
    await mfaChallenge(A.getMultiFactorResolver(auth, err));
  }
}

/** Asks for the account password in a dialog, then re-authenticates. Resolves true when done. */
export function confirmPassword(title = 'Confirm your password', message = 'For your security, enter your account password to continue.') {
  return formModal({
    title, size: 'sm', submitLabel: 'Continue', icon: 'lock',
    body: html`<p class="muted">${message}</p>${field({ label: 'Account password', name: 'password', type: 'password', required: true, autocomplete: 'current-password', attrs: 'autofocus' })}`,
    onSubmit: async (d) => { await reauthenticate(d.password); return true; }
  }).done.then((v) => v === true);
}
