import crypto from 'node:crypto';
import { CallLog } from '../models/CallLog.js';
import { FriendRequest } from '../models/FriendRequest.js';
import { Conversation } from '../models/Conversation.js';
import { Message } from '../models/Message.js';
import { serializeMessage } from '../controllers/chatController.js';
import { getIO } from './io.js';

/**
 * 1:1 call signaling over Socket.io (WebRTC SDP/ICE relay).
 *
 * The server owns the call lifecycle:
 * - call ids are generated server-side,
 * - relaying is only allowed between the two participants of an active call,
 * - a busy callee is reported instead of ringing,
 * - unanswered calls time out after 30s,
 * - every finished call is written to CallLog.
 */

const RING_TIMEOUT_MS = 30_000;
const activeCalls = new Map(); // callId -> call state

async function areFriends(a, b) {
  return Boolean(
    await FriendRequest.findOne({
      status: 'accepted',
      $or: [
        { from: a, to: b },
        { from: b, to: a },
      ],
    })
  );
}

function activeCallOf(userId) {
  for (const call of activeCalls.values()) {
    if (call.callerId === userId || call.calleeId === userId) return call;
  }
  return null;
}

function finishCall(call, status) {
  if (call.timeout) clearTimeout(call.timeout);
  activeCalls.delete(call.id);

  const endedAt = new Date();
  const duration = call.acceptedAt
    ? Math.max(0, Math.round((endedAt.getTime() - call.acceptedAt.getTime()) / 1000))
    : 0;

  CallLog.create({
    caller: call.callerId,
    participants: [call.callerId, call.calleeId],
    type: call.type,
    status,
    startedAt: call.createdAt,
    endedAt,
    duration,
  }).catch((err) => console.error('[call] failed to save call log', err));

  recordCallInChat(call, status, duration).catch((err) =>
    console.error('[call] failed to write call record to chat', err)
  );
}

/**
 * Append a call record entry to the direct conversation so the chat keeps
 * the history too (not only the Calls tab). A conversation is created for
 * completed calls even if the pair never chatted before.
 */
async function recordCallInChat(call, status, duration) {
  const pairKey = [String(call.callerId), String(call.calleeId)].sort().join(':');

  let conversation = await Conversation.findOne({ pairKey });
  if (!conversation) {
    if (status !== 'completed') return;
    try {
      conversation = await Conversation.create({
        type: 'direct',
        participants: [call.callerId, call.calleeId],
        pairKey,
      });
    } catch (err) {
      if (err?.code !== 11000) throw err;
      conversation = await Conversation.findOne({ pairKey });
    }
  }

  const label =
    status === 'completed'
      ? `${call.type === 'video' ? 'Video' : 'Audio'} call`
      : status === 'missed'
        ? 'Missed call'
        : status === 'declined'
          ? 'Call declined'
          : 'Call cancelled';

  // A missed call stays unread for the callee so they notice it.
  const readBy = status === 'missed' ? [call.callerId] : [call.callerId, call.calleeId];

  const message = await Message.create({
    conversationId: conversation._id,
    sender: call.callerId,
    text: label,
    type: 'call',
    call: { status, duration, callType: call.type, callerId: call.callerId },
    deliveredTo: [call.callerId, call.calleeId],
    readBy,
  });

  conversation.lastMessage = {
    text: label,
    sender: call.callerId,
    createdAt: message.createdAt,
    hasAttachments: false,
  };
  await conversation.save();

  const io = getIO();
  const serialized = serializeMessage(await message.populate('sender', 'name avatarUrl'));
  for (const participant of conversation.participants) {
    io?.to(`user:${participant}`).emit('message:new', serialized);
  }
}

/** Relay an event to the other participant of a call the socket belongs to. */
function relayToOther(io, socket, callId, event, payload = {}) {
  const call = activeCalls.get(String(callId ?? ''));
  if (!call) return null;

  const meId = socket.user.id;
  if (call.callerId !== meId && call.calleeId !== meId) return null;

  const otherId = call.callerId === meId ? call.calleeId : call.callerId;
  io.to(`user:${otherId}`).emit(event, { callId: call.id, ...payload });
  return call;
}

export function initCall(io, socket) {
  const meId = socket.user.id;

  socket.on('call:invite', async (payload, ack = () => {}) => {
    try {
      const toUserId = String(payload?.toUserId ?? '');
      if (!toUserId || toUserId === meId) throw new Error('Invalid call target');
      if (!(await areFriends(meId, toUserId))) throw new Error('You can only call friends');
      if (activeCallOf(meId)) throw new Error('You are already in a call');

      if (activeCallOf(toUserId)) {
        socket.emit('call:busy', { toUserId });
        ack({ ok: false, error: 'User is busy' });
        return;
      }

      const call = {
        id: crypto.randomUUID(),
        callerId: meId,
        calleeId: toUserId,
        type: payload?.type === 'audio' ? 'audio' : 'video',
        status: 'ringing',
        createdAt: new Date(),
        acceptedAt: null,
        timeout: null,
      };
      activeCalls.set(call.id, call);

      call.timeout = setTimeout(() => {
        io.to(`user:${call.callerId}`).emit('call:end', { callId: call.id, reason: 'timeout' });
        io.to(`user:${call.calleeId}`).emit('call:end', { callId: call.id, reason: 'timeout' });
        finishCall(call, 'missed');
      }, RING_TIMEOUT_MS);

      io.to(`user:${toUserId}`).emit('call:invite', {
        callId: call.id,
        from: { id: meId, name: socket.user.name, avatarUrl: socket.user.avatarUrl },
        type: call.type,
      });

      ack({ ok: true, callId: call.id });
    } catch (err) {
      ack({ ok: false, error: err.message });
    }
  });

  socket.on('call:ringing', ({ callId } = {}) => {
    relayToOther(io, socket, callId, 'call:ringing');
  });

  socket.on('call:accept', ({ callId } = {}) => {
    const call = relayToOther(io, socket, callId, 'call:accept');
    if (!call || call.acceptedAt) return;
    call.acceptedAt = new Date();
    call.status = 'accepted';
    if (call.timeout) clearTimeout(call.timeout);
  });

  socket.on('call:decline', ({ callId } = {}) => {
    const call = relayToOther(io, socket, callId, 'call:decline');
    if (call) finishCall(call, 'declined');
  });

  socket.on('call:cancel', ({ callId } = {}) => {
    const call = relayToOther(io, socket, callId, 'call:cancel');
    if (call) finishCall(call, 'cancelled');
  });

  socket.on('call:end', ({ callId } = {}) => {
    const call = relayToOther(io, socket, callId, 'call:end', { reason: 'hangup' });
    if (call) finishCall(call, call.acceptedAt ? 'completed' : 'cancelled');
  });

  // SDP / ICE / media-state relay only (WebRTC does the rest).
  for (const event of ['call:offer', 'call:answer', 'call:ice-candidate', 'call:toggle-media']) {
    socket.on(event, (payload = {}) => {
      const { callId, ...rest } = payload;
      relayToOther(io, socket, callId, event, rest);
    });
  }

  // In-call chat (ephemeral) and emoji reactions.
  socket.on('call:chat', ({ callId, text } = {}) => {
    const clean = String(text ?? '')
      .trim()
      .slice(0, 500);
    if (!clean) return;
    relayToOther(io, socket, callId, 'call:chat', {
      text: clean,
      from: { id: meId, name: socket.user.name },
    });
  });

  socket.on('call:reaction', ({ callId, emoji } = {}) => {
    const clean = String(emoji ?? '').slice(0, 8);
    if (!clean) return;
    relayToOther(io, socket, callId, 'call:reaction', {
      emoji: clean,
      from: { id: meId, name: socket.user.name },
    });
  });

  // If a participant disconnects mid-call (closed tab, crash, lost network),
  // end the call for the other side instead of leaving them hanging.
  socket.on('disconnect', () => {
    for (const call of [...activeCalls.values()]) {
      if (call.callerId !== meId && call.calleeId !== meId) continue;
      const otherId = call.callerId === meId ? call.calleeId : call.callerId;
      io.to(`user:${otherId}`).emit('call:end', {
        callId: call.id,
        reason: 'peer-disconnected',
      });
      finishCall(call, call.acceptedAt ? 'completed' : 'cancelled');
    }
  });
}
