// MY P.A. — application bootstrap, authentication state, shell and router.
import { APP } from './config.js';
import { initFirebase, configured, auth, A } from './core/firebase.js';
import * as store from './core/store.js';
import * as vault from './core/crypto.js';
import * as files from './core/files.js';
import * as reminders from './core/reminders.js';
import * as session from './core/session.js';
import * as birthdays from './core/birthdays.js';
import { purgeExpired } from './core/bin.js';
import { audit } from './core/audit.js';
import { html, raw, mount, $, $$, formatBytes, pct, debounce } from './core/utils.js';
import { icon } from './core/icons.js';
import { toast, toastError, avatar, progressBar, dialogOpen, closeDialogs, passwordInput } from './core/ui.js';
import { setTimePrefs, fmtRelative, deviceTz } from './core/time.js';
import { initInstall, mountInstallButton, promptInstall, isInstalled } from './core/install.js';
import { watchForUpdates, checkForUpdate, reloadFresh } from './core/update.js';

const appEl = document.getElementById('app');

// ---------- routes ----------
const ROUTES = {
  dashboard: { title: 'Dashboard', load: () => import('./pages/dashboard.js') },
  schedule: { title: 'My Schedule', load: () => import('./pages/schedule.js') },
  activities: { title: 'My Activities', load: () => import('./pages/activities.js') },
  meetings: { title: 'Meetings & Engagements', load: () => import('./pages/meetings.js') },
  vault: { title: 'Personal Vault', load: () => import('./pages/vault.js') },
  passwords: { title: 'Password Manager', load: () => import('./pages/passwords.js') },
  records: { title: 'Personal Records', load: () => import('./pages/records.js') },
  documents: { title: 'Documents', load: () => import('./pages/documents.js') },
  media: { title: 'Media Library', load: () => import('./pages/media.js') },
  memories: { title: 'Memories & History', load: () => import('./pages/memories.js') },
  contacts: { title: 'Contacts', load: () => import('./pages/contacts.js') },
  reminders: { title: 'Reminders', load: () => import('./pages/reminders.js') },
  birthdays: { title: 'Birthdays', load: () => import('./pages/birthdays.js') },
  notifications: { title: 'Notifications', load: () => import('./pages/notifications.js') },
  reports: { title: 'Reports', load: () => import('./pages/reports.js') },
  profile: { title: 'Profile', load: () => import('./pages/profile.js') },
  security: { title: 'Security & Privacy', load: () => import('./pages/security.js') },
  storage: { title: 'Storage Management', load: () => import('./pages/storage.js') },
  trash: { title: 'Recycle Bin', load: () => import('./pages/trash.js') },
  settings: { title: 'Settings', load: () => import('./pages/settings.js') },
  search: { title: 'Search', load: () => import('./pages/search.js') }
};
const AUTH_ROUTES = ['login', 'register', 'forgot'];

const NAV = [
  { title: 'Main', items: [['dashboard', 'Dashboard', 'dashboard'], ['schedule', 'My Schedule', 'calendar'], ['activities', 'My Activities', 'checkSquare'], ['meetings', 'Meetings & Engagements', 'handshake']] },
  { title: 'My Personal Space', items: [['vault', 'Personal Vault', 'shield'], ['passwords', 'Password Manager', 'key'], ['records', 'Personal Records', 'notebook'], ['documents', 'Documents', 'fileText'], ['media', 'Media Library', 'image'], ['memories', 'Memories & History', 'heart'], ['contacts', 'Contacts', 'contact']] },
  { title: 'Productivity', items: [['reminders', 'Reminders', 'alarm'], ['birthdays', 'Birthdays', 'cake'], ['notifications', 'Notifications', 'bell'], ['reports', 'Reports', 'chart']] },
  { title: 'Account', items: [['profile', 'Profile', 'user'], ['security', 'Security & Privacy', 'shieldCheck'], ['storage', 'Storage Management', 'hardDrive'], ['trash', 'Recycle Bin', 'trash'], ['settings', 'Settings', 'settings']] }
];

export function parseHash() {
  const h = location.hash.replace(/^#\/?/, '');
  const [path, qs] = h.split('?');
  const params = Object.fromEntries(new URLSearchParams(qs || ''));
  return { path: path || '', params };
}
export function navigate(hash) {
  const target = hash.startsWith('#') ? hash : '#/' + hash.replace(/^\//, '');
  if (location.hash === target) route();
  else location.hash = target;
}
/** Updates the query string without re-rendering the page. */
export function setQuery(params) {
  const { path } = parseHash();
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '')).toString();
  history.replaceState(null, '', '#/' + path + (qs ? '?' + qs : ''));
}

// ---------- theme ----------
const media = window.matchMedia('(prefers-color-scheme: dark)');
export function applyTheme(pref) {
  pref = pref || 'system';
  try { localStorage.setItem('mypa.theme', pref); } catch { /* ignore */ }
  const dark = pref === 'dark' || (pref === 'system' && media.matches);
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
}
media.addEventListener && media.addEventListener('change', () => applyTheme(localStorage.getItem('mypa.theme') || 'system'));

function applyPrefs() {
  const p = (store.profile() && store.profile().prefs) || {};
  applyTheme(p.theme || localStorage.getItem('mypa.theme') || APP.defaults.theme);
  setTimePrefs({ tz: p.timezone || deviceTz, dateFormat: p.dateFormat || APP.defaults.dateFormat, timeFormat: p.timeFormat || APP.defaults.timeFormat, weekStart: p.weekStart ?? APP.defaults.weekStart });
}

// ---------- app state ----------
let currentUser = null;
let shellMounted = false;
let unsubInstallTop = null;
let pageCleanup = [];
let routeToken = 0;
let unsubs = [];

export const user = () => currentUser;

function displayName() {
  const p = store.profile();
  return (p && p.displayName) || (currentUser && currentUser.displayName) || (currentUser && currentUser.email ? currentUser.email.split('@')[0] : 'there');
}

// ---------- boot ----------
async function boot() {
  initInstall();
  watchForUpdates();
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch((e) => console.info('service worker not registered', e.message));
    navigator.serviceWorker.addEventListener('message', (e) => {
      if (e.data && e.data.type === 'navigate' && /^#\/[A-Za-z0-9/_?=&%.-]*$/.test(e.data.hash || '')) navigate(e.data.hash);
    });
  }
  if (!configured) { renderNotConfigured(); return; }
  try {
    await initFirebase();
  } catch (e) {
    mount(appEl, html`<div class="boot"><h2>Could not load MY P.A.</h2><p class="muted">Check your internet connection and reload the page.</p><button class="btn btn-primary" onclick="location.reload()">Reload</button></div>`);
    console.error(e);
    return;
  }
  window.addEventListener('hashchange', route);
  A.onAuthStateChanged(auth, onAuth);
}

async function onAuth(u) {
  if (u) {
    currentUser = u;
    try {
      await store.ensureAccountDocs(u);
      await store.start(u.uid);
    } catch (e) {
      toastError(e);
    }
    applyPrefs();
    mountShell();
    unsubs.push(store.onChange(['profile'], () => { applyPrefs(); renderSidebarUser(); renderTopbarUser(); }));
    unsubs.push(store.onChange(['usage', 'files'], renderStorageMini));
    unsubs.push(store.onChange(['notifications'], renderBell));
    // Closed-app birthday alerts (only where the user turned them on for this device).
    const syncBirthdayPlan = debounce(() => birthdays.syncBackgroundPlan({ allowed: reminders.browserAllowed('birthday') }), 1500);
    unsubs.push(store.onChange(['birthdays', 'profile'], syncBirthdayPlan));
    store.whenReady(['birthdays']).then(syncBirthdayPlan);
    let wasUnlocked = false;
    unsubs.push(vault.onVaultChange(() => {
      renderVaultDot();
      const now = vault.isUnlocked();
      if (now && !wasUnlocked) import('./pages/vault-common.js').then((m) => m.checkVaultAlerts()).catch((e) => console.warn('vault alerts', e));
      // Locking must also remove any decrypted details still shown in a dialog.
      if (!now && wasUnlocked) closeDialogs();
      wasUnlocked = now;
    }));
    session.startSession({
      onAppLock: () => {
        closeDialogs();
        // The lock is remembered across reloads, so a lock screen that failed to draw would leave
        // a blank app. Signing out instead is the safe fallback: the password is needed either way.
        showLockScreen().catch((e) => { console.error(e); signOut(); });
      },
      onVaultLock: () => toast('Your vault was locked after a period of inactivity.', 'info') });
    reminders.startEngine().catch((e) => console.warn('reminder engine', e));
    store.whenReady().then(() => purgeExpired()).then((n) => { if (n) toast(`${n} item(s) older than your retention period were removed from the recycle bin.`, 'info'); }).catch((e) => console.warn('bin maintenance', e.code || e));
    const { path } = parseHash();
    if (!path || AUTH_ROUTES.includes(path)) navigate('#/dashboard'); else route();
  } else {
    teardownSession();
    currentUser = null;
    shellMounted = false;
    const { path } = parseHash();
    if (!AUTH_ROUTES.includes(path)) { history.replaceState(null, '', '#/login'); }
    route();
  }
}

function teardownSession() {
  unsubs.forEach((u) => u());
  unsubs = [];
  runCleanup();
  reminders.stopEngine();
  session.stopSession();
  vault.lock('signout');
  files.dropCache();
  birthdays.clearBackgroundOnSignOut();
  store.stop();
  $$('.lockscreen').forEach((e) => e.remove());
}

export async function signOut() {
  try { await audit('auth.logout', 'session'); } catch { /* ignore */ }
  teardownSession();
  await A.signOut(auth);
  toast('You have been signed out.', 'success');
}

function runCleanup() {
  for (const fn of pageCleanup) { try { fn(); } catch (e) { console.error(e); } }
  pageCleanup = [];
}

// ---------- router ----------
async function route() {
  const token = ++routeToken;
  const { path, params } = parseHash();
  // Dialogs belong to the page that opened them.
  closeDialogs();
  if (!currentUser) {
    const auth = await import('./pages/auth.js');
    if (token !== routeToken) return;
    shellMounted = false;
    runCleanup();
    auth.render(appEl, AUTH_ROUTES.includes(path) ? path : 'login', params);
    document.title = `${APP.name} — Sign in`;
    return;
  }
  if (AUTH_ROUTES.includes(path) || !path) { navigate('#/dashboard'); return; }
  if (path === 'logout') { signOut(); return; }
  if (session.isAppLocked()) return;
  if (!shellMounted) mountShell();
  const r = ROUTES[path];
  const content = $('#content');
  runCleanup();
  $('.shell').classList.remove('nav-open');
  $$('.nav-item').forEach((a) => a.classList.toggle('active', a.dataset.route === path));
  if (!r) {
    mount(content, html`<div class="empty"><div class="empty-icon">${icon('search')}</div><h3>Page not found</h3><p>The page "${path}" does not exist.</p><a class="btn btn-primary" href="#/dashboard">Go to dashboard</a></div>`);
    return;
  }
  document.title = `${r.title} · ${APP.name}`;
  const root = document.createElement('div');
  root.className = 'page';
  content.replaceChildren(root);
  content.scrollTop = 0;
  window.scrollTo(0, 0);
  mount(root, html`<div class="row" style="padding:40px;justify-content:center"><div class="spinner"></div></div>`);
  try {
    const mod = await r.load();
    if (token !== routeToken) return;
    const ctx = makeContext(root, path, params);
    const cleanup = await mod.render(ctx);
    if (typeof cleanup === 'function') pageCleanup.push(cleanup);
  } catch (e) {
    if (token !== routeToken) return;
    console.error(e);
    mount(root, html`<div class="empty"><div class="empty-icon">${icon('alert')}</div><h3>This page could not be loaded</h3><p>${e.userMessage || e.message || 'Unexpected error'}</p>
      <p class="small" data-update-note></p>
      <div class="row gap-sm" style="justify-content:center"><button class="btn" data-reload>Try again</button><button class="btn btn-primary" data-fresh>${icon('refresh', 'sm')} Reload app</button></div></div>`);
    root.querySelector('[data-reload]').onclick = () => route();
    // An open window may still hold files from before an update: "Reload app" downloads them again.
    root.querySelector('[data-fresh]').onclick = (ev) => { ev.currentTarget.disabled = true; reloadFresh(); };
    checkForUpdate({ force: true }).then((v) => {
      const note = root.querySelector('[data-update-note]');
      if (v && note && token === routeToken) note.textContent = `MY P.A. has been updated to version ${v}. Reload the app to finish updating.`;
    });
  }
}

function makeContext(root, path, params) {
  return {
    root, path, params,
    navigate,
    /** Replace the query string without re-rendering, and keep ctx.params in step with it, so
     *  one-time parameters (new=…, open=…) are not acted on again, e.g. after a vault unlock. */
    setQuery(p) {
      setQuery(p);
      for (const k of Object.keys(params)) delete params[k];
      for (const [k, v] of Object.entries(p)) if (v !== undefined && v !== null && v !== '') params[k] = String(v);
    },
    user: () => currentUser,
    refresh: () => route(),
    /** Re-run fn whenever one of the named store collections changes; removed on navigation. */
    watch(names, fn) { pageCleanup.push(store.onChange(names, fn)); },
    onCleanup(fn) { pageCleanup.push(fn); },
    /** Delegated click actions: elements with data-action="name" call handlers[name](el, event). */
    actions(handlers, el = root) {
      const h = (e) => {
        const t = e.target.closest('[data-action]');
        if (!t || !el.contains(t)) return;
        // Clicks on form controls inside an actionable row/card (checkboxes, inputs) keep their
        // normal behaviour and do not trigger the row's action.
        const ctl = e.target.closest('input, select, textarea, label');
        if (ctl && ctl !== t && t.contains(ctl)) return;
        const fn = handlers[t.dataset.action];
        if (fn) {
          e.preventDefault();
          closeMenus();
          Promise.resolve(fn(t, e)).catch(toastError);
        }
      };
      el.addEventListener('click', h);
      pageCleanup.push(() => el.removeEventListener('click', h));
    }
  };
}

// ---------- shell ----------
function mountShell() {
  if (shellMounted && $('.shell')) return;
  shellMounted = true;
  mount(appEl, html`
    <div class="shell">
      <aside class="sidebar" aria-label="Main navigation">
        <a class="brand" href="#/dashboard"><img src="assets/img/logo.svg" alt=""><div><div class="brand-name">MY P.A.</div><div class="brand-sub">Personal Assistant</div></div></a>
        <nav>
          ${NAV.map((sec) => html`<div class="nav-section"><div class="nav-section-title">${sec.title}</div>
            ${sec.items.map(([r, label, ic]) => html`<a class="nav-item" href="#/${r}" data-route="${r}">${icon(ic)}<span>${label}</span>${r === 'notifications' ? raw('<span class="count hidden" data-nav-count></span>') : ''}${r === 'vault' ? raw('<span class="lockdot" data-vault-dot></span>') : ''}</a>`)}
            ${sec.title === 'Account' ? html`<button type="button" class="nav-item" data-signout>${icon('logout')}<span>Logout</span></button>` : ''}
          </div>`)}
        </nav>
        <div class="sidebar-foot"><a class="storage-mini" href="#/storage" style="display:block;color:inherit;text-decoration:none" data-storage-mini></a></div>
      </aside>
      <div class="scrim" data-scrim></div>
      <div class="main">
        <header class="topbar">
          <button class="icon-btn menu-toggle" data-menu aria-label="Open navigation">${icon('menu')}</button>
          <button class="search-trigger" data-search>${icon('search')}<span>Search everything…</span><span class="kbd">Ctrl K</span></button>
          <div class="grow"></div>
          <div data-install-top></div>
          <button class="icon-btn" data-theme-toggle aria-label="Toggle dark mode">${icon('moon')}</button>
          <div class="menu-wrap" data-bell-wrap>
            <button class="icon-btn" data-bell aria-label="Notifications">${icon('bell')}<span class="dot hidden" data-bell-count></span></button>
          </div>
          <div class="menu-wrap" data-user-wrap></div>
        </header>
        <div class="verify-slot"></div>
        <main class="content" id="content" tabindex="-1"></main>
      </div>
    </div>
    <div class="uploads hidden" data-uploads></div>`);

  $('[data-menu]').onclick = () => $('.shell').classList.add('nav-open');
  $('[data-scrim]').onclick = () => $('.shell').classList.remove('nav-open');
  $('[data-signout]').onclick = () => signOut();
  $('[data-search]').onclick = () => navigate('#/search');
  $('[data-theme-toggle]').onclick = async () => {
    const dark = document.documentElement.getAttribute('data-theme') === 'dark';
    const next = dark ? 'light' : 'dark';
    applyTheme(next);
    renderThemeIcon();
    try { await store.savePrefs({ theme: next }); } catch (e) { toastError(e); }
  };
  $('[data-bell]').onclick = (e) => { e.stopPropagation(); toggleBell(); };
  if (unsubInstallTop) unsubInstallTop();
  unsubInstallTop = mountInstallButton($('[data-install-top]'), { cls: 'btn btn-sm btn-soft', iconOnlySmall: true });
  renderSidebarUser();
  renderTopbarUser();
  renderStorageMini();
  renderBell();
  renderVaultDot();
  renderThemeIcon();
  renderVerifyBanner();
  files.onQueueChange(renderUploads);
}

function renderThemeIcon() {
  const b = $('[data-theme-toggle]');
  if (!b) return;
  const dark = document.documentElement.getAttribute('data-theme') === 'dark';
  mount(b, html`${icon(dark ? 'sun' : 'moon')}`);
  b.setAttribute('aria-label', dark ? 'Switch to light mode' : 'Switch to dark mode');
}

function renderSidebarUser() { /* name shown in the top bar menu */ }

function renderTopbarUser() {
  const wrap = $('[data-user-wrap]');
  if (!wrap) return;
  const p = store.profile() || {};
  mount(wrap, html`
    <button class="icon-btn" data-menu-toggle aria-label="Account menu" style="width:auto;padding:0 4px;gap:8px;display:inline-flex;align-items:center">${avatar(displayName(), p.photo, 'sm')}</button>
    <div class="menu hidden" role="menu" style="min-width:240px">
      <div style="padding:10px 10px 8px"><div class="strong truncate">${displayName()}</div><div class="faint small truncate">${currentUser ? currentUser.email : ''}</div></div>
      <hr>
      <a href="#/profile">${icon('user')}Profile</a>
      <a href="#/security">${icon('shieldCheck')}Security & Privacy</a>
      <a href="#/settings">${icon('settings')}Settings</a>
      ${vault.isUnlocked() ? html`<button type="button" data-lock-vault>${icon('lock')}Lock vault now</button>` : ''}
      ${isInstalled() ? '' : html`<button type="button" data-install-menu>${icon('download')}Install app</button>`}
      <hr>
      <button type="button" class="danger" data-signout2>${icon('logout')}Sign out</button>
    </div>`);
  const lockBtn = wrap.querySelector('[data-lock-vault]');
  if (lockBtn) lockBtn.onclick = () => { vault.lock('manual'); toast('Vault locked.', 'success'); };
  const installBtn = wrap.querySelector('[data-install-menu]');
  if (installBtn) installBtn.onclick = () => promptInstall();
  wrap.querySelector('[data-signout2]').onclick = () => signOut();
}

function renderVaultDot() {
  const d = $('[data-vault-dot]');
  if (d) mount(d, html`${icon(vault.isUnlocked() ? 'unlock' : 'lock', 'sm')}`);
  renderTopbarUser();
}

function renderStorageMini() {
  const el = $('[data-storage-mini]');
  if (!el) return;
  const used = files.usedBytes(), quota = files.quotaBytes();
  const p = pct(used, quota);
  mount(el, html`<div class="row between"><span>${icon('hardDrive', 'sm')} Storage</span><b style="color:#fff">${p}%</b></div>
    ${progressBar(p, p > 90 ? 'danger' : p > 75 ? 'warning' : '', true)}
    <div>${formatBytes(used)} of ${formatBytes(quota)} used</div>`);
}

function renderBell() {
  const unread = store.all('notifications').filter((n) => !n.read).length;
  const dot = $('[data-bell-count]');
  if (dot) { dot.textContent = unread > 99 ? '99+' : String(unread); dot.classList.toggle('hidden', !unread); }
  const nav = $('[data-nav-count]');
  if (nav) { nav.textContent = String(unread); nav.classList.toggle('hidden', !unread); }
  const pop = $('.popover[data-bell-pop]');
  if (pop) fillBell(pop);
}

function toggleBell() {
  const wrap = $('[data-bell-wrap]');
  const existing = wrap.querySelector('.popover');
  closeMenus();
  if (existing) { existing.remove(); return; }
  const pop = document.createElement('div');
  pop.className = 'popover';
  pop.dataset.bellPop = '1';
  wrap.appendChild(pop);
  fillBell(pop);
}

function fillBell(pop) {
  const list = store.all('notifications').sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 8);
  const unread = store.all('notifications').filter((n) => !n.read).length;
  mount(pop, html`<div class="popover-head"><b>Notifications</b>
      <div class="row gap-sm">${unread ? html`<button class="btn btn-ghost btn-xs" data-markall>Mark all read</button>` : ''}<a class="btn btn-soft btn-xs" href="#/notifications">View all</a></div></div>
    <div class="popover-body">${list.length ? list.map((n) => notifRow(n)) : html`<div class="empty sm"><div class="empty-icon">${icon('bell')}</div><h3>You're all caught up</h3><p class="small">Reminders and alerts will appear here.</p></div>`}</div>`);
  pop.onclick = async (e) => {
    e.stopPropagation();
    const ma = e.target.closest('[data-markall]');
    if (ma) { await markAllRead(); return; }
    const row = e.target.closest('[data-notif]');
    if (row) {
      const n = store.get('notifications', row.dataset.notif);
      pop.remove();
      if (n && !n.read) store.update('notifications', n.id, { read: true }).catch(toastError);
      if (n && n.link) navigate(n.link);
    }
    if (e.target.closest('a')) pop.remove();
  };
}

export function notifRow(n) {
  const t = reminders.TYPES[n.type] || reminders.TYPES.system;
  return html`<div class="notif ${n.read ? '' : 'unread'}" data-notif="${n.id}">
    <div class="n-icon ${t.tone}">${icon(t.icon)}</div>
    <div class="grow"><div class="n-title">${n.title}</div><div class="n-body clamp-2">${n.missed ? 'Missed · ' : ''}${n.body}</div><div class="n-time">${fmtRelative(n.createdAt)}</div></div>
  </div>`;
}

export async function markAllRead() {
  const unread = store.all('notifications').filter((n) => !n.read);
  const { F } = await import('./core/firebase.js');
  for (let i = 0; i < unread.length; i += 400) {
    const b = F.writeBatch(store._db());
    unread.slice(i, i + 400).forEach((n) => b.update(store.docRef('notifications', n.id), { read: true }));
    await b.commit();
  }
}

function renderVerifyBanner() {
  const slot = $('.verify-slot');
  if (!slot || !currentUser) return;
  if (currentUser.emailVerified) { slot.replaceChildren(); return; }
  mount(slot, html`<div class="banner warning" style="margin:16px 28px 0;border-radius:12px">${icon('mail')}
    <div class="grow"><b>Verify your email address.</b> We sent a link to ${currentUser.email}. Verifying lets you recover your account and turn on two-factor authentication.</div>
    <button class="btn btn-sm" data-resend>Resend link</button><button class="btn btn-sm btn-primary" data-recheck>I've verified</button></div>`);
  slot.querySelector('[data-resend]').onclick = async (e) => {
    try { await A.sendEmailVerification(currentUser); audit('auth.verification_sent', 'account'); toast('Verification email sent. Check your inbox (and spam folder).', 'success'); e.target.disabled = true; } catch (err) { toastError(err); }
  };
  slot.querySelector('[data-recheck]').onclick = async () => {
    try {
      await currentUser.reload();
      if (auth.currentUser.emailVerified) { toast('Email verified. Thank you!', 'success'); renderVerifyBanner(); }
      else toast('Not verified yet. Open the link in the email we sent, then try again.', 'warning');
    } catch (err) { toastError(err); }
  };
}

function renderUploads(queue) {
  const el = $('[data-uploads]');
  if (!el) return;
  if (!queue.length) { el.classList.add('hidden'); return; }
  el.classList.remove('hidden');
  const active = queue.filter((q) => q.status === 'uploading' || q.status === 'queued').length;
  mount(el, html`<div class="card"><div class="card-header" style="padding-bottom:12px;border-bottom:1px solid var(--border)">
      <h3>${icon('upload')} ${active ? `Uploading ${active} file${active > 1 ? 's' : ''}` : 'Uploads finished'}</h3>
      ${active ? '' : html`<button class="icon-btn sm" data-clear-uploads aria-label="Close">${icon('x')}</button>`}</div>
    <div style="max-height:260px;overflow:auto">${queue.map((q) => html`<div class="upload-row">
      <div class="row between"><span class="truncate strong">${q.name}</span><span class="faint">${q.status === 'error' ? 'Failed' : q.status === 'done' ? 'Done' : Math.round(q.progress * 100) + '%'}</span></div>
      ${q.status === 'error' ? html`<div class="danger-text xsmall">${q.error}</div>` : progressBar(q.progress * 100, q.status === 'done' ? 'success' : '', true)}
    </div>`)}</div></div>`);
  const c = el.querySelector('[data-clear-uploads]');
  if (c) c.onclick = () => files.clearFinishedUploads();
}

// ---------- lock screen ----------
export async function showLockScreen() {
  runCleanup();
  const content = $('#content');
  if (content) content.replaceChildren();
  const p = store.profile() || {};
  const el = document.createElement('div');
  el.className = 'lockscreen';
  mount(el, html`<div class="card">
    <div class="row" style="justify-content:center;margin-bottom:14px">${avatar(displayName(), p.photo, 'lg')}</div>
    <h2>Welcome back, ${displayName().split(' ')[0]}</h2>
    <p class="muted mt-1">MY P.A. was locked after a period of inactivity. Enter your account password to continue.</p>
    <form class="form mt-2" data-unlock>
      ${passwordInput({ name: 'password', placeholder: 'Account password', autocomplete: 'current-password', attrs: 'required autofocus aria-label="Account password"' })}
      <div class="lock-forgot"><button type="button" class="link-btn small" data-forgot>Forgot password?</button></div>
      <div data-reset-msg></div>
      <button class="btn btn-primary btn-block" type="submit">${icon('unlock')} Unlock</button>
    </form>
    <button class="btn btn-ghost btn-block mt-1" data-out>Sign out instead</button>
  </div>`);
  document.body.appendChild(el);
  // autofocus is ignored for content added after the page loaded.
  el.querySelector('input[name=password]').focus();
  el.querySelector('[data-out]').onclick = () => { el.remove(); signOut(); };
  // Forgot password: email a reset link to this account without signing out. After choosing a
  // new password from the email, the user types it here to unlock.
  const forgot = el.querySelector('[data-forgot]');
  let cooldown = null;
  forgot.onclick = async () => {
    forgot.disabled = true;
    try {
      const authPage = await import('./pages/auth.js');
      const sentTo = await authPage.sendResetToSelf();
      mount(el.querySelector('[data-reset-msg]'), html`<div class="banner success small lock-reset" role="status">${icon('mail')}<div class="grow">
        We sent a password reset link to <b>${authPage.maskEmail(sentTo)}</b>. Open it and choose a new password, then come back here and enter the new password to unlock.
        <div class="muted mt-1">Not there after a few minutes? Check your spam folder. Your vault master password is not changed.</div></div></div>`);
      let left = 60;
      forgot.textContent = `Resend link in ${left}s`;
      cooldown = setInterval(() => {
        left -= 1;
        if (!document.body.contains(forgot)) { clearInterval(cooldown); return; }
        if (left > 0) { forgot.textContent = `Resend link in ${left}s`; return; }
        clearInterval(cooldown);
        forgot.textContent = 'Resend reset link';
        forgot.disabled = false;
      }, 1000);
    } catch (err) {
      toastError(err);
      forgot.disabled = false;
    }
  };
  el.querySelector('[data-unlock]').onsubmit = async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button');
    btn.disabled = true;
    try {
      const authPage = await import('./pages/auth.js');
      await authPage.reauthenticate(e.target.password.value);
      session.unlockApp();
      audit('auth.app_unlocked', 'session');
      el.remove();
      route();
    } catch (err) {
      toastError(err);
      btn.disabled = false;
    }
  };
}

// ---------- global UI behaviour ----------
export function closeMenus(except = null) {
  $$('.menu:not(.hidden)').forEach((m) => { if (m !== except) m.classList.add('hidden'); });
  $$('.popover').forEach((p) => { if (!p.contains(except)) p.remove(); });
}
document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-menu-toggle]');
  if (t) {
    e.preventDefault();
    e.stopPropagation();
    const m = t.parentElement.querySelector('.menu');
    const wasHidden = m.classList.contains('hidden');
    closeMenus();
    if (wasHidden) m.classList.remove('hidden');
    return;
  }
  if (!e.target.closest('.menu') && !e.target.closest('.popover')) closeMenus();
  else if (e.target.closest('.menu a, .menu button')) setTimeout(() => closeMenus(), 0);
});
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && currentUser && !session.isAppLocked()) {
    e.preventDefault();
    navigate('#/search');
  }
  if (e.key === 'Escape' && !dialogOpen()) closeMenus();
});

function renderNotConfigured() {
  mount(appEl, html`<div class="boot" style="max-width:560px;margin:0 auto;padding:24px;text-align:center">
    <img src="assets/img/logo.svg" alt="" width="56" height="56">
    <h2>MY P.A. is not connected to Firebase yet</h2>
    <p class="muted">Add your Firebase web-app settings to <code>assets/js/config.js</code>, then reload. See INSTALLATION_GUIDE.md for the steps.</p>
  </div>`);
}

boot();
