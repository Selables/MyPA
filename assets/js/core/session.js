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
  if (!appLocked && p.app > 0 && idle > p.app * 60000) {
    appLocked = true;
    if (vault.isUnlocked()) vault.lock('app-lock');
    if (appLockHandler) appLockHandler();
  }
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
}

export function stopSession() {
  EVENTS.forEach((e) => window.removeEventListener(e, bump, { capture: true }));
  document.removeEventListener('visibilitychange', check);
  clearInterval(timer);
  timer = null;
  appLocked = false;
}

export function unlockApp() { appLocked = false; lastActivity = Date.now(); }
export const isAppLocked = () => appLocked;
