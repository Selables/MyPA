// Install MY P.A. as an app on a computer or phone, using the browser's own installer.
//
// Chrome, Edge and other Chromium browsers (Windows, macOS, Linux, ChromeOS, Android) fire
// `beforeinstallprompt`; we keep that event so our own "Install app" button can open the
// browser's install dialog. Safari (iPhone, iPad, Mac) and Firefox have no such event, so for
// them we show short step-by-step instructions instead. Nothing is downloaded from anywhere
// else: the installed app is this same site in its own window, always up to date.
import { html, raw, mount } from './utils.js';
import { icon } from './icons.js';
import { openModal, toast } from './ui.js';

let deferred = null;
let started = false;
const listeners = new Set();
const emit = () => { for (const cb of listeners) { try { cb(); } catch (e) { console.error(e); } } };

export function initInstall() {
  if (started) return;
  started = true;
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; emit(); });
  window.addEventListener('appinstalled', () => { deferred = null; emit(); toast('MY P.A. is installed. You can open it from your desktop, Start menu, dock or home screen.', 'success', 8000); });
  for (const q of ['(display-mode: standalone)', '(display-mode: minimal-ui)']) {
    const m = window.matchMedia(q);
    if (m.addEventListener) m.addEventListener('change', emit);
  }
}

/** True when running as the installed app (its own window / home-screen app). */
export function isInstalled() {
  return window.matchMedia('(display-mode: standalone)').matches
    || window.matchMedia('(display-mode: minimal-ui)').matches
    || window.navigator.standalone === true;
}

/** True when the browser is ready to show its install dialog right now. */
export const canPrompt = () => Boolean(deferred);

export function platform() {
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (ios) return 'ios';
  if (/Android/.test(ua)) return 'android';
  if (/Firefox\//.test(ua)) return 'firefox';
  if (/Safari\//.test(ua) && !/Chrome\/|Chromium\/|Edg\//.test(ua)) return 'mac-safari';
  if (/Edg\//.test(ua)) return 'edge';
  return 'chrome';
}

/** Show the install button? Not when already installed; otherwise wherever installing is possible. */
export function installAvailable() {
  if (isInstalled()) return false;
  return canPrompt() || ['ios', 'mac-safari', 'android'].includes(platform());
}

export function onInstallChange(cb) { listeners.add(cb); return () => listeners.delete(cb); }

/** Open the browser's install dialog, or explain how to install on this device. */
export async function promptInstall() {
  if (isInstalled()) { toast('You are already using the installed app.', 'info'); return 'installed'; }
  if (!deferred) { showInstallHelp(); return 'help'; }
  const e = deferred;
  deferred = null;
  try {
    await e.prompt();
    const choice = await e.userChoice;
    emit();
    return choice.outcome;
  } catch {
    showInstallHelp();
    return 'help';
  }
}

const STEPS = {
  ios: {
    title: 'Install on iPhone or iPad',
    icon: 'smartphone',
    steps: ['Open this page in <b>Safari</b> (Chrome and Edge on iPhone work too).', 'Tap the <b>Share</b> button (the square with an arrow).', 'Scroll down and tap <b>Add to Home Screen</b>.', 'Tap <b>Add</b>. MY P.A. now opens from its icon like an app.']
  },
  android: {
    title: 'Install on Android',
    icon: 'smartphone',
    steps: ['Open this page in <b>Chrome</b> (or Edge or Samsung Internet).', 'Tap the <b>⋮ menu</b> at the top right.', 'Tap <b>Install app</b> (or <b>Add to Home screen</b>), then <b>Install</b>.', 'MY P.A. appears on your home screen and in your app list.']
  },
  chrome: {
    title: 'Install on this computer',
    icon: 'monitor',
    steps: ['Click the <b>install icon</b> at the right end of the address bar (a screen with a down arrow).', 'Or open the <b>⋮ menu</b> → <b>Cast, save and share</b> → <b>Install page as app</b>.', 'Click <b>Install</b>. MY P.A. opens in its own window and gets a desktop, Start menu and taskbar icon.']
  },
  edge: {
    title: 'Install on this computer',
    icon: 'monitor',
    steps: ['Click the <b>App available</b> icon at the right end of the address bar.', 'Or open the <b>… menu</b> → <b>Apps</b> → <b>Install this site as an app</b>.', 'Click <b>Install</b>. MY P.A. opens in its own window and gets a Start menu and taskbar icon.']
  },
  'mac-safari': {
    title: 'Add to your Mac Dock',
    icon: 'monitor',
    steps: ['In Safari, open the <b>File</b> menu (or the Share button).', 'Choose <b>Add to Dock</b>.', 'Click <b>Add</b>. MY P.A. opens from the Dock in its own window.']
  },
  firefox: {
    title: 'Install as an app',
    icon: 'monitor',
    steps: ['Firefox may not offer installing websites as apps.', 'Open <b>this same address</b> in <b>Chrome</b> or <b>Microsoft Edge</b>.', 'Use the install icon in the address bar, then click <b>Install</b>.']
  }
};

export function showInstallHelp() {
  const p = platform();
  const s = STEPS[p] || STEPS.chrome;
  const steps = s.steps.map((t) => `<li>${t}</li>`).join('');
  // Step text is fixed markup defined above, not user input.
  openModal({
    title: s.title, icon: s.icon, size: 'sm',
    body: html`<ol class="install-steps">${raw(steps)}</ol>
      <p class="faint small mt-2">The installed app is this same private site in its own window, with its own icon. It updates itself and keeps you signed in on this device according to your sign-in choice. Nothing else is downloaded.</p>`,
    footer: html`<button type="button" class="btn btn-primary" data-close>Got it</button>`
  });
}

/** Render a small "Install app" button into a container, kept up to date. Returns cleanup. */
export function mountInstallButton(container, { label = 'Install app', cls = 'btn btn-sm', iconOnlySmall = false } = {}) {
  if (!container) return () => {};
  const draw = () => {
    if (!installAvailable()) { container.replaceChildren(); return; }
    mount(container, html`<button type="button" class="${cls}" data-install-app title="Install MY P.A. as an app on this device">${icon('download', 'sm')}<span class="${iconOnlySmall ? 'hide-sm' : ''}">${label}</span></button>`);
    container.querySelector('[data-install-app]').onclick = () => promptInstall();
  };
  draw();
  return onInstallChange(draw);
}
