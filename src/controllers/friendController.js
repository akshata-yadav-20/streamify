import mongoose from 'mongoose';
import { User } from '../models/User.js';
import { FriendRequest } from '../models/FriendRequest.js';
import { httpError } from '../utils/asyncHandler.js';
import { sameId } from '../utils/ids.js';
import { isOnline } from '../sockets/presence.js';
import { getIO } from '../sockets/io.js';

function assertObjectId(value, label = 'id') {
  if (!mongoose.isValidObjectId(value)) throw httpError(400, `Invalid ${label}`);
}

/** Emit a realtime hint to the given users' personal rooms. */
function notify(userIds, payload) {
  const io = getIO();
  if (!io) return;
  for (const userId of userIds) io.to(`user:${userId}`).emit('friend:update', payload);
}

/** GET /api/friends - accepted friends with live presence. */
export async function listFriends(req, res) {
  const me = req.user;
  const requests = await FriendRequest.find({
    status: 'accepted',
    $or: [{ from: me._id }, { to: me._id }],
  }).populate('from to');

  const friends = requests
    .map((request) => {
      const other = sameId(request.from, me) ? request.to : request.from;
      return { ...other.toCardJSON(), online: isOnline(other._id) };
    })
    .sort((a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name));

  res.json({ success: true, data: { friends } });
}

/** GET /api/friends/requests - pending incoming and outgoing requests. */
export async function listRequests(req, res) {
  const me = req.user;
  const [incoming, outgoing] = await Promise.all([
    FriendRequest.find({ to: me._id, status: 'pending' }).populate('from'),
    FriendRequest.find({ from: me._id, status: 'pending' }).populate('to'),
  ]);

  res.json({
    success: true,
    data: {
      incoming: incoming.map((r) => ({
        id: r._id.toString(),
        createdAt: r.createdAt,
        user: r.from.toCardJSON(),
      })),
      outgoing: outgoing.map((r) => ({
        id: r._id.toString(),
        createdAt: r.createdAt,
        user: r.to.toCardJSON(),
      })),
    },
  });
}

/**
 * POST /api/friends/requests
 * Sending a request to someone who already asked you accepts it instead.
 */
export async function sendRequest(req, res) {
  const me = req.user;
  const { userId } = req.body;
  assertObjectId(userId, 'user id');

  if (sameId(userId, me)) throw httpError(400, 'You cannot add yourself');

  const target = await User.findById(userId);
  if (!target) throw httpError(404, 'User not found');

  if (target.blockedUsers.some((id) => sameId(id, me))) {
    // Deliberately vague - never reveal that a block exists.
    throw httpError(403, 'You cannot send a request to this user');
  }
  if (me.blockedUsers.some((id) => sameId(id, target))) {
    throw httpError(400, 'Unblock this user first');
  }

  const existing = await FriendRequest.findOne({
    $or: [
      { from: me._id, to: target._id },
      { from: target._id, to: me._id },
    ],
  });

  if (existing?.status === 'accepted') throw httpError(409, 'You are already friends');

  if (existing?.status === 'pending') {
    if (sameId(existing.from, me)) throw httpError(409, 'Request already sent');

    existing.status = 'accepted';
    await existing.save();
    notify([me._id, target._id], { type: 'accepted' });
    return res.json({
      success: true,
      data: { request: { id: existing._id.toString(), status: 'accepted' } },
    });
  }

  if (existing) {
    // A declined request keeps its row (unique from+to index) - reset it.
    existing.from = me._id;
    existing.to = target._id;
    existing.status = 'pending';
    await existing.save();
  } else {
    await FriendRequest.create({ from: me._id, to: target._id });
  }

  notify([target._id], { type: 'request' });
  res.status(201).json({ success: true, data: { message: 'Friend request sent' } });
}

/** Load a pending request where the caller must play the given role. */
async function loadPendingRequest(req, role) {
  const { requestId } = req.params;
  assertObjectId(requestId, 'request id');

  const request = await FriendRequest.findById(requestId);
  if (!request) throw httpError(404, 'Request not found');
  if (!sameId(request[role], req.user)) {
    throw httpError(403, 'You are not allowed to act on this request');
  }
  if (request.status !== 'pending') throw httpError(409, 'Request is no longer pending');
  return request;
}

/** POST /api/friends/requests/:requestId/accept */
export async function acceptRequest(req, res) {
  const request = await loadPendingRequest(req, 'to');
  request.status = 'accepted';
  await request.save();

  notify([request.from, request.to], { type: 'accepted' });
  res.json({ success: true, data: { message: 'Friend request accepted' } });
}

/** POST /api/friends/requests/:requestId/decline */
export async function declineRequest(req, res) {
  const request = await loadPendingRequest(req, 'to');
  request.status = 'declined';
  await request.save();

  notify([request.from], { type: 'declined' });
  res.json({ success: true, data: { message: 'Friend request declined' } });
}

/** DELETE /api/friends/requests/:requestId - cancel an outgoing request. */
export async function cancelRequest(req, res) {
  const request = await loadPendingRequest(req, 'from');
  await FriendRequest.deleteOne({ _id: request._id });

  notify([request.to], { type: 'cancelled' });
  res.json({ success: true, data: { message: 'Friend request cancelled' } });
}

/** DELETE /api/friends/:userId - unfriend. */
export async function removeFriend(req, res) {
  const me = req.user;
  const { userId } = req.params;
  assertObjectId(userId, 'user id');

  const deleted = await FriendRequest.findOneAndDelete({
    status: 'accepted',
    $or: [
      { from: me._id, to: userId },
      { from: userId, to: me._id },
    ],
  });
  if (!deleted) throw httpError(404, 'You are not friends with this user');

  notify([userId], { type: 'removed' });
  res.json({ success: true, data: { message: 'Friend removed' } });
}
