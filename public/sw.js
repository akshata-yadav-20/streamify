/*
 * Streamify service worker - static assets only.
 * API responses, sockets and HTML are never cached, so the app data
 * stays fresh; CSS/JS/images are cache-first with network fallback.
 */
const CACHE = 'streamify-static-v1';
const STATIC_ASSETS = [
  '/css/themes.css',
  '/css/base.css',
  '/css/components.css',
  '/css/layout.css',
  '/css/chat.css',
  '/css/call.css',
  '/js/theme-init.js',
  '/assets/favicon.svg',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(STATIC_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api') || url.pathname.startsWith('/socket.io')) return;
  if (!/\.(css|js|svg|png|jpe?g|webp|gif|ico|woff2?)$/.test(url.pathname)) return;

  event.respondWith(
    caches.match(request).then(
      (cached) =>
        cached ??
        fetch(request).then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        })
    )
  );
});
