// Keeping an open window on the current release.
//
// MY P.A. has no build step, so its files keep the same names from one release to the next.
// Browsers keep a downloaded file for up to 10 minutes (GitHub Pages sends max-age=600), and a
// page keeps the modules it has loaded until it reloads. After a release, a window that stays open
// can therefore keep running old code, or mix old and new files. This module notices a newer
// release and reloads cleanly, downloading every file again. It never reloads on its own: the user
// chooses when, so nothing they are typing is lost.
import { APP } from '../config.js';
import { html, mount } from './utils.js';
import { icon } from './icons.js';

const CONFIG_URL = new URL('../config.js', import.meta.url).href;
const CHECK_EVERY = 10 * 60 * 1000;
let lastCheck = 0;
let newest = null;

// Keep the list of loaded files complete for reloadFresh() (the default list holds 250 entries).
try { performance.setResourceTimingBufferSize(2000); } catch { /* not supported */ }

/** Compares dotted version numbers: 1 if a is newer than b, -1 if older, 0 if the same. */
export function compareVersions(a, b) {
  const pa = String(a).split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b).split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

/** Reads the version number out of the text of config.js; null if there is none. */
export function versionIn(text) {
  const m = /\bversion:\s*'(\d+(?:\.\d+){0,3})'/.exec(String(text || ''));
  return m ? m[1] : null;
}

/** The release currently published, or null when it can't be read (offline, for example). */
export async function deployedVersion() {
  try {
    const res = await fetch(CONFIG_URL, { cache: 'no-store' });
    return res.ok ? versionIn(await res.text()) : null;
  } catch { return null; }
}

/**
 * The newer published version, or null when this window runs the latest one. Checks at most once
 * every 10 minutes unless `force` is set.
 */
export async function checkForUpdate({ force = false } = {}) {
  if (!force && Date.now() - lastCheck < CHECK_EVERY) return newest;
  lastCheck = Date.now();
  const v = await deployedVersion();
  newest = v && compareVersions(v, APP.version) > 0 ? v : null;
  return newest;
}

/** Downloads every script and stylesheet this window uses again, bypassing the cache, then reloads. */
export async function reloadFresh() {
  const urls = new Set([CONFIG_URL]);
  for (const e of performance.getEntriesByType('resource')) {
    const u = e.name.split('#')[0];
    if (u.startsWith(location.origin + '/') && /\.(js|css)(\?|$)/.test(u)) urls.add(u);
  }
  await Promise.race([
    Promise.allSettled(Array.from(urls).map((u) => fetch(u, { cache: 'reload' }))),
    new Promise((r) => setTimeout(r, 8000))
  ]);
  location.reload();
}

function showUpdateBar(version) {
  if (document.querySelector('.update-bar')) return;
  const bar = document.createElement('div');
  bar.className = 'update-bar';
  bar.setAttribute('role', 'status');
  mount(bar, html`${icon('refresh')}<span class="grow">A new version of MY P.A. (${version}) is ready.</span>
    <button type="button" class="btn btn-sm btn-primary" data-update-reload>Reload</button>
    <button type="button" class="icon-btn sm" data-update-later aria-label="Not now" title="Not now">${icon('x')}</button>`);
  bar.querySelector('[data-update-reload]').addEventListener('click', (e) => { e.currentTarget.disabled = true; reloadFresh(); });
  bar.querySelector('[data-update-later]').addEventListener('click', () => bar.remove());
  document.body.appendChild(bar);
}

/** Checks for a new release when the window comes back into view and every 10 minutes. */
export function watchForUpdates() {
  const check = async () => {
    if (document.visibilityState !== 'visible') return;
    const v = await checkForUpdate();
    if (v) showUpdateBar(v);
  };
  document.addEventListener('visibilitychange', check);
  setInterval(check, CHECK_EVERY + 1000);
  // A window that just opened may also have started from files the browser had kept.
  setTimeout(check, 15000);
}
