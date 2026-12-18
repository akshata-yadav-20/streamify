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
