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
const MAX_ATTACHMENTS = 3;

const ALLOWED_ATTACHMENT_TYPE = /^(image\/(png|jpe?g|webp|gif)|application\/pdf|text\/plain)$/;

/** Only well-formed attachments uploaded through /api/uploads are stored. */
function cleanAttachments(input) {
  if (!Array.isArray(input)) return [];
  return input
    .slice(0, MAX_ATTACHMENTS)
    .map((a) => ({
      url: String(a?.url ?? ''),
      type: String(a?.type ?? ''),
      name: String(a?.name ?? '').slice(0, 120),
      size: Number(a?.size) || 0,
    }))
    .filter(
      (a) =>
        /^https:\/\//.test(a.url) &&
        ALLOWED_ATTACHMENT_TYPE.test(a.type) &&
        a.size <= 10 * 1024 * 1024
    );
}

async function loadOwnMessage(socket, messageId) {
  if (!mongoose.isValidObjectId(messageId)) throw new Error('Invalid message');
  const message = await Message.findById(messageId);
  if (!message) throw new Error('Message not found');
  if (String(message.sender) !== socket.user.id) {
    throw new Error('You can only change your own messages');
  }
  if (message.deletedAt) throw new Error('Message was deleted');
  if (message.type === 'call') throw new Error('Call records cannot be changed');
  const conversation = await requireMember(socket, String(message.conversationId));
  return { message, conversation };
}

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
      if (text.length > MAX_MESSAGE_LENGTH) {
        throw new Error(`Message cannot exceed ${MAX_MESSAGE_LENGTH} characters`);
      }
      const attachments = cleanAttachments(payload?.attachments);
      if (!text && attachments.length === 0) throw new Error('Message cannot be empty');

      const conversation = await requireMember(socket, payload?.conversationId);

      // Replies may only reference a message from the same conversation.
      let replyTo = null;
      if (payload?.replyTo && mongoose.isValidObjectId(payload.replyTo)) {
        const original = await Message.exists({
          _id: payload.replyTo,
          conversationId: conversation._id,
        });
        if (original) replyTo = payload.replyTo;
      }

      const message = await Message.create({
        conversationId: conversation._id,
        sender: meId,
        text,
        attachments,
        replyTo,
      });

      conversation.lastMessage = {
        text: text.slice(0, 120) || (attachments.length > 0 ? 'Attachment' : ''),
        sender: meId,
        createdAt: message.createdAt,
        hasAttachments: attachments.length > 0,
      };
      await conversation.save();

      const others = othersOf(conversation, meId);
      const onlineOthers = others.filter((id) => isOnline(id));
      if (onlineOthers.length > 0) {
        message.deliveredTo.push(...onlineOthers);
        await message.save();
      }

      const populated = await message.populate('replyTo', 'text sender');
      const serialized = serializeMessage({
        ...populated.toObject(),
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

  socket.on('message:edit', async ({ messageId, text } = {}, ack = () => {}) => {
    try {
      if (!allowed()) throw new Error('Slow down a little');
      const clean = String(text ?? '').trim();
      if (!clean || clean.length > MAX_MESSAGE_LENGTH) {
        throw new Error(`Message must be 1-${MAX_MESSAGE_LENGTH} characters`);
      }

      const { message, conversation } = await loadOwnMessage(socket, messageId);
      message.text = clean;
      message.editedAt = new Date();
      await message.save();

      conversation.lastMessage.text = clean.slice(0, 120);
      await conversation.save();

      for (const other of othersOf(conversation, meId)) {
        io.to(`user:${other}`).emit('message:edited', {
          messageId: message._id.toString(),
          conversationId: conversation._id.toString(),
          text: message.text,
          editedAt: message.editedAt,
        });
      }
      ack({ ok: true });
    } catch (err) {
      ack({ ok: false, error: err.message });
    }
  });

  socket.on('message:delete', async ({ messageId } = {}, ack = () => {}) => {
    try {
      if (!allowed()) throw new Error('Slow down a little');

      const { message, conversation } = await loadOwnMessage(socket, messageId);
      message.text = '';
      message.attachments = [];
      message.deletedAt = new Date();
      await message.save();

      for (const other of othersOf(conversation, meId)) {
        io.to(`user:${other}`).emit('message:deleted', {
          messageId: message._id.toString(),
          conversationId: conversation._id.toString(),
        });
      }
      ack({ ok: true });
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
