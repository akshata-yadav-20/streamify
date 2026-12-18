/**
 * Manual smoke test: chat over sockets (send, deliver, read, typing, authz).
 * Run with the dev server up:  node tests/manual/chat-smoke.mjs
 */
import { io } from 'socket.io-client';

const BASE = 'http://localhost:3100';
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const once = (socket, event, timeout = 5000) =>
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

async function connectAs(user) {
  const socket = io(BASE, { extraHeaders: { cookie: user.cookie }, reconnection: false });
  await new Promise((resolve, reject) => {
    socket.on('connect', resolve);
    socket.on('connect_error', reject);
  });
  return socket;
}

const a = await createUser('ChatA');
const b = await createUser('ChatB');
const c = await createUser('ChatC');

// A and B become friends.
await request('/friends/requests', { method: 'POST', cookie: a.cookie, body: { userId: b.id } });
const inbox = await request('/friends/requests', { cookie: b.cookie });
await request(`/friends/requests/${inbox.data.incoming[0].id}/accept`, {
  method: 'POST',
  cookie: b.cookie,
});

// A opens (creates) the direct conversation.
const { conversation } = (
  await request('/conversations', { method: 'POST', cookie: a.cookie, body: { userId: b.id } })
).data;

const socketA = await connectAs(a);
const socketB = await connectAs(b);
const socketC = await connectAs(c);

// 1. Typing relay A -> B.
const typingEvent = once(socketB, 'typing:start');
socketA.emit('typing:start', { conversationId: conversation.id });
const typing = await typingEvent;
console.log('typing relayed:', typing ? 'yes (expected)' : 'NO (unexpected)');

// 2. A sends a message; B is online so A should get message:delivered.
const deliveredEvent = once(socketA, 'message:delivered');
const newEvent = once(socketB, 'message:new');
const ack = await new Promise((resolve) =>
  socketA.emit('message:send', { conversationId: conversation.id, text: 'hello B' }, resolve)
);
console.log('send ack:', ack.ok ? 'ok (expected)' : `FAILED: ${ack.error}`);
const delivered = await deliveredEvent;
console.log('delivered receipt:', delivered ? JSON.stringify(delivered.by) : 'NONE (unexpected)');
const received = await newEvent;
console.log('B received:', received ? `"${received.text}"` : 'NOTHING (unexpected)');

// 3. B reads; A gets message:read.
const readEvent = once(socketA, 'message:read');
socketB.emit('message:read', { conversationId: conversation.id });
const read = await readEvent;
console.log('read receipt:', read ? `by ${read.by}` : 'NONE (unexpected)');

// 4. History via REST.
const history = await request(`/conversations/${conversation.id}/messages`, { cookie: b.cookie });
console.log(
  'history:',
  history.data.messages.length,
  'message(s), hasMore =',
  history.data.hasMore
);

// 4b. Pagination: add 10 messages, then page with limit=5.
for (let i = 0; i < 10; i += 1) {
  await new Promise((resolve) =>
    socketA.emit('message:send', { conversationId: conversation.id, text: `bulk ${i}` }, resolve)
  );
}
const page1 = await request(`/conversations/${conversation.id}/messages?limit=5`, {
  cookie: b.cookie,
});
const page2 = await request(
  `/conversations/${conversation.id}/messages?limit=5&before=${page1.data.nextCursor}`,
  { cookie: b.cookie }
);
const page3 = await request(
  `/conversations/${conversation.id}/messages?limit=5&before=${page2.data.nextCursor}`,
  { cookie: b.cookie }
);
console.log(
  'pagination:',
  [page1, page2, page3]
    .map((p) => `${p.data.messages.length} msgs/hasMore=${p.data.hasMore}`)
    .join(' | '),
  '(expected 5/true | 5/true | 1/false)'
);
const ids = [...page3.data.messages, ...page2.data.messages, ...page1.data.messages].map(
  (m) => m.id
);
console.log(
  'no duplicate messages across pages:',
  new Set(ids).size === ids.length,
  '(expected true)'
);

// 5. Authorization: C is not a participant - sending must fail.
const cAck = await new Promise((resolve) =>
  socketC.emit('message:send', { conversationId: conversation.id, text: 'intruder' }, resolve)
);
console.log('non-member send:', cAck.ok ? 'ALLOWED (BAD!)' : `rejected: ${cAck.error} (expected)`);

// 6. Empty message rejected.
const emptyAck = await new Promise((resolve) =>
  socketA.emit('message:send', { conversationId: conversation.id, text: '   ' }, resolve)
);
console.log(
  'empty message:',
  emptyAck.ok ? 'ALLOWED (BAD!)' : `rejected: ${emptyAck.error} (expected)`
);

// 7. Edit / delete own message.
const sent = await new Promise((resolve) =>
  socketA.emit('message:send', { conversationId: conversation.id, text: 'to edit' }, resolve)
);
const editedEvent = once(socketB, 'message:edited');
const editAck = await new Promise((resolve) =>
  socketA.emit('message:edit', { messageId: sent.message.id, text: 'edited text' }, resolve)
);
const edited = await editedEvent;
console.log('edit:', editAck.ok && edited?.text === 'edited text' ? 'ok (expected)' : 'FAILED');

const deleteEvent = once(socketB, 'message:deleted');
const deleteAck = await new Promise((resolve) =>
  socketA.emit('message:delete', { messageId: sent.message.id }, resolve)
);
const deleted = await deleteEvent;
console.log(
  'delete:',
  deleteAck.ok && deleted?.messageId === sent.message.id ? 'ok (expected)' : 'FAILED'
);

const forbidden = await new Promise((resolve) =>
  socketB.emit('message:edit', { messageId: received.id, text: 'hack' }, resolve)
);
console.log(
  'edit someone else:',
  forbidden.ok ? 'ALLOWED (BAD!)' : `rejected: ${forbidden.error} (expected)`
);

// 8. Attachments: valid descriptor accepted, invalid filtered out.
const attachAck = await new Promise((resolve) =>
  socketA.emit(
    'message:send',
    {
      conversationId: conversation.id,
      text: '',
      attachments: [
        {
          url: 'https://res.cloudinary.com/demo/x.png',
          type: 'image/png',
          name: 'x.png',
          size: 100,
        },
      ],
    },
    resolve
  )
);
console.log(
  'attachment message:',
  attachAck.ok && attachAck.message.attachments.length === 1 ? 'ok (expected)' : 'FAILED'
);
const badAttach = await new Promise((resolve) =>
  socketA.emit(
    'message:send',
    {
      conversationId: conversation.id,
      text: '',
      attachments: [
        { url: 'http://evil.example/x.exe', type: 'application/x-msdownload', size: 1 },
      ],
    },
    resolve
  )
);
console.log(
  'invalid attachment:',
  badAttach.ok ? 'ALLOWED (BAD!)' : `rejected: ${badAttach.error} (expected)`
);

// 9. Group conversation.
const group = (
  await request('/conversations/group', {
    method: 'POST',
    cookie: a.cookie,
    body: { name: 'Study group', participantIds: [b.id] },
  })
).data.conversation;
console.log(
  'group created:',
  group.type === 'group' && group.name === 'Study group' ? 'ok (expected)' : 'FAILED'
);

const groupMsg = await new Promise((resolve) =>
  socketB.emit('message:send', { conversationId: group.id, text: 'hi group' }, resolve)
);
console.log('group message:', groupMsg.ok ? 'ok (expected)' : `FAILED ${groupMsg.error}`);

const groupIntruder = await new Promise((resolve) =>
  socketC.emit('message:send', { conversationId: group.id, text: 'nope' }, resolve)
);
console.log('group non-member:', groupIntruder.ok ? 'ALLOWED (BAD!)' : 'rejected (expected)');

await request(`/conversations/${group.id}/participants/me`, { method: 'DELETE', cookie: a.cookie });
console.log('leave group: ok');

socketA.close();
socketB.close();
socketC.close();
process.exit(0);
