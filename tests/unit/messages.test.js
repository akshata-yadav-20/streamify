import http from 'node:http';
import { Server } from 'socket.io';
import { io as clientIO } from 'socket.io-client';
import { initSockets } from '../../src/sockets/index.js';
import { useTestApp, createReadyUser } from './helpers.js';

const getApp = useTestApp();

let server;
let io;
let port;

beforeAll(async () => {
  server = http.createServer(getApp());
  io = new Server(server);
  initSockets(io);
  await new Promise((resolve) => server.listen(0, resolve));
  port = server.address().port;
});

afterAll(async () => {
  await new Promise((resolve) => io.close(resolve));
});

function connect(cookie) {
  const socket = clientIO(`http://localhost:${port}`, {
    extraHeaders: cookie ? { cookie } : {},
    reconnection: false,
    transports: ['websocket'],
  });
  return new Promise((resolve, reject) => {
    socket.on('connect', () => resolve(socket));
    socket.on('connect_error', (err) => reject(err));
  });
}

const once = (socket, event, timeout = 5000) =>
  Promise.race([
    new Promise((resolve) => socket.once(event, resolve)),
    new Promise((resolve) => setTimeout(() => resolve(null), timeout)),
  ]);

const emitAck = (socket, event, payload) =>
  new Promise((resolve) => socket.emit(event, payload, resolve));

describe('chat over sockets', () => {
  let alice;
  let bob;
  let eve;
  let conversationId;
  let socketA;
  let socketB;
  let socketE;

  beforeAll(async () => {
    const app = getApp();
    alice = await createReadyUser(app, 'socket-alice@example.com', 'Socket Alice');
    bob = await createReadyUser(app, 'socket-bob@example.com', 'Socket Bob');
    eve = await createReadyUser(app, 'socket-eve@example.com', 'Socket Eve');

    // Alice and Bob become friends.
    await alice.agent.post('/api/friends/requests').send({ userId: bob.id }).expect(201);
    const inbox = await bob.agent.get('/api/friends/requests').expect(200);
    await bob.agent
      .post(`/api/friends/requests/${inbox.body.data.incoming[0].id}/accept`)
      .expect(200);

    const conv = await alice.agent.post('/api/conversations').send({ userId: bob.id }).expect(200);
    conversationId = conv.body.data.conversation.id;

    socketA = await connect(alice.cookie);
    socketB = await connect(bob.cookie);
    socketE = await connect(eve.cookie);
  });

  afterAll(() => {
    socketA?.close();
    socketB?.close();
    socketE?.close();
  });

  test('unauthenticated sockets are rejected', async () => {
    await expect(connect()).rejects.toThrow('unauthorized');
  });

  test('friend receives the message and the sender gets an ack', async () => {
    const received = once(socketB, 'message:new');
    const ack = await emitAck(socketA, 'message:send', { conversationId, text: 'hello bob' });

    expect(ack.ok).toBe(true);
    const message = await received;
    expect(message.text).toBe('hello bob');
    expect(message.sender.id).toBe(alice.id);
  });

  test('non-participants cannot send into the conversation', async () => {
    const ack = await emitAck(socketE, 'message:send', { conversationId, text: 'intruder' });
    expect(ack.ok).toBe(false);
  });

  test('history is only readable by participants', async () => {
    const ok = await bob.agent.get(`/api/conversations/${conversationId}/messages`).expect(200);
    expect(ok.body.data.messages.length).toBeGreaterThan(0);

    await eve.agent.get(`/api/conversations/${conversationId}/messages`).expect(403);
  });

  test('only the sender can edit a message', async () => {
    const ack = await emitAck(socketA, 'message:send', {
      conversationId,
      text: 'editable',
    });
    const messageId = ack.message.id;

    const denied = await emitAck(socketB, 'message:edit', { messageId, text: 'hacked' });
    expect(denied.ok).toBe(false);

    const allowed = await emitAck(socketA, 'message:edit', { messageId, text: 'edited' });
    expect(allowed.ok).toBe(true);
  });

  test('read receipts reach the sender', async () => {
    const ack = await emitAck(socketA, 'message:send', {
      conversationId,
      text: 'receipt me',
    });
    expect(ack.ok).toBe(true);

    const readEvent = once(socketA, 'message:read');
    await emitAck(socketB, 'message:read', { conversationId });
    const event = await readEvent;
    expect(event.by).toContain(bob.id);
  });

  test('empty messages are rejected', async () => {
    const ack = await emitAck(socketA, 'message:send', { conversationId, text: '   ' });
    expect(ack.ok).toBe(false);
  });
});
