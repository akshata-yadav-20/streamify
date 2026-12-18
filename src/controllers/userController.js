import mongoose from 'mongoose';
import { User } from '../models/User.js';
import { FriendRequest } from '../models/FriendRequest.js';
import { httpError } from '../utils/asyncHandler.js';
import { sameId } from '../utils/ids.js';
import { escapeRegex } from '../utils/text.js';
import { isOnline } from '../sockets/presence.js';
import { getIO } from '../sockets/io.js';
import { uploadImage } from '../utils/cloudinary.js';
import { hashPassword, verifyPassword } from '../utils/passwords.js';

/** Profile fields a user may edit about themselves. */
const EDITABLE_FIELDS = ['name', 'bio', 'nativeLanguage', 'learningLanguage', 'theme', 'avatarUrl'];

/** PATCH /api/users/me - update own profile (also used by onboarding). */
export async function updateMe(req, res) {
  const user = req.user;

  for (const field of EDITABLE_FIELDS) {
    if (req.body[field] !== undefined) user[field] = req.body[field];
  }

  // Completing onboarding requires the essentials.
  if (req.body.isOnboarded === true) {
    if (!user.name || !user.nativeLanguage || !user.learningLanguage) {
      return res.status(400).json({
        success: false,
        message: 'Display name, native language and learning language are required',
      });
    }
    user.isOnboarded = true;
  }

  await user.save();
  res.json({ success: true, data: { user: user.toPublicJSON() } });
}

/** Allowed avatar image payloads: PNG, JPEG or WebP as a base64 data URL. */
const AVATAR_DATA_URL = /^data:image\/(png|jpe?g|webp);base64,[A-Za-z0-9+/=]+$/;
const MAX_AVATAR_CHARS = 700_000; // ~500 KB after base64

/** POST /api/users/me/avatar { dataUrl } - upload and store a new avatar. */
export async function uploadAvatar(req, res) {
  const { dataUrl } = req.body;

  if (typeof dataUrl !== 'string' || !AVATAR_DATA_URL.test(dataUrl)) {
    throw httpError(400, 'Only PNG, JPEG or WebP images are allowed');
  }
  if (dataUrl.length > MAX_AVATAR_CHARS) {
    throw httpError(413, 'Avatar image is too large (max ~500 KB)');
  }

  const avatarUrl = await uploadImage(dataUrl);
  req.user.avatarUrl = avatarUrl;
  await req.user.save();

  res.json({ success: true, data: { user: req.user.toPublicJSON() } });
}

/** PUT /api/users/me/password { currentPassword, newPassword } */
export async function changePassword(req, res) {
  const { currentPassword, newPassword } = req.body;

  const user = await User.findById(req.user._id).select('+passwordHash');
  if (!user || !(await verifyPassword(currentPassword, user.passwordHash))) {
    throw httpError(401, 'Current password is incorrect');
  }
  if (currentPassword === newPassword) {
    throw httpError(400, 'New password must be different from the current one');
  }

  user.passwordHash = await hashPassword(newPassword);
  await user.save();

  res.json({ success: true, data: { message: 'Password updated' } });
}

/**
 * GET /api/users/search?q= - find people by display name.
 * Never returns users who blocked the caller, or users the caller blocked.
 */
export async function searchUsers(req, res) {
  const q = String(req.query.q ?? '').trim();
  if (q.length < 2) return res.json({ success: true, data: { users: [] } });

  const me = req.user;
  const users = await User.find({
    _id: { $ne: me._id, $nin: me.blockedUsers },
    blockedUsers: { $ne: me._id },
    name: new RegExp(escapeRegex(q), 'i'),
  }).limit(20);

  // Relation of each result to the caller, for the right action button.
  const ids = users.map((u) => u._id);
  const requests = await FriendRequest.find({
    $or: [
      { from: me._id, to: { $in: ids } },
      { from: { $in: ids }, to: me._id },
    ],
  });

  const relationByUser = new Map();
  for (const request of requests) {
    const otherId = sameId(request.from, me) ? String(request.to) : String(request.from);
    let relation = 'none';
    if (request.status === 'accepted') relation = 'friend';
    else if (request.status === 'pending') {
      relation = sameId(request.from, me) ? 'pending-out' : 'pending-in';
    }
    relationByUser.set(otherId, relation);
  }

  res.json({
    success: true,
    data: {
      users: users.map((user) => ({
        ...user.toCardJSON(),
        online: isOnline(user._id),
        relation: relationByUser.get(user._id.toString()) ?? 'none',
      })),
    },
  });
}

function assertObjectId(value, label = 'id') {
  if (!mongoose.isValidObjectId(value)) throw httpError(400, `Invalid ${label}`);
}

/** POST /api/users/:userId/block - blocking also removes any friendship. */
export async function blockUser(req, res) {
  const me = req.user;
  const { userId } = req.params;
  assertObjectId(userId, 'user id');

  if (sameId(userId, me)) throw httpError(400, 'You cannot block yourself');

  const target = await User.findById(userId);
  if (!target) throw httpError(404, 'User not found');

  if (!me.blockedUsers.some((id) => sameId(id, target))) {
    me.blockedUsers.push(target._id);
    await me.save();
  }

  await FriendRequest.deleteMany({
    $or: [
      { from: me._id, to: target._id },
      { from: target._id, to: me._id },
    ],
  });

  getIO()?.to(`user:${target._id}`).emit('friend:update', { type: 'blocked' });
  res.json({ success: true, data: { message: 'User blocked' } });
}

/** DELETE /api/users/:userId/block */
export async function unblockUser(req, res) {
  const me = req.user;
  const { userId } = req.params;
  assertObjectId(userId, 'user id');

  me.blockedUsers = me.blockedUsers.filter((id) => !sameId(id, userId));
  await me.save();

  res.json({ success: true, data: { message: 'User unblocked' } });
}
