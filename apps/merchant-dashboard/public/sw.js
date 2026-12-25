/**
 * LeMekina merchant push service worker.
 *
 * Scope is deliberately minimal: push display and notification click
 * navigation only. No fetch caching exists here, so no cache behavior of
 * any asset or API traffic changes. Payload content is server-generated,
 * fixed, and minimal; the click handler only navigates to same-origin
 * relative paths.
 */

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  if (!event.data) return;
  let payload;
  try {
    payload = event.data.json();
  } catch {
    return;
  }
  if (!payload || typeof payload !== 'object') return;
  const title =
    typeof payload.title === 'string' && payload.title.length > 0 ? payload.title : 'LeMekina';
  const body = typeof payload.body === 'string' ? payload.body : '';
  const data = payload.data && typeof payload.data === 'object' ? payload.data : {};
  const url =
    typeof data.url === 'string' && data.url.startsWith('/') ? data.url : '/notifications';
  const stage = typeof data.stage === 'string' ? data.stage : 'initial';

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      tag: `lemekina-order-${stage}-${url}`,
      renotify: stage === 'escalation',
      data: { url },
      icon: '/icons/pwa-192.png',
      badge: '/icons/pwa-192.png',
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url =
    event.notification.data && typeof event.notification.data.url === 'string'
      ? event.notification.data.url
      : '/notifications';
  if (!url.startsWith('/')) return;

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) {
          client.navigate(url);
          return client.focus();
        }
      }
      return self.clients.openWindow(url);
    }),
  );
});
