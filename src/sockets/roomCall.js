import mongoose from 'mongoose';
import { Conversation } from '../models/Conversation.js';
import { Meeting } from '../models/Meeting.js';

/**
 * Mesh call rooms for group calls and meeting links (max 4 participants).
 *
 * A room is keyed by:
 * - `meeting:<roomCode>`      - anyone holding the meeting link (guests included)
 * - `conversation:<id>`       - members of a group conversation
 *
 * The server only relays SDP/ICE between members of the same room and always
 * attaches the authenticated sender id (`fromUserId`) - client ids are ignored.
 */

const MAX_ROOM_SIZE = 4;
const rooms = new Map(); // roomKey -> Map<userId, { name, avatarUrl, sockets:Set<socketId> }>

async function authorizeRoom(userId, roomKey) {
  if (roomKey.startsWith('meeting:')) {
    const code = roomKey.slice('meeting:'.length);
    return Boolean(await Meeting.findOne({ roomCode: code, isActive: true }));
  }
  if (roomKey.startsWith('conversation:')) {
    const id = roomKey.slice('conversation:'.length);
    if (!mongoose.isValidObjectId(id)) return false;
    const conversation = await Conversation.findById(id);
    return Boolean(conversation?.participants.some((p) => String(p) === userId));
  }
  return false;
}

const membersList = (members) =>
  [...members.entries()].map(([id, entry]) => ({
    id,
    name: entry.name,
    avatarUrl: entry.avatarUrl,
  }));

function broadcastMembers(io, roomKey) {
  const members = rooms.get(roomKey);
  if (!members) return;
  io.to(`room:${roomKey}`).emit('room:members', {
    roomKey,
    members: membersList(members),
  });
}

function removeSocketFromRoom(io, socket, roomKey) {
  const members = rooms.get(roomKey);
  const entry = members?.get(socket.user.id);
  if (!members || !entry?.sockets.has(socket.id)) return;

  entry.sockets.delete(socket.id);
  if (entry.sockets.size === 0) members.delete(socket.user.id);

  if (members.size === 0) rooms.delete(roomKey);
  else broadcastMembers(io, roomKey);
}

export function initRoomCall(io, socket) {
  const meId = socket.user.id;

  socket.on('room:join', async ({ roomKey } = {}, ack = () => {}) => {
    try {
      const key = String(roomKey ?? '');
      if (!(await authorizeRoom(meId, key))) throw new Error('You cannot join this room');

      let members = rooms.get(key);
      if (!members) {
        members = new Map();
        rooms.set(key, members);
      }

      const existing = members.get(meId);
      if (!existing && members.size >= MAX_ROOM_SIZE) {
        throw new Error('This room is full (max 4 people)');
      }

      const entry = existing ?? {
        name: socket.user.name,
        avatarUrl: socket.user.avatarUrl,
        sockets: new Set(),
      };
      entry.sockets.add(socket.id);
      members.set(meId, entry);
      socket.join(`room:${key}`);

      broadcastMembers(io, key);
      ack({ ok: true, roomKey: key, members: membersList(members) });
    } catch (err) {
      ack({ ok: false, error: err.message });
    }
  });

  socket.on('room:leave', ({ roomKey } = {}) => {
    if (!roomKey) return;
    const key = String(roomKey);
    removeSocketFromRoom(io, socket, key);
    socket.leave(`room:${key}`);
  });

  socket.on('disconnect', () => {
    for (const key of [...rooms.keys()]) {
      removeSocketFromRoom(io, socket, key);
    }
  });

  // Targeted signaling relay inside a room.
  const relay =
    (event) =>
    ({ roomKey, toUserId, ...rest } = {}) => {
      const key = String(roomKey ?? '');
      const members = rooms.get(key);
      if (!members) return;
      if (!members.has(meId) || !members.has(String(toUserId))) return;

      io.to(`user:${toUserId}`).emit(event, { roomKey: key, fromUserId: meId, ...rest });
    };

  socket.on('room:offer', relay('room:offer'));
  socket.on('room:answer', relay('room:answer'));
  socket.on('room:ice-candidate', relay('room:ice-candidate'));
  socket.on('room:media', relay('room:media'));
}
