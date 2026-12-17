// MY P.A. service worker.
//
// It exists only to show reminder notifications and to bring the app forward when one is
// clicked. It deliberately caches nothing: personal data is never written to a cache, and
// every visit loads the current version of the app.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const link = (event.notification.data && event.notification.data.link) || '';
  const hash = /^#\/[A-Za-z0-9/_?=&%.-]*$/.test(link) ? link : '#/notifications';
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
