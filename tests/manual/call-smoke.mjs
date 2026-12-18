/**
 * Manual smoke test: call signaling over sockets (no media - Node has no WebRTC).
 * Run with the dev server up:  node tests/manual/call-smoke.mjs
 */
import { io } from 'socket.io-client';

const BASE = 'http://localhost:3100';
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const once = (socket, event, timeout = 3000) =>
  Promise.race([
    new Promise((resolve) => socket.once(event, resolve)),
    wait(timeout).then(() => null),
  ]);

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

const a = await createUser('CallA');
const b = await createUser('CallB');
const c = await createUser('CallC');
await befriend(a, b);
await befriend(a, c);

const socketA = await connectAs(a);
const socketB = await connectAs(b);
const socketC = await connectAs(c);

// 1. Non-friend invite is rejected (B and C are not friends).
const nonFriendAck = await new Promise((resolve) =>
  socketC.emit('call:invite', { toUserId: b.id }, resolve)
);
console.log(
  'non-friend invite:',
  nonFriendAck.ok ? 'ALLOWED (BAD!)' : `rejected: ${nonFriendAck.error} (expected)`
);

// 2. A invites B.
const inviteReceived = once(socketB, 'call:invite');
const inviteAck = await new Promise((resolve) =>
  socketA.emit('call:invite', { toUserId: b.id, type: 'video' }, resolve)
);
const callId = inviteAck.callId;
const invite = await inviteReceived;
console.log(
  'invite:',
  inviteAck.ok ? `ok, B got call:invite from ${invite?.from?.name}` : `FAILED ${inviteAck.error}`
);

// 3. B rings, A is notified.
const ringing = once(socketA, 'call:ringing');
socketB.emit('call:ringing', { callId });
console.log('ringing relayed:', (await ringing) ? 'yes (expected)' : 'NO (unexpected)');

// 4. C (in another call would be busy) - first check A is busy for C.
const busyAck = await new Promise((resolve) =>
  socketC.emit('call:invite', { toUserId: a.id }, resolve)
);
console.log(
  'busy invite:',
  busyAck.ok ? 'ALLOWED (BAD!)' : `rejected: ${busyAck.error} (expected)`
);

// 5. B accepts.
const acceptReceived = once(socketA, 'call:accept');
socketB.emit('call:accept', { callId });
console.log('accept relayed:', (await acceptReceived) ? 'yes (expected)' : 'NO (unexpected)');

// 6. Offer / answer / ICE relay.
const offerReceived = once(socketB, 'call:offer');
socketA.emit('call:offer', { callId, sdp: { type: 'offer', sdp: 'v=0 fake-offer' } });
const offer = await offerReceived;
console.log(
  'offer relayed:',
  offer?.sdp?.sdp === 'v=0 fake-offer' ? 'yes (expected)' : 'NO (unexpected)'
);

const answerReceived = once(socketA, 'call:answer');
socketB.emit('call:answer', { callId, sdp: { type: 'answer', sdp: 'v=0 fake-answer' } });
console.log('answer relayed:', (await answerReceived) ? 'yes (expected)' : 'NO (unexpected)');

const candidateReceived = once(socketB, 'call:ice-candidate');
socketA.emit('call:ice-candidate', {
  callId,
  candidate: { candidate: 'candidate:1 udp 1 1.2.3.4 5555 typ host' },
});
console.log('ICE relayed:', (await candidateReceived) ? 'yes (expected)' : 'NO (unexpected)');

// In-call chat + reaction relay.
const chatRelay = once(socketB, 'call:chat');
socketA.emit('call:chat', { callId, text: 'hey in call' });
const chatMessage = await chatRelay;
console.log(
  'in-call chat:',
  chatMessage?.text === 'hey in call' ? 'relayed (expected)' : 'NO (unexpected)'
);

const reactionRelay = once(socketB, 'call:reaction');
socketA.emit('call:reaction', { callId, emoji: '🎉' });
const reaction = await reactionRelay;
console.log('reaction:', reaction?.emoji === '🎉' ? 'relayed (expected)' : 'NO (unexpected)');

// 7. Outsider cannot inject signaling into someone else's call.
const outsider = once(socketB, 'call:offer', 1500);
socketC.emit('call:offer', { callId, sdp: { type: 'offer', sdp: 'v=0 evil' } });
console.log('outsider offer:', (await outsider) ? 'DELIVERED (BAD!)' : 'dropped (expected)');

// 8. A ends the call; B is notified; both have a call log.
const endReceived = once(socketB, 'call:end');
socketA.emit('call:end', { callId });
console.log('end relayed:', (await endReceived) ? 'yes (expected)' : 'NO (unexpected)');

await wait(300);
const historyA = await request('/calls', { cookie: a.cookie });
const log = historyA.data.calls[0];
console.log(
  'call log:',
  log
    ? `${log.status}, duration ${log.duration}s, participants ${log.participants.length}`
    : 'MISSING'
);

// The call also appears in the chat history as a call record.
const convs = await request('/conversations', { cookie: a.cookie });
const conv = convs.data.conversations.find((c) => c.otherUser?.id === b.id);
const msgs = conv
  ? await request(`/conversations/${conv.id}/messages`, { cookie: a.cookie })
  : null;
const callMsg = msgs?.data.messages.find((m) => m.type === 'call');
console.log(
  'call record in chat:',
  callMsg ? `${callMsg.call.status}, ${callMsg.call.duration}s (expected)` : 'MISSING'
);

// 9. After the call, A is free again.
const afterAck = await new Promise((resolve) =>
  socketC.emit('call:invite', { toUserId: a.id }, resolve)
);
console.log('invite after end:', afterAck.ok ? 'ok (expected)' : `rejected: ${afterAck.error}`);
// Cancel that new ring so it does not linger.
if (afterAck.ok) socketC.emit('call:cancel', { callId: afterAck.callId });

// 10. If the peer disconnects mid-call, the other side is told to end it.
const invite2 = await new Promise((resolve) =>
  socketA.emit('call:invite', { toUserId: b.id }, resolve)
);
const accept2 = once(socketA, 'call:accept');
socketB.emit('call:accept', { callId: invite2.callId });
await accept2;
const endOnDisconnect = once(socketA, 'call:end');
socketB.close();
const endEvent = await endOnDisconnect;
console.log(
  'end on peer disconnect:',
  endEvent?.reason === 'peer-disconnected' ? 'yes (expected)' : 'NO (unexpected)'
);

socketA.close();
socketB.close();
socketC.close();
process.exit(0);
