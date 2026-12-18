/**
 * Minimal pub/sub state store.
 * UI modules subscribe to the keys they care about and update the DOM
 * surgically instead of re-rendering whole screens.
 */

const state = new Map();
const subscribers = new Map();

export const store = {
  get(key) {
    return state.get(key);
  },

  set(key, value) {
    state.set(key, value);
    const listeners = subscribers.get(key);
    if (listeners) for (const fn of listeners) fn(value);
  },

  /**
   * @param {string} key
   * @param {(value: unknown) => void} fn
   * @returns {() => void} unsubscribe
   */
  subscribe(key, fn) {
    if (!subscribers.has(key)) subscribers.set(key, new Set());
    subscribers.get(key).add(fn);
    return () => subscribers.get(key)?.delete(fn);
  },
};
