import { User } from '../models/User.js';
import { FriendRequest } from '../models/FriendRequest.js';

/**
 * In-memory presence registry.
 * A user is online while they have at least one connected socket.
 * (Multi-instance deployments would move this to Redis - out of scope.)
 */
const onlineSockets = new Map(); // userId -> Set<socketId>

export function isOnline(userId) {
  return onlineSockets.has(String(userId));
}

export function onlineUserIds() {
  return [...onlineSockets.keys()];
}

/** Ids of all accepted friends of a user. */
export async function friendIdsOf(userId) {
  const requests = await FriendRequest.find({
    status: 'accepted',
    $or: [{ from: userId }, { to: userId }],
  }).select('from to');

  return requests.map((r) => (String(r.from) === String(userId) ? String(r.to) : String(r.from)));
}

/** Notify a user's friends (and nobody else) about a presence change. */
async function broadcastPresence(io, userId, online, lastSeen = null) {
  const friends = await friendIdsOf(userId);
  for (const friendId of friends) {
    io.to(`user:${friendId}`).emit('presence:update', { userId, online, lastSeen });
  }
}

/** Wire presence tracking for one authenticated socket. */
export function initPresence(io, socket) {
  const userId = socket.user.id;
  const wasOffline = !onlineSockets.has(userId);

  if (!onlineSockets.has(userId)) onlineSockets.set(userId, new Set());
  onlineSockets.get(userId).add(socket.id);
  socket.join(`user:${userId}`);

  if (wasOffline) {
    broadcastPresence(io, userId, true).catch((err) => console.error('[presence]', err));
  }

  socket.on('disconnect', async () => {
    const sockets = onlineSockets.get(userId);
    sockets?.delete(socket.id);
    if (sockets && sockets.size > 0) return;

    onlineSockets.delete(userId);
    const lastSeen = new Date();
    try {
      await User.findByIdAndUpdate(userId, { lastSeen });
    } catch (err) {
      console.error('[presence] failed to store lastSeen', err);
    }
    broadcastPresence(io, userId, false, lastSeen).catch((err) => console.error('[presence]', err));
  });
}
