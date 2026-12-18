import { AUTH_COOKIE, verifyToken } from '../utils/token.js';
import { User } from '../models/User.js';

/** Parse a raw Cookie header into a plain object. */
export function parseCookies(header = '') {
  const cookies = {};
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key) cookies[key] = decodeURIComponent(value);
  }
  return cookies;
}

/**
 * Authenticate the socket handshake with the same httpOnly JWT cookie as REST.
 * Unauthenticated sockets are rejected. `socket.user` is trusted by every
 * event handler - client-sent user ids never are.
 */
export async function socketAuth(socket, next) {
  try {
    const cookies = parseCookies(socket.handshake.headers.cookie);
    const token = cookies[AUTH_COOKIE];
    if (!token) return next(new Error('unauthorized'));

    const payload = verifyToken(token);
    const user = await User.findById(payload.sub).select('name avatarUrl');
    if (!user) return next(new Error('unauthorized'));

    socket.user = { id: user._id.toString(), name: user.name, avatarUrl: user.avatarUrl };
    next();
  } catch {
    next(new Error('unauthorized'));
  }
}
