import mongoose from 'mongoose';
import { Conversation } from '../models/Conversation.js';
import { Message } from '../models/Message.js';
import { serializeMessage } from '../controllers/chatController.js';
import { isOnline } from './presence.js';

/**
 * Chat over Socket.io.
 * The server never trusts client user ids: membership is checked against the
 * conversation document and the sender is always the authenticated socket user.
 */

async function requireMember(socket, conversationId) {
  if (!mongoose.isValidObjectId(conversationId)) throw new Error('Invalid conversation');
  const conversation = await Conversation.findById(conversationId);
  if (!conversation) throw new Error('Conversation not found');
  if (!conversation.participants.some((p) => String(p) === socket.user.id)) {
    throw new Error('You are not part of this conversation');
  }
  return conversation;
}

const othersOf = (conversation, meId) =>
  conversation.participants.map(String).filter((id) => id !== meId);

export const MAX_MESSAGE_LENGTH = 2000;

export function initChat(io, socket) {
  const meId = socket.user.id;

  // Basic flood guard: max 30 events per 10s per socket.
  let windowStart = Date.now();
  let windowCount = 0;
  const allowed = () => {
    const now = Date.now();
    if (now - windowStart > 10_000) {
      windowStart = now;
      windowCount = 0;
    }
    windowCount += 1;
    return windowCount <= 30;
  };

  socket.on('message:send', async (payload, ack = () => {}) => {
    try {
      if (!allowed()) throw new Error('You are sending messages too fast');
      const text = String(payload?.text ?? '').trim();
      if (!text) throw new Error('Message cannot be empty');
      if (text.length > MAX_MESSAGE_LENGTH) {
        throw new Error(`Message cannot exceed ${MAX_MESSAGE_LENGTH} characters`);
      }

      const conversation = await requireMember(socket, payload?.conversationId);
      const message = await Message.create({
        conversationId: conversation._id,
        sender: meId,
        text,
      });

      conversation.lastMessage = {
        text: text.slice(0, 120),
        sender: meId,
        createdAt: message.createdAt,
        hasAttachments: false,
      };
      await conversation.save();

      const others = othersOf(conversation, meId);
      const onlineOthers = others.filter((id) => isOnline(id));
      if (onlineOthers.length > 0) {
        message.deliveredTo.push(...onlineOthers);
        await message.save();
      }

      const serialized = serializeMessage({
        ...message.toObject(),
        sender: { _id: meId, name: socket.user.name, avatarUrl: socket.user.avatarUrl },
      });

      for (const other of others) io.to(`user:${other}`).emit('message:new', serialized);
      if (onlineOthers.length > 0) {
        socket.emit('message:delivered', {
          conversationId: conversation._id.toString(),
          by: onlineOthers,
        });
      }

      ack({ ok: true, message: serialized });
    } catch (err) {
      ack({ ok: false, error: err.message });
    }
  });

  const relayTyping = (event) => async (payload) => {
    try {
      const conversation = await requireMember(socket, payload?.conversationId);
      for (const other of othersOf(conversation, meId)) {
        io.to(`user:${other}`).emit(event, {
          conversationId: conversation._id.toString(),
          userId: meId,
          name: socket.user.name,
        });
      }
    } catch {
      /* Typing hints are best-effort - ignore invalid payloads. */
    }
  };

  socket.on('typing:start', relayTyping('typing:start'));
  socket.on('typing:stop', relayTyping('typing:stop'));

  socket.on('message:read', async (payload, ack = () => {}) => {
    try {
      const conversation = await requireMember(socket, payload?.conversationId);

      await Message.updateMany(
        {
          conversationId: conversation._id,
          sender: { $ne: meId },
          readBy: { $ne: meId },
        },
        { $addToSet: { readBy: meId, deliveredTo: meId } }
      );

      for (const other of othersOf(conversation, meId)) {
        io.to(`user:${other}`).emit('message:read', {
          conversationId: conversation._id.toString(),
          by: [meId],
        });
      }
      ack({ ok: true });
    } catch (err) {
      ack({ ok: false, error: err.message });
    }
  });
}
