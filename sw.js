/* Noor Prayer — service worker: offline app shell + notifications + push. */

const VERSION = 'noor-v3';
const SHELL = [
  './',
  'index.html',
  'css/styles.css',
  'js/app.js',
  'js/prayer.js',
  'js/qibla.js',
  'js/locations.js',
  'js/i18n.js',
  'js/audio.js',
  'js/notify.js',
  'js/push.js',
  'assets/fonts/fonts.css',
  'manifest.webmanifest',
  'icons/icon-192.png',
  'icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(VERSION)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== VERSION).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return; // never cache the push API

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          caches.open(VERSION).then((cache) => cache.put('index.html', copy));
          return response;
        })
        .catch(() => caches.match('index.html').then((cached) => cached || caches.match('./'))),
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) {
        fetch(request)
          .then((response) => {
            if (response && response.status === 200) {
              caches.open(VERSION).then((cache) => cache.put(request, response.clone()));
            }
          })
          .catch(() => {});
        return cached;
      }
      return fetch(request)
        .then((response) => {
          if (response && response.status === 200) {
            const copy = response.clone();
            caches.open(VERSION).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => cached);
    }),
  );
});

/* ------------------------------------------------------------------ */
/* Push notifications (work even when the app is closed)               */
/* ------------------------------------------------------------------ */

self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { title: 'Noor Prayer', body: event.data ? event.data.text() : '' };
  }

  const title = payload.title || 'Noor Prayer';
  const arabic = payload.lang === 'ar';
  const options = {
    body: payload.body || '',
    tag: payload.tag || 'noor-push',
    renotify: true,
    icon: 'icons/icon-192.png',
    badge: 'icons/icon-192.png',
    dir: arabic ? 'rtl' : 'ltr',
    lang: payload.lang || 'en',
    silent: Boolean(payload.silent),
    vibrate: payload.silent ? [0] : [180, 90, 180],
    requireInteraction: payload.kind === 'prayer',
    data: { url: './', prayer: payload.prayer || null, kind: payload.kind || 'prayer' },
  };

  event.waitUntil(
    (async () => {
      let shown = true;
      try {
        await self.registration.showNotification(title, options);
      } catch {
        // Some platforms refuse notifications for headless/embedded browsers.
        shown = false;
      }
      // Let any open window know a prayer arrived (keeps the UI in step).
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of windows) {
        client.postMessage({
          type: 'noor-push-received',
          tag: options.tag,
          prayer: payload.prayer || null,
          kind: payload.kind || 'prayer',
          shown,
        });
      }
    })(),
  );
});

/**
 * The push service may rotate a subscription. Ask the app to re-register so the
 * schedule keeps flowing, and drop the stale endpoint meanwhile.
 */
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) client.postMessage({ type: 'noor-push-resubscribe' });
      return undefined;
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = event.notification.data?.url || './';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          client.postMessage({ type: 'noor-open', data: event.notification.data || {} });
          return client.focus();
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(target);
      return undefined;
    }),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'skip-waiting') self.skipWaiting();
});
