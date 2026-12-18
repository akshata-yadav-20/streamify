import crypto from 'node:crypto';
import { Meeting } from '../models/Meeting.js';
import { User } from '../models/User.js';
import { httpError } from '../utils/asyncHandler.js';
import { signToken, authCookieOptions, AUTH_COOKIE } from '../utils/token.js';

/**
 * Meeting links: an authenticated user creates a room link, anyone with the
 * link can join - guests get a lightweight temporary account so the whole
 * app (socket auth, calls) works unchanged.
 */

function generateRoomCode() {
  return crypto.randomBytes(6).toString('hex'); // 12 chars
}

async function findActiveMeeting(roomCode) {
  const meeting = await Meeting.findOne({ roomCode, isActive: true }).populate('hostId');
  if (!meeting) throw httpError(404, 'Meeting not found or no longer active');
  return meeting;
}

function meetingJSON(meeting) {
  return {
    roomCode: meeting.roomCode,
    isActive: meeting.isActive,
    host: meeting.hostId?.toCardJSON?.() ?? null,
    createdAt: meeting.createdAt,
  };
}

/** POST /api/meetings - create (or reuse) my active meeting link. */
export async function createMeeting(req, res) {
  let meeting = await Meeting.findOne({ hostId: req.user._id, isActive: true });
  if (!meeting) {
    meeting = await Meeting.create({ hostId: req.user._id, roomCode: generateRoomCode() });
  }
  await meeting.populate('hostId');

  res.status(201).json({
    success: true,
    data: {
      meeting: meetingJSON(meeting),
      url: `/meet.html?room=${meeting.roomCode}`,
    },
  });
}

/** GET /api/meetings/:roomCode - public info for the join page. */
export async function getMeeting(req, res) {
  const meeting = await findActiveMeeting(String(req.params.roomCode ?? ''));
  res.json({ success: true, data: { meeting: meetingJSON(meeting) } });
}

/**
 * POST /api/meetings/:roomCode/join { guestName? }
 * Signed-in users join as themselves; guests get a temporary account + cookie.
 */
export async function joinMeeting(req, res) {
  const meeting = await findActiveMeeting(String(req.params.roomCode ?? ''));

  if (req.user) {
    return res.json({
      success: true,
      data: { user: req.user.toPublicJSON(), meeting: meetingJSON(meeting) },
    });
  }

  const guestName = String(req.body?.guestName ?? '').trim();
  if (guestName.length < 2 || guestName.length > 30) {
    throw httpError(400, 'Your name must be 2-30 characters');
  }

  const guest = await User.create({
    name: guestName,
    email: `guest-${crypto.randomUUID()}@guest.streamify.invalid`,
    passwordHash: crypto.randomBytes(32).toString('hex'), // unusable - guests never log in
    isGuest: true,
    isOnboarded: true,
  });

  res.cookie(AUTH_COOKIE, signToken(guest._id), authCookieOptions());
  res.status(201).json({
    success: true,
    data: { user: guest.toPublicJSON(), meeting: meetingJSON(meeting) },
  });
}
