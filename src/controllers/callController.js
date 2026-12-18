import { CallLog } from '../models/CallLog.js';

/** GET /api/calls - recent call history for the signed-in user. */
export async function listCalls(req, res) {
  const calls = await CallLog.find({ participants: req.user._id })
    .sort({ startedAt: -1 })
    .limit(50)
    .populate('caller participants');

  res.json({
    success: true,
    data: {
      calls: calls.map((call) => ({
        id: call._id.toString(),
        caller: call.caller?.toCardJSON?.() ?? null,
        participants: call.participants
          .map((p) => (p?.toCardJSON ? p.toCardJSON() : null))
          .filter(Boolean),
        type: call.type,
        status: call.status,
        startedAt: call.startedAt,
        endedAt: call.endedAt,
        duration: call.duration,
      })),
    },
  });
}
