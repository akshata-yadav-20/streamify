/**
 * Shared Socket.io server instance.
 * Controllers may emit realtime events via getIO() without importing
 * the socket bootstrap (avoids circular imports).
 */
let ioInstance = null;

export function setIO(io) {
  ioInstance = io;
}

export function getIO() {
  return ioInstance;
}
