import { el } from '../utils/dom.js';

/**
 * Toast notifications.
 * Rendered into an aria-live region so screen readers announce them.
 */

let region = null;

function ensureRegion() {
  if (region?.isConnected) return region;
  region = document.getElementById('toast-region');
  if (!region) {
    region = el('div', {
      id: 'toast-region',
      class: 'toast-region',
      role: 'status',
      'aria-live': 'polite',
    });
    document.body.append(region);
  }
  return region;
}

/**
 * @param {string} message
 * @param {{ type?: 'info'|'success'|'error', timeout?: number }} [options]
 */
export function toast(message, { type = 'info', timeout = 4200 } = {}) {
  const host = ensureRegion();
  const item = el(
    'div',
    { class: `toast toast--${type}` },
    el('span', { class: 'toast__message' }, message),
    el(
      'button',
      { class: 'toast__close', type: 'button', 'aria-label': 'Dismiss notification' },
      '×'
    )
  );

  const dismiss = () => {
    item.classList.add('toast--leaving');
    item.addEventListener('animationend', () => item.remove(), { once: true });
    // Fallback in case animations are disabled (prefers-reduced-motion).
    setTimeout(() => item.remove(), 400);
  };

  item.querySelector('.toast__close').addEventListener('click', dismiss);
  host.append(item);
  if (timeout > 0) setTimeout(dismiss, timeout);

  return dismiss;
}
