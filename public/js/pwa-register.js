/**
 * Registers the service worker (static-asset cache only).
 * Classic script so it can be dropped into any page without a bundler.
 *
 * In local development the worker is disabled: it caches JS/CSS and would
 * keep serving stale code while the app is being edited. Any worker left
 * over from an earlier session is unregistered and its caches cleared.
 */
(function () {
  if (!('serviceWorker' in navigator)) return;

  var isLocal =
    location.hostname === 'localhost' ||
    location.hostname === '127.0.0.1' ||
    location.protocol === 'file:';

  if (isLocal) {
    navigator.serviceWorker.getRegistrations().then(function (registrations) {
      registrations.forEach(function (registration) {
        registration.unregister();
      });
    });
    if (window.caches) {
      caches.keys().then(function (keys) {
        keys.forEach(function (key) {
          caches.delete(key);
        });
      });
    }
    return;
  }

  window.addEventListener('load', function () {
    navigator.serviceWorker.register('/sw.js').catch(function () {
      /* PWA support is optional - never break the app for it. */
    });
  });
})();
