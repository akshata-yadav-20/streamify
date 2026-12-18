import jwt from 'jsonwebtoken';
import { env, isProduction } from '../config/env.js';

export const AUTH_COOKIE = 'streamify_token';
const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export function signToken(userId) {
  return jwt.sign({ sub: String(userId) }, env.jwtSecret, { expiresIn: '7d' });
}

/** @returns {{ sub: string, iat: number, exp: number }} */
export function verifyToken(token) {
  return jwt.verify(token, env.jwtSecret);
}

/** Cookie flags: httpOnly, SameSite=Lax, Secure in production. */
export function authCookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: isProduction,
    maxAge: TOKEN_TTL_MS,
    path: '/',
  };
}
