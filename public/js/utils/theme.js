/** Theme handling shared by every page. */

const KEY = 'streamify-theme';

/** @param {'light'|'dark'|'system'} theme */
export function applyTheme(theme) {
  if (theme === 'light' || theme === 'dark') {
    document.documentElement.dataset.theme = theme;
  } else {
    delete document.documentElement.dataset.theme; // follow the OS
  }
  try {
    localStorage.setItem(KEY, theme);
  } catch {
    /* storage unavailable - theme just won't persist */
  }
}

export function savedTheme() {
  try {
    const value = localStorage.getItem(KEY);
    if (value === 'light' || value === 'dark' || value === 'system') return value;
  } catch {
    /* ignore */
  }
  return 'system';
}

/** The theme actually shown right now. */
export function effectiveTheme() {
  const saved = savedTheme();
  if (saved !== 'system') return saved;
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

/**
 * Wire a button to toggle light/dark, updating its label and the page.
 * @param {HTMLButtonElement} button
 * @param {(theme: 'light'|'dark') => void} [onChange]
 */
export function initThemeToggle(button, onChange) {
  const render = () => {
    const next = effectiveTheme() === 'dark' ? 'light' : 'dark';
    button.textContent = next === 'dark' ? '🌙 Dark' : '☀️ Light';
    button.setAttribute('aria-label', `Switch to ${next} theme`);
  };

  button.addEventListener('click', () => {
    const next = effectiveTheme() === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    render();
    onChange?.(next);
  });

  render();
}
