import { setIO } from './io.js';
import { socketAuth } from './auth.js';
import { initPresence } from './presence.js';

/**
 * Socket.io bootstrap.
 * - Handshake is authenticated with the httpOnly JWT cookie (socketAuth).
 * - Every authenticated socket joins its personal room `user:<id>` and
 *   participates in presence tracking.
 * Phase 3 adds chat handlers, Phase 4 call signaling.
 */
export function initSockets(io) {
  setIO(io);

  io.use(socketAuth);

  io.on('connection', (socket) => {
    initPresence(io, socket);
  });
}
