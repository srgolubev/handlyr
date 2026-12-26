// Shows notifications of the admin, also while it's closed. Nothing is cached here.

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

const pages = async () => (await self.clients.matchAll({ type: 'window', includeUncontrolled: true }))
  .filter((c) => new URL(c.url).pathname.startsWith('/admin'));

self.addEventListener('push', (event) => {
  const { title, body, tag, url, unread } = event.data.json();
  event.waitUntil(Promise.all([
    // One notification per chat: a newer one replaces it, with a sound again.
    self.registration.showNotification(title, { body, tag, renotify: true, icon: '/favicon/android-chrome-192x192.png', data: { url } }),
    Promise.resolve(unread ? self.navigator.setAppBadge?.(unread) : self.navigator.clearAppBadge?.()).catch(() => {}),
    // An open list shows the message at once.
    pages().then((list) => list.forEach((c) => c.postMessage({ fresh: true }))),
  ]));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data.url, self.location.origin).href;
  event.waitUntil((async () => {
    const [page] = await pages();
    if (!page) return self.clients.openWindow(url);
    // The page opens the chat by itself, so a half-written reply isn't lost.
    page.postMessage({ open: url });
    await page.focus();
  })());
});
