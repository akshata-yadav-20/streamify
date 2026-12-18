/** Browser notifications for messages and incoming calls. */

export function notificationsSupported() {
  return 'Notification' in window;
}

export function notificationPermission() {
  return notificationsSupported() ? Notification.permission : 'unsupported';
}

export async function requestNotificationPermission() {
  if (!notificationsSupported()) return 'unsupported';
  if (Notification.permission !== 'default') return Notification.permission;
  return Notification.requestPermission();
}

/**
 * Show a notification, but only while the tab is hidden - the user does not
 * need a popup for something they are looking at.
 * @param {string} title
 * @param {{ body?: string, tag?: string, onClick?: () => void }} [options]
 */
export function notify(title, { body = '', tag, onClick } = {}) {
  if (!notificationsSupported() || Notification.permission !== 'granted') return null;
  if (!document.hidden) return null;

  const notification = new Notification(title, {
    body,
    tag,
    icon: '/assets/favicon.svg',
    badge: '/assets/favicon.svg',
  });

  notification.onclick = () => {
    window.focus();
    onClick?.();
    notification.close();
  };

  return notification;
}
