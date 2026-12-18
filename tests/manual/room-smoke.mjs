/**
 * Manual smoke test: mesh room signaling, meeting links with guest join,
 * authorization and capacity. Run with the dev server up:
 *   node tests/manual/room-smoke.mjs
 */
import { io } from 'socket.io-client';

const BASE = 'http://localhost:3100';
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const once = (socket, event, timeout = 3000) =>
  Promise.race([
    new Promise((resolve) => socket.once(event, resolve)),
    wait(timeout).then(() => null),
  ]);
const emitAck = (socket, event, payload) =>
  new Promise((resolve) => socket.emit(event, payload, resolve));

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

async function befriend(x, y) {
  await request('/friends/requests', { method: 'POST', cookie: x.cookie, body: { userId: y.id } });
  const inbox = await request('/friends/requests', { cookie: y.cookie });
  await request(`/friends/requests/${inbox.data.incoming[0].id}/accept`, {
    method: 'POST',
    cookie: y.cookie,
  });
}

async function connectAs(user) {
  const socket = io(BASE, { extraHeaders: { cookie: user.cookie }, reconnection: false });
  await new Promise((resolve, reject) => {
    socket.on('connect', resolve);
    socket.on('connect_error', reject);
  });
  return socket;
}

const a = await createUser('RoomA');
const b = await createUser('RoomB');
const c = await createUser('RoomC');
await befriend(a, b);

const group = (
  await request('/conversations/group', {
    method: 'POST',
    cookie: a.cookie,
    body: { name: 'Room group', participantIds: [b.id] },
  })
).data.conversation;
const convKey = `conversation:${group.id}`;

const socketA = await connectAs(a);
const socketB = await connectAs(b);
const socketC = await connectAs(c);

// 1. Non-members cannot join a conversation room.
const cDenied = await emitAck(socketC, 'room:join', { roomKey: convKey });
console.log(
  'non-member join:',
  cDenied.ok ? 'ALLOWED (BAD!)' : `rejected: ${cDenied.error} (expected)`
);

// 2. A joins, B joins, roster updates.
const aJoin = await emitAck(socketA, 'room:join', { roomKey: convKey });
console.log('A join:', aJoin.ok ? `ok (${aJoin.members.length} member)` : `FAILED ${aJoin.error}`);

const membersUpdate = once(socketA, 'room:members');
const bJoin = await emitAck(socketB, 'room:join', { roomKey: convKey });
const update = await membersUpdate;
console.log(
  'B join:',
  bJoin.ok && update?.members?.length === 2 ? 'ok, roster broadcast (expected)' : 'FAILED'
);

// 3. Targeted SDP relay between room members.
const offerToB = once(socketB, 'room:offer');
socketA.emit('room:offer', {
  roomKey: convKey,
  toUserId: b.id,
  sdp: { type: 'offer', sdp: 'v=0 room-offer' },
});
const offer = await offerToB;
console.log(
  'room offer relayed:',
  offer?.fromUserId === a.id && offer?.sdp?.sdp === 'v=0 room-offer'
    ? 'yes (expected)'
    : 'NO (unexpected)'
);

// 4. Outsiders cannot inject signaling.
const outsider = once(socketB, 'room:offer', 1200);
socketC.emit('room:offer', {
  roomKey: convKey,
  toUserId: b.id,
  sdp: { type: 'offer', sdp: 'evil' },
});
console.log('outsider relay:', (await outsider) ? 'DELIVERED (BAD!)' : 'dropped (expected)');

// 5. Meeting link + guest join.
const created = await request('/meetings', { method: 'POST', cookie: a.cookie });
const roomCode = created.data.meeting.roomCode;
const meetingKey = `meeting:${roomCode}`;

const guest = await request(`/meetings/${roomCode}/join`, {
  method: 'POST',
  body: { guestName: 'Guest User' },
});
console.log('meeting + guest:', roomCode && guest.data.user.id ? 'created (expected)' : 'FAILED');

const socketGuest = await connectAs({ cookie: guest.cookie });
const guestJoin = await emitAck(socketGuest, 'room:join', { roomKey: meetingKey });
console.log('guest join:', guestJoin.ok ? 'ok (expected)' : `FAILED ${guestJoin.error}`);

const aMeetingJoin = await emitAck(socketA, 'room:join', { roomKey: meetingKey });
console.log('host join:', aMeetingJoin.ok ? 'ok (expected)' : `FAILED ${aMeetingJoin.error}`);

const guestOffer = once(socketGuest, 'room:offer');
socketA.emit('room:offer', {
  roomKey: meetingKey,
  toUserId: guest.data.user.id,
  sdp: { type: 'offer', sdp: 'v=0 guest-offer' },
});
console.log(
  'guest signaling:',
  (await guestOffer)?.fromUserId === a.id ? 'relayed (expected)' : 'NO (unexpected)'
);

// 6. Invalid meeting code is rejected.
const badJoin = await emitAck(socketB, 'room:join', { roomKey: 'meeting:doesnotexist' });
console.log(
  'invalid room:',
  badJoin.ok ? 'ALLOWED (BAD!)' : `rejected: ${badJoin.error} (expected)`
);

// 7. Capacity: 2 more guests join (4 total), the 5th is rejected.
const extraSockets = [];
for (let i = 0; i < 2; i += 1) {
  const extra = await request(`/meetings/${roomCode}/join`, {
    method: 'POST',
    body: { guestName: `Guest ${i + 2}` },
  });
  const socket = await connectAs({ cookie: extra.cookie });
  const ack = await emitAck(socket, 'room:join', { roomKey: meetingKey });
  console.log(`extra guest ${i + 2} join:`, ack.ok ? 'ok' : `FAILED ${ack.error}`);
  extraSockets.push(socket);
}

const fifth = await emitAck(socketB, 'room:join', { roomKey: meetingKey });
console.log(
  '5th participant:',
  fifth.ok ? 'ALLOWED (BAD!)' : `rejected: ${fifth.error} (expected)`
);

// 8. Leaving frees a spot.
socketGuest.emit('room:leave', { roomKey: meetingKey });
await wait(300);
const retry = await emitAck(socketB, 'room:join', { roomKey: meetingKey });
console.log('join after leave:', retry.ok ? 'ok (expected)' : `FAILED ${retry.error}`);

for (const socket of [socketA, socketB, socketC, socketGuest, ...extraSockets]) socket.close();
process.exit(0);
