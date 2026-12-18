/**
 * Socket.io client singleton.
 * The client library itself is served by our own server at
 * /socket.io/socket.io.js (loaded as a classic script), so `io` is global.
 */

let socket = null;

export function connectSocket() {
  if (!socket) {
    socket = window.io({ withCredentials: true });
  }
  return socket;
}

export function getSocket() {
  return socket;
}

/**
 * Wait until the socket is connected (connects on demand).
 * @returns {Promise<import('socket.io-client').Socket>}
 */
export function whenConnected(timeoutMs = 8000) {
  const s = connectSocket();
  if (s.connected) return Promise.resolve(s);

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Connection timed out')), timeoutMs);
    s.once('connect', () => {
      clearTimeout(timer);
      resolve(s);
    });
    s.once('connect_error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}
