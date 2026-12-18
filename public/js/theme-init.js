/**
 * Applies the saved theme before first paint.
 * Loaded as a classic (non-module) script in <head> on every page so there
 * is no flash of the wrong theme. Inline scripts are blocked by CSP.
 */
(function () {
  try {
    var stored = localStorage.getItem('streamify-theme');
    if (stored === 'light' || stored === 'dark') {
      document.documentElement.dataset.theme = stored;
    }
  } catch {
    /* Storage may be unavailable (privacy mode) - fall back to OS theme. */
  }
})();
