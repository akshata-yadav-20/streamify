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

const once = (socket, event, timeout = 4000) =>
  Promise.race([
    new Promise((resolve) => socket.once(event, resolve)),
    new Promise((resolve) => setTimeout(() => resolve(null), timeout)),
  ]);

const emitAck = (socket, event, payload) =>
  new Promise((resolve) => socket.emit(event, payload, resolve));

/** Guest joins a meeting over REST and returns its session cookie. */
async function guestCookie(roomCode, guestName = 'Guest Two') {
  const res = await fetch(`http://localhost:${port}/api/meetings/${roomCode}/join`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ guestName }),
  });
  await res.json();
  return (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
}

describe('call signaling & rooms', () => {
  let a;
  let b;
  let c;
  let socketA;
  let socketB;
  let socketC;

  beforeAll(async () => {
    const app = getApp();
    a = await createReadyUser(app, 'call-a@example.com', 'Call Alice');
    b = await createReadyUser(app, 'call-b@example.com', 'Call Bob');
    c = await createReadyUser(app, 'call-c@example.com', 'Call Eve');

    await a.agent.post('/api/friends/requests').send({ userId: b.id }).expect(201);
    const inbox = await b.agent.get('/api/friends/requests').expect(200);
    await b.agent
      .post(`/api/friends/requests/${inbox.body.data.incoming[0].id}/accept`)
      .expect(200);

    socketA = await connect(a.cookie);
    socketB = await connect(b.cookie);
    socketC = await connect(c.cookie);
  });

  afterAll(() => {
    socketA?.close();
    socketB?.close();
    socketC?.close();
  });

  test('friends can invite, relay SDP and end a call (logged)', async () => {
    const inviteReceived = once(socketB, 'call:invite');
    const ack = await emitAck(socketA, 'call:invite', { toUserId: b.id, type: 'video' });
    expect(ack.ok).toBe(true);

    const invite = await inviteReceived;
    expect(invite.from.id).toBe(a.id);
    const callId = ack.callId;

    const offerReceived = once(socketB, 'call:offer');
    socketA.emit('call:offer', { callId, sdp: { type: 'offer', sdp: 'v=0 test' } });
    const offer = await offerReceived;
    expect(offer.sdp.sdp).toBe('v=0 test');

    const acceptReceived = once(socketA, 'call:accept');
    socketB.emit('call:accept', { callId });
    expect(await acceptReceived).not.toBeNull();

    const endReceived = once(socketB, 'call:end');
    socketA.emit('call:end', { callId });
    expect(await endReceived).not.toBeNull();

    await new Promise((resolve) => setTimeout(resolve, 200));
    const history = await a.agent.get('/api/calls').expect(200);
    expect(history.body.data.calls.length).toBeGreaterThan(0);
    expect(history.body.data.calls[0].participants.map((p) => p.id)).toEqual(
      expect.arrayContaining([a.id, b.id])
    );
  });

  test('non-friends cannot invite', async () => {
    const ack = await emitAck(socketC, 'call:invite', { toUserId: a.id });
    expect(ack.ok).toBe(false);
  });

  test('a user in a call is busy for others', async () => {
    const first = await emitAck(socketA, 'call:invite', { toUserId: b.id });
    expect(first.ok).toBe(true);

    const busy = await emitAck(socketC, 'call:invite', { toUserId: a.id });
    expect(busy.ok).toBe(false);

    socketA.emit('call:cancel', { callId: first.callId });
  });

  test('outsiders cannot inject signaling into a call', async () => {
    const ack = await emitAck(socketA, 'call:invite', { toUserId: b.id });
    expect(ack.ok).toBe(true);

    const injected = once(socketB, 'call:offer', 1200);
    socketC.emit('call:offer', { callId: ack.callId, sdp: { type: 'offer', sdp: 'evil' } });
    expect(await injected).toBeNull();

    socketA.emit('call:cancel', { callId: ack.callId });
  });

  test('room authorization: members only, guests via meeting links', async () => {
    const group = (
      await a.agent
        .post('/api/conversations/group')
        .send({ name: 'Test room group', participantIds: [b.id] })
        .expect(201)
    ).body.data.conversation;

    const denied = await emitAck(socketC, 'room:join', { roomKey: `conversation:${group.id}` });
    expect(denied.ok).toBe(false);

    const joined = await emitAck(socketA, 'room:join', { roomKey: `conversation:${group.id}` });
    expect(joined.ok).toBe(true);

    // Meeting link with guest join.
    const meetingRes = await a.agent.post('/api/meetings').expect(201);
    const roomCode = meetingRes.body.data.meeting.roomCode;

    const guestRes = await fetch(`http://localhost:${port}/api/meetings/${roomCode}/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ guestName: 'Guest Person' }),
    }).then((r) => r.json());
    expect(guestRes.data.user.name).toBe('Guest Person');

    const guestSocket = await connect(await guestCookie(roomCode));

    const guestJoin = await emitAck(guestSocket, 'room:join', { roomKey: `meeting:${roomCode}` });
    expect(guestJoin.ok).toBe(true);
    guestSocket.close();
  });
});
