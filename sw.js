// MY P.A. service worker.
//
// It exists to show reminder notifications, to bring the app forward when one is clicked and,
// where the user turned it on, to show birthday alerts while the app is closed. It deliberately
// caches nothing: personal data is never written to a cache, and every visit loads the current
// version of the app.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

const SAFE_HASH = /^#\/[A-Za-z0-9/_?=&%.-]*$/;

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  // "Mark as celebrated" on a birthday alert opens the app at a link that marks it.
  const link = event.action === 'celebrate' && data.celebrate ? data.celebrate : (data.link || '');
  const hash = SAFE_HASH.test(link) ? link : '#/notifications';
  const target = new URL(self.registration.scope + hash).href;
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) {
      if (c.url.startsWith(self.registration.scope)) {
        await c.focus();
        try { await c.navigate(target); } catch { c.postMessage({ type: 'navigate', hash }); }
        return;
      }
    }
    await self.clients.openWindow(target);
  })());
});

// ---------- birthday alerts while the app is closed ----------
// Chrome and Edge wake an installed app now and then (Periodic Background Sync). The page keeps
// the next few days of birthday alerts in IndexedDB ("mypa-bg"/"kv"/"plan") only when the user
// turned this on for the device; it is deleted on sign-out.
function idb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('mypa-bg', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('kv');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
function kv(db, mode, fn) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('kv', mode);
    const r = fn(tx.objectStore('kv'));
    tx.oncomplete = () => resolve(r && r.result);
    tx.onerror = () => reject(tx.error);
  });
}

async function showDueBirthdays() {
  // If MY P.A. is open, its own reminder engine shows alerts on time.
  const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  if (open.some((c) => c.url.startsWith(self.registration.scope))) return;
  const db = await idb();
  try {
    const plan = await kv(db, 'readonly', (s) => s.get('plan'));
    if (!plan || !Array.isArray(plan.alerts)) return;
    const shown = new Set((await kv(db, 'readonly', (s) => s.get('shown'))) || []);
    const now = Date.now();
    for (const a of plan.alerts) {
      // Due within the last day and not shown yet.
      if (!a || a.at > now || a.at < now - 86400000 || shown.has(a.tag)) continue;
      await self.registration.showNotification(String(a.title).slice(0, 200), {
        body: String(a.body).slice(0, 500), tag: a.tag, icon: 'assets/img/icon-192.png', badge: 'assets/img/icon-192.png',
        data: { link: SAFE_HASH.test(a.link) ? a.link : '#/birthdays', celebrate: SAFE_HASH.test(a.celebrate || '') ? a.celebrate : '' },
        actions: [{ action: 'celebrate', title: 'Mark as celebrated' }]
      });
      shown.add(a.tag);
    }
    const keep = new Set(plan.alerts.map((a) => a.tag));
    await kv(db, 'readwrite', (s) => s.put(Array.from(shown).filter((t) => keep.has(t)), 'shown'));
  } finally { db.close(); }
}

self.addEventListener('periodicsync', (event) => {
  if (event.tag === 'mypa-birthdays') event.waitUntil(showDueBirthdays());
});
