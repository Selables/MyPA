// Profile: name, photo, email address (changed through a verification link), time zone and
// date/time formats, and account details.
import * as store from '../core/store.js';
import { auth, A } from '../core/firebase.js';
import { audit } from '../core/audit.js';
import { html, mount } from '../core/utils.js';
import { icon } from '../core/icons.js';
import { field, toast, toastError, setBusy, avatar, formModal } from '../core/ui.js';
import { allTimeZones, deviceTz, isValidTz, fmtDateTime, fmtDate, fmtTime } from '../core/time.js';
import { APP } from '../config.js';
import { reauthenticate } from './auth.js';

const DATE_FORMATS = ['D MMM YYYY', 'ddd, D MMM YYYY', 'DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD'];

export async function render(ctx) {
  const { root } = ctx;
  const user = auth.currentUser;
  const p = store.profile() || {};
  if (user.email && p.email !== user.email) store.saveProfile({ email: user.email }).catch(() => {});
  const prefs = p.prefs || {};
  let photo = p.photo || '';

  mount(root, html`
    <div class="page-header"><div><h1>Profile</h1><div class="sub">How you appear in MY P.A. and how dates and times are shown.</div></div></div>
    <div class="grid cols-2" style="align-items:start">
      <div class="card"><div class="card-header"><h3>${icon('user')} Personal details</h3></div><div class="card-body">
        <form class="form" data-profile novalidate>
          <div class="row gap-lg"><span data-avatar>${avatar(p.displayName || user.email, photo, 'lg')}</span>
            <div class="col" style="gap:6px"><label class="btn btn-sm">${icon('upload', 'sm')} Upload photo<input type="file" accept="image/png,image/jpeg,image/webp" hidden data-photo></label>
              <button type="button" class="btn btn-ghost btn-sm" data-remove-photo>Remove photo</button>
              <span class="faint xsmall">JPG, PNG or WebP. Resized to 256 px and stored privately in your profile.</span></div></div>
          ${field({ label: 'Display name', name: 'displayName', required: true, value: p.displayName || user.displayName || '', attrs: 'maxlength="80"' })}
          <div class="form-actions"><button class="btn btn-primary" type="submit">Save details</button></div>
        </form></div></div>

      <div class="card"><div class="card-header"><h3>${icon('globe')} Date, time & region</h3></div><div class="card-body">
        <form class="form" data-region novalidate>
          ${field({ label: 'Time zone', name: 'timezone', type: 'select', options: [...new Set([prefs.timezone || deviceTz, deviceTz, 'UTC', ...allTimeZones()])].filter(isValidTz), value: prefs.timezone || deviceTz, hint: `This device is set to ${deviceTz}.` })}
          <div class="form-row">${field({ label: 'Date format', name: 'dateFormat', type: 'select', options: DATE_FORMATS.map((f) => ({ value: f, label: `${f}  (${fmtDate(Date.now(), f)})` })), value: prefs.dateFormat || APP.defaults.dateFormat })}
            ${field({ label: 'Time format', name: 'timeFormat', type: 'select', options: [{ value: '12h', label: `12-hour (${fmtTime(Date.now(), '12h')})` }, { value: '24h', label: `24-hour (${fmtTime(Date.now(), '24h')})` }], value: prefs.timeFormat || APP.defaults.timeFormat })}</div>
          ${field({ label: 'Week starts on', name: 'weekStart', type: 'select', options: [{ value: '1', label: 'Monday' }, { value: '0', label: 'Sunday' }, { value: '6', label: 'Saturday' }], value: String(prefs.weekStart ?? APP.defaults.weekStart) })}
          <div class="form-actions"><button class="btn btn-primary" type="submit">Save preferences</button></div>
        </form></div></div>

      <div class="card"><div class="card-header"><h3>${icon('mail')} Email address</h3></div><div class="card-body">
        <div class="kv"><div class="k">Current email</div><div class="v">${user.email} ${user.emailVerified ? html`<span class="badge success">${icon('checkCircle', 'sm')} Verified</span>` : html`<span class="badge warning">Not verified</span>`}</div></div>
        <p class="muted small mt-2">To change it, we send a confirmation link to the new address. The change only happens after you open that link, and your current address is notified.</p>
        <button class="btn mt-1" data-change-email>${icon('edit', 'sm')} Change email address</button>
      </div></div>

      <div class="card"><div class="card-header"><h3>${icon('info')} Account</h3></div><div class="card-body"><div class="kv">
        <div class="k">Member since</div><div class="v">${user.metadata && user.metadata.creationTime ? fmtDateTime(Date.parse(user.metadata.creationTime)) : '—'}</div>
        <div class="k">Last sign-in</div><div class="v">${user.metadata && user.metadata.lastSignInTime ? fmtDateTime(Date.parse(user.metadata.lastSignInTime)) : '—'}</div>
        <div class="k">Sign-in method</div><div class="v">Email and password${(A.multiFactor(user).enrolledFactors || []).length ? ' + authenticator app' : ''}</div>
        <div class="k">Account ID</div><div class="v"><code class="small">${user.uid}</code></div>
      </div><div class="row wrap gap-sm mt-2"><a class="btn btn-sm" href="#/security">${icon('shieldCheck', 'sm')} Security & Privacy</a><a class="btn btn-sm" href="#/settings?tab=account">${icon('download', 'sm')} Export or delete account</a></div></div></div>
    </div>`);

  const pf = root.querySelector('[data-profile]');
  root.querySelector('[data-photo]').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      photo = await resizePhoto(file);
      mount(root.querySelector('[data-avatar]'), avatar(pf.displayName.value, photo, 'lg'));
      await store.saveProfile({ photo });
      toast('Photo updated.', 'success');
    } catch (err) { toastError(err); }
  });
  root.querySelector('[data-remove-photo]').onclick = async () => {
    photo = '';
    mount(root.querySelector('[data-avatar]'), avatar(pf.displayName.value, '', 'lg'));
    try { await store.saveProfile({ photo: '' }); toast('Photo removed.', 'success'); } catch (err) { toastError(err); }
  };
  pf.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = pf.displayName.value.trim().slice(0, 80);
    if (!name) { toast('Enter your name.', 'warning'); return; }
    const btn = pf.querySelector('[type=submit]');
    setBusy(btn, true);
    try {
      await A.updateProfile(user, { displayName: name });
      await store.saveProfile({ displayName: name });
      toast('Profile saved.', 'success');
    } catch (err) { toastError(err); } finally { setBusy(btn, false); }
  });

  const rf = root.querySelector('[data-region]');
  rf.addEventListener('submit', async (e) => {
    e.preventDefault();
    const tz = rf.timezone.value;
    if (!isValidTz(tz)) { toast('Choose a valid time zone.', 'warning'); return; }
    const btn = rf.querySelector('[type=submit]');
    setBusy(btn, true);
    try {
      await store.savePrefs({ timezone: tz, dateFormat: DATE_FORMATS.includes(rf.dateFormat.value) ? rf.dateFormat.value : APP.defaults.dateFormat, timeFormat: rf.timeFormat.value === '24h' ? '24h' : '12h', weekStart: Number(rf.weekStart.value) });
      audit('settings.updated', 'profile');
      toast('Preferences saved.', 'success');
    } catch (err) { toastError(err); } finally { setBusy(btn, false); }
  });

  root.querySelector('[data-change-email]').onclick = () => formModal({
    title: 'Change email address', icon: 'mail', submitLabel: 'Send confirmation link',
    body: html`${field({ label: 'New email address', name: 'email', type: 'email', required: true, autocomplete: 'email', attrs: 'autofocus' })}
      ${field({ label: 'Current account password', name: 'password', type: 'password', required: true, autocomplete: 'current-password' })}`,
    onSubmit: async (d) => {
      if (d.email.toLowerCase() === (user.email || '').toLowerCase()) { toast('That is already your email address.', 'info'); return false; }
      await reauthenticate(d.password);
      await A.verifyBeforeUpdateEmail(auth.currentUser, d.email);
      audit('auth.email_change_requested', 'account');
      toast(`We sent a confirmation link to ${d.email}. Your email changes after you open it; you'll then sign in again with the new address.`, 'success', 9000);
    }
  });
}

/** Resizes an image to a square-ish 256 px avatar and returns a data URL under 200 KB. */
async function resizePhoto(file) {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw Object.assign(new Error('type'), { userMessage: 'Choose a JPG, PNG or WebP image.' });
  if (file.size > 15 * 1024 * 1024) throw Object.assign(new Error('size'), { userMessage: 'That image is too large (15 MB maximum).' });
  const bmp = await createImageBitmap(file).catch(() => { throw Object.assign(new Error('decode'), { userMessage: 'That image could not be read.' }); });
  const s = Math.min(bmp.width, bmp.height);
  const c = document.createElement('canvas');
  c.width = 256; c.height = 256;
  c.getContext('2d').drawImage(bmp, (bmp.width - s) / 2, (bmp.height - s) / 2, s, s, 0, 0, 256, 256);
  bmp.close && bmp.close();
  for (const q of [0.85, 0.7, 0.5]) {
    let url = c.toDataURL('image/webp', q);
    if (!url.startsWith('data:image/webp')) url = c.toDataURL('image/jpeg', q);
    if (url.length < 190000) return url;
  }
  throw Object.assign(new Error('big'), { userMessage: 'The photo could not be made small enough. Try another image.' });
}
