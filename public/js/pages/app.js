import { api } from '../api.js';
import { requireSession } from '../auth.js';
import { store } from '../store.js';
import { toast } from '../ui/toast.js';
import { initials } from '../utils/dom.js';
import { initThemeToggle } from '../utils/theme.js';

const nameEl = document.getElementById('user-name');
const avatarEl = document.getElementById('user-avatar');
const logoutButton = document.getElementById('logout-button');

async function init() {
  const user = await requireSession();
  if (!user) return;

  // Subscribe first, then publish: the header renders from the store.
  store.subscribe('user', (current) => {
    nameEl.textContent = current.name;
    avatarEl.textContent = initials(current.name);
    document.getElementById('welcome-name').textContent = current.name.split(' ')[0];
  });
  store.set('user', user);

  initThemeToggle(document.getElementById('theme-toggle'));

  logoutButton.addEventListener('click', async () => {
    logoutButton.disabled = true;
    try {
      await api.post('/auth/logout');
      location.replace('/login.html');
    } catch {
      toast('Could not log out - try again', { type: 'error' });
      logoutButton.disabled = false;
    }
  });

  document.getElementById('loading-state').hidden = true;
  document.getElementById('app-content').hidden = false;
}

init().catch(() => toast('Could not load the app', { type: 'error' }));
