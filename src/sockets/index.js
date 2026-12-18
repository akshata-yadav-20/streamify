/**
 * Socket.io bootstrap.
 * Namespaces/handlers are added in later phases:
 * - Phase 2: auth middleware + presence
 * - Phase 3: chat events
 * - Phase 4: call signaling
 */
export function initSockets(io) {
  io.on('connection', (socket) => {
    console.log(`[socket] connected ${socket.id}`);
    socket.on('disconnect', () => {
      console.log(`[socket] disconnected ${socket.id}`);
    });
  });
}
