// Inactivity handling: the vault locks after its own idle period, and the whole app shows a
// lock screen (password required) after the app idle period. Both are user settings.
import { APP } from '../config.js';
import * as store from './store.js';
import * as vault from './crypto.js';
import { throttle } from './utils.js';

let lastActivity = Date.now();
let timer = null;
let appLockHandler = null;
let vaultLockHandler = null;
let appLocked = false;

// The app lock is remembered on this device, so reloading the page or opening a new tab shows
// the lock screen again instead of skipping it. Only the account id is stored.
const LOCK_KEY = 'mypa.appLocked';
function rememberLock(locked) {
  try {
    if (locked) localStorage.setItem(LOCK_KEY, store.currentUid()); else localStorage.removeItem(LOCK_KEY);
  } catch { /* storage unavailable or signed out: the lock still holds for this page */ }
}
function lockRemembered() {
  try { return localStorage.getItem(LOCK_KEY) === store.currentUid(); } catch { return false; }
}
/** Called before a fresh sign-in, which proves the password and so ends any earlier lock. */
export function clearRememberedLock() { try { localStorage.removeItem(LOCK_KEY); } catch { /* ignore */ } }

function lockApp() {
  appLocked = true;
  rememberLock(true);
  if (vault.isUnlocked()) vault.lock('app-lock');
  if (appLockHandler) appLockHandler();
}

const bump = throttle(() => { if (!appLocked) lastActivity = Date.now(); }, 2000);
const EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'mousemove', 'scroll'];

function prefs() {
  const p = (store.profile() && store.profile().prefs) || {};
  return {
    vault: Number(p.vaultLockMinutes ?? APP.defaults.vaultLockMinutes),
    app: Number(p.appLockMinutes ?? APP.defaults.appLockMinutes)
  };
}

function check() {
  const idle = Date.now() - lastActivity;
  const p = prefs();
  if (vault.isUnlocked()) {
    const vaultIdle = Date.now() - Math.max(lastActivity, vault.lastVaultUse());
    if (p.vault > 0 && vaultIdle > p.vault * 60000) {
      vault.lock('inactivity');
      if (vaultLockHandler) vaultLockHandler();
    }
  }
  if (!appLocked && p.app > 0 && idle > p.app * 60000) lockApp();
}

export function startSession({ onAppLock, onVaultLock }) {
  appLockHandler = onAppLock;
  vaultLockHandler = onVaultLock;
  lastActivity = Date.now();
  appLocked = false;
  EVENTS.forEach((e) => window.addEventListener(e, bump, { passive: true, capture: true }));
  document.addEventListener('visibilitychange', check);
  clearInterval(timer);
  timer = setInterval(check, 15000);
  // Locked when the page was last left: stay locked until the password is entered.
  if (lockRemembered()) lockApp();
}

export function stopSession() {
  EVENTS.forEach((e) => window.removeEventListener(e, bump, { capture: true }));
  document.removeEventListener('visibilitychange', check);
  clearInterval(timer);
  timer = null;
  appLocked = false;
  // Signing out ends the lock: the next sign-in needs the password anyway.
  clearRememberedLock();
}

export function unlockApp() { appLocked = false; lastActivity = Date.now(); rememberLock(false); }
export const isAppLocked = () => appLocked;
