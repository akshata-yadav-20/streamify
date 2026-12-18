import { AUTH_COOKIE, verifyToken } from '../utils/token.js';
import { User } from '../models/User.js';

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
