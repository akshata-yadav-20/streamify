import mongoose from 'mongoose';
import { Conversation } from '../models/Conversation.js';
import { Message } from '../models/Message.js';
import { FriendRequest } from '../models/FriendRequest.js';
import { httpError } from '../utils/asyncHandler.js';
import { sameId } from '../utils/ids.js';
import { getIO } from '../sockets/io.js';

function assertObjectId(value, label = 'id') {
  if (!mongoose.isValidObjectId(value)) throw httpError(400, `Invalid ${label}`);
}

export function serializeMessage(message) {
  const sender = message.sender;
  return {
    id: message._id.toString(),
    conversationId: message.conversationId.toString(),
    type: message.type ?? 'text',
    call: message.call?.status
      ? {
          status: message.call.status,
          duration: message.call.duration ?? 0,
          callType: message.call.callType ?? 'video',
          callerId: message.call.callerId ? String(message.call.callerId) : null,
        }
      : null,
    sender: {
      id: String(sender?._id ?? sender),
      name: sender?.name ?? '',
      avatarUrl: sender?.avatarUrl ?? '',
    },
    text: message.text,
    attachments: message.attachments ?? [],
    replyTo: message.replyTo
      ? {
          id: String(message.replyTo._id),
          text: message.replyTo.text,
          senderId: String(message.replyTo.sender?._id ?? message.replyTo.sender),
        }
      : null,
    readBy: (message.readBy ?? []).map(String),
    deliveredTo: (message.deliveredTo ?? []).map(String),
    createdAt: message.createdAt,
    editedAt: message.editedAt,
    deletedAt: message.deletedAt,
  };
}

function serializeConversation(conversation, meId, unreadCount = 0) {
  const others = conversation.participants.filter((p) => !sameId(p, meId));
  const other = conversation.type === 'direct' ? (others[0] ?? null) : null;

  return {
    id: conversation._id.toString(),
    type: conversation.type,
    name: conversation.type === 'group' ? conversation.name : (other?.name ?? ''),
    otherUser: other?.toCardJSON ? other.toCardJSON() : other ? { id: String(other) } : null,
    participants: conversation.participants.map((p) =>
      p?.toCardJSON ? p.toCardJSON() : { id: String(p) }
    ),
    lastMessage: conversation.lastMessage?.createdAt ? conversation.lastMessage : null,
    unreadCount,
    updatedAt: conversation.updatedAt,
  };
}

/** Unread counts for a set of conversations (messages not sent by me and not read by me). */
async function unreadCounts(conversationIds, meId) {
  const rows = await Message.aggregate([
    {
      $match: {
        conversationId: { $in: conversationIds },
        sender: { $ne: new mongoose.Types.ObjectId(String(meId)) },
        readBy: { $ne: new mongoose.Types.ObjectId(String(meId)) },
      },
    },
    { $group: { _id: '$conversationId', count: { $sum: 1 } } },
  ]);
  return new Map(rows.map((row) => [String(row._id), row.count]));
}

/** GET /api/conversations */
export async function listConversations(req, res) {
  const me = req.user;
  const conversations = await Conversation.find({ participants: me._id })
    .sort({ updatedAt: -1 })
    .populate('participants');

  const counts = await unreadCounts(
    conversations.map((c) => c._id),
    me._id
  );

  res.json({
    success: true,
    data: {
      conversations: conversations.map((c) =>
        serializeConversation(c, me._id, counts.get(c._id.toString()) ?? 0)
      ),
    },
  });
}

/** POST /api/conversations { userId } - open (or create) a direct conversation with a friend. */
export async function openConversation(req, res) {
  const me = req.user;
  const { userId } = req.body;
  assertObjectId(userId, 'user id');
  if (sameId(userId, me)) throw httpError(400, 'You cannot chat with yourself');

  const friendship = await FriendRequest.findOne({
    status: 'accepted',
    $or: [
      { from: me._id, to: userId },
      { from: userId, to: me._id },
    ],
  });
  if (!friendship) throw httpError(403, 'You can only chat with friends');

  const pairKey = [String(me._id), String(userId)].sort().join(':');

  let conversation = await Conversation.findOne({ pairKey });
  if (!conversation) {
    try {
      conversation = await Conversation.create({
        type: 'direct',
        participants: [me._id, userId],
        pairKey,
      });
    } catch (err) {
      // Unique index race - another request created it first.
      if (err?.code !== 11000) throw err;
      conversation = await Conversation.findOne({ pairKey });
    }
  }

  const populated = await conversation.populate('participants');
  res.json({ success: true, data: { conversation: serializeConversation(populated, me._id) } });
}

/** Notify every participant of a conversation about a change. */
function notifyConversation(conversation, event = 'conversation:update') {
  const io = getIO();
  if (!io) return;
  for (const participant of conversation.participants) {
    io.to(`user:${participant}`).emit(event, {
      conversationId: conversation._id.toString(),
    });
  }
}

/** Ensure every id belongs to a friend of the requester. */
async function assertFriends(me, ids) {
  if (ids.length === 0) return;
  const friendships = await FriendRequest.countDocuments({
    status: 'accepted',
    $or: ids.flatMap((id) => [
      { from: me._id, to: id },
      { from: id, to: me._id },
    ]),
  });
  if (friendships < ids.length) throw httpError(403, 'You can only add friends');
}

/** POST /api/conversations/group { name, participantIds } */
export async function createGroup(req, res) {
  const me = req.user;
  const name = String(req.body.name ?? '').trim();
  if (name.length < 2 || name.length > 60) {
    throw httpError(400, 'Group name must be 2-60 characters');
  }

  const ids = [...new Set((req.body.participantIds ?? []).map(String))].filter(
    (id) => id !== String(me._id)
  );
  if (ids.length < 1) throw httpError(400, 'Add at least one friend');
  if (ids.length > 19) throw httpError(400, 'Groups are limited to 20 people');
  for (const id of ids) assertObjectId(id, 'participant id');
  await assertFriends(me, ids);

  const conversation = await Conversation.create({
    type: 'group',
    name,
    participants: [me._id, ...ids],
  });
  const populated = await conversation.populate('participants');
  notifyConversation(populated);

  res
    .status(201)
    .json({ success: true, data: { conversation: serializeConversation(populated, me._id) } });
}

/** Load a conversation the requester belongs to. */
async function requireMemberConversation(req) {
  const { conversationId } = req.params;
  assertObjectId(conversationId, 'conversation id');
  const conversation = await Conversation.findById(conversationId);
  if (!conversation) throw httpError(404, 'Conversation not found');
  if (!conversation.participants.some((p) => sameId(p, req.user))) {
    throw httpError(403, 'You are not part of this conversation');
  }
  return conversation;
}

/** PATCH /api/conversations/:conversationId/participants { userIds } */
export async function addMembers(req, res) {
  const conversation = await requireMemberConversation(req);
  if (conversation.type !== 'group') throw httpError(400, 'Not a group conversation');

  const ids = [...new Set((req.body.userIds ?? []).map(String))].filter(
    (id) => !conversation.participants.some((p) => sameId(p, id))
  );
  if (ids.length === 0) throw httpError(400, 'No new members to add');
  if (conversation.participants.length + ids.length > 20) {
    throw httpError(400, 'Groups are limited to 20 people');
  }
  for (const id of ids) assertObjectId(id, 'member id');
  await assertFriends(req.user, ids);

  conversation.participants.push(...ids);
  await conversation.save();
  const populated = await conversation.populate('participants');
  notifyConversation(populated);

  res.json({
    success: true,
    data: { conversation: serializeConversation(populated, req.user._id) },
  });
}

/** DELETE /api/conversations/:conversationId/participants/me - leave a group. */
export async function leaveGroup(req, res) {
  const conversation = await requireMemberConversation(req);
  if (conversation.type !== 'group') throw httpError(400, 'Not a group conversation');

  conversation.participants = conversation.participants.filter((p) => !sameId(p, req.user));
  if (conversation.participants.length === 0) {
    await Conversation.deleteOne({ _id: conversation._id });
  } else {
    await conversation.save();
    notifyConversation(conversation);
  }
  res.json({ success: true, data: { message: 'You left the group' } });
}

/** DELETE /api/conversations/:conversationId/participants/:userId - remove someone. */
export async function removeMember(req, res) {
  const conversation = await requireMemberConversation(req);
  if (conversation.type !== 'group') throw httpError(400, 'Not a group conversation');

  const { userId } = req.params;
  assertObjectId(userId, 'member id');
  if (!conversation.participants.some((p) => sameId(p, userId))) {
    throw httpError(404, 'That user is not in this group');
  }

  conversation.participants = conversation.participants.filter((p) => !sameId(p, userId));
  await conversation.save();
  notifyConversation(conversation);

  res.json({ success: true, data: { message: 'Member removed' } });
}

/** GET /api/conversations/:conversationId/messages?before=<messageId>&limit=30 */
export async function getMessages(req, res) {
  const me = req.user;
  const { conversationId } = req.params;
  assertObjectId(conversationId, 'conversation id');

  const conversation = await Conversation.findById(conversationId);
  if (!conversation) throw httpError(404, 'Conversation not found');
  if (!conversation.participants.some((p) => sameId(p, me))) {
    throw httpError(403, 'You are not part of this conversation');
  }

  const limit = Math.min(Math.max(Number.parseInt(req.query.limit ?? '30', 10) || 30, 1), 50);
  const before = String(req.query.before ?? '');
  const query = { conversationId: conversation._id };
  if (before) {
    assertObjectId(before, 'cursor');
    query._id = { $lt: new mongoose.Types.ObjectId(before) };
  }

  const batch = await Message.find(query)
    .sort({ _id: -1 })
    .limit(limit + 1)
    .populate('sender', 'name avatarUrl')
    .populate('replyTo', 'text sender');

  const hasMore = batch.length > limit;
  const page = batch.slice(0, limit).reverse();

  // Opening the history implies the messages were delivered to me.
  const updated = await Message.updateMany(
    {
      conversationId: conversation._id,
      sender: { $ne: me._id },
      deliveredTo: { $ne: me._id },
    },
    { $addToSet: { deliveredTo: me._id } }
  );

  if (updated.modifiedCount > 0) {
    const io = getIO();
    for (const participant of conversation.participants) {
      if (sameId(participant, me)) continue;
      io?.to(`user:${participant}`).emit('message:delivered', {
        conversationId: conversation._id.toString(),
        by: [String(me._id)],
      });
    }
  }

  res.json({
    success: true,
    data: {
      messages: page.map(serializeMessage),
      hasMore,
      nextCursor: hasMore ? page[0]._id.toString() : null,
    },
  });
}
