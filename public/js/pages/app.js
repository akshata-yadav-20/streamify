import { api } from '../api.js';
import { requireSession } from '../auth.js';
import { store } from '../store.js';
import { connectSocket } from '../socket.js';
import { mount as mountSidebar, unmount as unmountSidebar } from '../ui/sidebar.js';
import { mount as mountChat, unmount as unmountChat } from '../ui/chat.js';
import { mount as mountCallView, unmount as unmountCallView } from '../ui/callView.js';
import { initCallController } from '../webrtc/call.js';
import { mount as mountRoomView, unmount as unmountRoomView } from '../ui/roomView.js';
import { initRoomController } from '../webrtc/room.js';
import { toast } from '../ui/toast.js';
import { el, initials } from '../utils/dom.js';
import { initThemeToggle } from '../utils/theme.js';
import {
  notificationsSupported,
  notificationPermission,
  requestNotificationPermission,
} from '../notifications.js';

const nameEl = document.getElementById('user-name');
const avatarEl = document.getElementById('user-avatar');
const logoutButton = document.getElementById('logout-button');

function renderUserChip(user) {
  nameEl.textContent = user.name;
  avatarEl.replaceChildren();
  if (user.avatarUrl) avatarEl.append(el('img', { src: user.avatarUrl, alt: '' }));
  else avatarEl.textContent = initials(user.name);
}

function wireNotifications() {
  const button = document.getElementById('notifications-toggle');
  if (!button) return;

  if (!notificationsSupported()) {
    button.hidden = true;
    return;
  }

  const render = () => {
    const granted = notificationPermission() === 'granted';
    button.textContent = granted ? '🔔' : '🔕';
    button.setAttribute('aria-label', granted ? 'Notifications enabled' : 'Enable notifications');
  };

  render();
  button.addEventListener('click', async () => {
    const permission = await requestNotificationPermission();
    render();
    if (permission === 'granted') toast('Notifications enabled', { type: 'success' });
    else if (permission === 'denied') {
      toast('Notifications are blocked in the browser settings', { type: 'error' });
    }
  });
}

async function init() {
  const user = await requireSession();
  if (!user) return;

  store.subscribe('user', renderUserChip);
  store.set('user', user);

  initThemeToggle(document.getElementById('theme-toggle'), (theme) => {
    api.patch('/users/me', { theme }).catch(() => {
      /* Non-critical: the choice is still applied locally. */
    });
    const current = store.get('user');
    if (current) store.set('user', { ...current, theme });
  });

  window.addEventListener('offline', () => toast('You are offline', { type: 'error' }));
  window.addEventListener('online', () => toast('Back online', { type: 'success' }));

  wireNotifications();

  connectSocket();

  mountSidebar(document.getElementById('sidebar'));
  mountChat(document.getElementById('app-main'), { currentUser: user });
  mountCallView(document.getElementById('call-root'));
  initCallController();
  mountRoomView(document.getElementById('room-root'));
  initRoomController();

  logoutButton.addEventListener('click', async () => {
    logoutButton.disabled = true;
    try {
      unmountChat();
      unmountSidebar();
      unmountCallView();
      unmountRoomView();
      await api.post('/auth/logout');
      location.replace('/login.html');
    } catch {
      toast('Could not log out - try again', { type: 'error' });
      logoutButton.disabled = false;
    }
  });
}

init().catch(() => toast('Could not load the app', { type: 'error' }));
