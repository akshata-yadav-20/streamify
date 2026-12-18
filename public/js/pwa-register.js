/**
 * Registers the service worker (static-asset cache only).
 * Classic script so it can be dropped into any page without a bundler.
 */
(function () {
  if (!('serviceWorker' in navigator)) return;
  window.addEventListener('load', function () {
    navigator.serviceWorker.register('/sw.js').catch(function () {
      /* PWA support is optional - never break the app for it. */
    });
  });
})();
