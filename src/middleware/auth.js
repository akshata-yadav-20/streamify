import { AUTH_COOKIE, verifyToken } from '../utils/token.js';
import { User } from '../models/User.js';

/**
 * Like requireAuth, but never rejects: if a valid session exists it is loaded
 * into `req.user`, otherwise the request continues anonymously.
 */
export async function optionalAuth(req, _res, next) {
  try {
    const token = req.cookies?.[AUTH_COOKIE];
    if (token) {
      const payload = verifyToken(token);
      req.user = await User.findById(payload.sub);
    }
  } catch {
    /* Invalid session on an optional route - continue as anonymous. */
  }
  next();
}

/**
 * Require a valid session cookie. Loads the user into `req.user`.
 * The user id always comes from the signed JWT - never from client input.
 */
export async function requireAuth(req, res, next) {
  try {
    const token = req.cookies?.[AUTH_COOKIE];
    if (!token) {
      return res.status(401).json({ success: false, message: 'Not authenticated' });
    }

    const payload = verifyToken(token);
    const user = await User.findById(payload.sub);
    if (!user) {
      return res.status(401).json({ success: false, message: 'Session no longer valid' });
    }

    req.user = user;
    next();
  } catch {
    return res.status(401).json({ success: false, message: 'Session expired or invalid' });
  }
}
