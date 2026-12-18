import { api } from '../api.js';
import { requireSession } from '../auth.js';
import { store } from '../store.js';
import { connectSocket } from '../socket.js';
import { mount as mountSidebar, unmount as unmountSidebar } from '../ui/sidebar.js';
import { mount as mountChat, unmount as unmountChat } from '../ui/chat.js';
import { toast } from '../ui/toast.js';
import { initials } from '../utils/dom.js';
import { initThemeToggle } from '../utils/theme.js';

const nameEl = document.getElementById('user-name');
const avatarEl = document.getElementById('user-avatar');
const logoutButton = document.getElementById('logout-button');

async function init() {
  const user = await requireSession();
  if (!user) return;

  store.subscribe('user', (current) => {
    nameEl.textContent = current.name;
    avatarEl.textContent = initials(current.name);
  });
  store.set('user', user);

  initThemeToggle(document.getElementById('theme-toggle'));
  connectSocket();

  mountSidebar(document.getElementById('sidebar'));
  mountChat(document.getElementById('app-main'), { currentUser: user });

  logoutButton.addEventListener('click', async () => {
    logoutButton.disabled = true;
    try {
      unmountChat();
      unmountSidebar();
      await api.post('/auth/logout');
      location.replace('/login.html');
    } catch {
      toast('Could not log out - try again', { type: 'error' });
      logoutButton.disabled = false;
    }
  });
}

init().catch(() => toast('Could not load the app', { type: 'error' }));
