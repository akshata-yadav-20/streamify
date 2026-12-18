/** Client-side session guards shared by all pages. */
import { api } from './api.js';

/** @returns {Promise<object|null>} the signed-in user, or null when unauthenticated */
export async function fetchMe() {
  try {
    const data = await api.get('/auth/me');
    return data.user;
  } catch (error) {
    if (error.status === 401) return null;
    throw error;
  }
}

/**
 * Guard a page that requires a session.
 * Unauthenticated users go to login; users who haven't finished onboarding
 * are sent to the onboarding flow (except when they are already there).
 */
export async function requireSession({ redirectTo = '/login.html' } = {}) {
  const user = await fetchMe();
  if (!user) {
    location.replace(redirectTo);
    return null;
  }
  if (!user.isOnboarded && !location.pathname.endsWith('/onboarding.html')) {
    location.replace('/onboarding.html');
    return null;
  }
  return user;
}

/** For login/register: bounce users who already have a session. */
export async function redirectIfAuthed() {
  const user = await fetchMe();
  if (user) location.replace(user.isOnboarded ? '/app.html' : '/onboarding.html');
  return user;
}
