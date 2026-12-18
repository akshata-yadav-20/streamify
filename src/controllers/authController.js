import { User } from '../models/User.js';
import { signToken, authCookieOptions, AUTH_COOKIE } from '../utils/token.js';
import { hashPassword, verifyPassword } from '../utils/passwords.js';
import { httpError } from '../utils/asyncHandler.js';

/** POST /api/auth/register */
export async function register(req, res) {
  const { email, password } = req.body;

  const existing = await User.findOne({ email: email.toLowerCase() });
  if (existing) throw httpError(409, 'An account with this email already exists');

  const name = email.split('@')[0].slice(0, 40);
  const passwordHash = await hashPassword(password);

  let user;
  try {
    user = await User.create({ name, email, passwordHash });
  } catch (err) {
    // Unique index race: two registrations with the same email at once.
    if (err?.code === 11000) throw httpError(409, 'An account with this email already exists');
    throw err;
  }

  res.cookie(AUTH_COOKIE, signToken(user._id), authCookieOptions());
  res.status(201).json({ success: true, data: { user: user.toPublicJSON() } });
}

/** POST /api/auth/login */
export async function login(req, res) {
  const { email, password } = req.body;

  const user = await User.findOne({ email: email.toLowerCase() }).select('+passwordHash');
  // Same message for unknown email and wrong password - no account probing.
  if (!user || !(await verifyPassword(password, user.passwordHash))) {
    throw httpError(401, 'Invalid email or password');
  }

  user.lastSeen = new Date();
  await user.save();

  res.cookie(AUTH_COOKIE, signToken(user._id), authCookieOptions());
  res.json({ success: true, data: { user: user.toPublicJSON() } });
}

/** POST /api/auth/logout */
export async function logout(_req, res) {
  res.clearCookie(AUTH_COOKIE, { ...authCookieOptions(), maxAge: undefined });
  res.json({ success: true, data: { message: 'Logged out' } });
}

/** GET /api/auth/me */
export async function me(req, res) {
  res.json({ success: true, data: { user: req.user.toPublicJSON() } });
}
