import { setIO } from './io.js';
import { socketAuth } from './auth.js';
import { initPresence } from './presence.js';
import { initChat } from './chat.js';
import { initCall } from './call.js';
import { initRoomCall } from './roomCall.js';

/**
 * Socket.io bootstrap.
 * - Handshake is authenticated with the httpOnly JWT cookie (socketAuth).
 * - Every authenticated socket joins its personal room `user:<id>` and
 *   participates in presence tracking.
 * - Chat and call signaling are wired per connection.
 */
export function initSockets(io) {
  setIO(io);

  io.use(socketAuth);

  io.on('connection', (socket) => {
    initPresence(io, socket);
    initChat(io, socket);
    initCall(io, socket);
    initRoomCall(io, socket);
  });
}
