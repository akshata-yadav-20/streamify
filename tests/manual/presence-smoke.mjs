/**
 * Manual smoke test: socket authentication + presence broadcast.
 * Run with the dev server up:  node tests/manual/presence-smoke.mjs
 */
import { io } from 'socket.io-client';

const BASE = 'http://localhost:3100';
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function request(path, { method = 'GET', body, cookie } = {}) {
  const res = await fetch(`${BASE}/api${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const payload = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status}: ${payload?.message}`);
  const cookieHeader = (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
  return { data: payload.data, cookie: cookieHeader };
}

async function createUser(tag) {
  const email = `${tag}${Date.now()}${Math.floor(Math.random() * 1000)}@example.com`;
  const reg = await request('/auth/register', {
    method: 'POST',
    body: { email, password: 'password123' },
  });
  await request('/users/me', {
    method: 'PATCH',
    cookie: reg.cookie,
    body: { name: tag, nativeLanguage: 'en', learningLanguage: 'es', isOnboarded: true },
  });
  return { cookie: reg.cookie, id: reg.data.user.id, name: tag };
}

const a = await createUser('PresenceA');
const b = await createUser('PresenceB');

// Make A and B friends.
await request('/friends/requests', { method: 'POST', cookie: a.cookie, body: { userId: b.id } });
const inbox = await request('/friends/requests', { cookie: b.cookie });
await request(`/friends/requests/${inbox.data.incoming[0].id}/accept`, {
  method: 'POST',
  cookie: b.cookie,
});

// 1. Unauthenticated socket must be rejected.
const anon = io(BASE, { reconnection: false });
const anonResult = await new Promise((resolve) => {
  anon.on('connect', () => resolve('connected (BAD)'));
  anon.on('connect_error', (err) => resolve(`rejected: ${err.message} (expected)`));
  setTimeout(() => resolve('timeout'), 5000);
});
console.log('anonymous socket:', anonResult);
anon.close();

// 2. Authenticated A connects.
const socketA = io(BASE, { extraHeaders: { cookie: a.cookie }, reconnection: false });
await new Promise((resolve, reject) => {
  socketA.on('connect', resolve);
  socketA.on('connect_error', reject);
});
console.log('A socket: connected');

// 3. B comes online -> A (friend) gets presence:update.
const onlineEvent = new Promise((resolve) => socketA.once('presence:update', resolve));
const socketB = io(BASE, { extraHeaders: { cookie: b.cookie }, reconnection: false });
await new Promise((resolve, reject) => {
  socketB.on('connect', resolve);
  socketB.on('connect_error', reject);
});
const online = await Promise.race([onlineEvent, wait(5000).then(() => null)]);
console.log('A saw B online:', JSON.stringify(online));

// 4. B goes offline -> A gets presence:update with online: false.
const offlineEvent = new Promise((resolve) => socketA.once('presence:update', resolve));
socketB.close();
const offline = await Promise.race([offlineEvent, wait(5000).then(() => null)]);
console.log('A saw B offline:', JSON.stringify(offline));

socketA.close();
process.exit(0);
