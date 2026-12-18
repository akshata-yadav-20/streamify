import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { env } from '../config/env.js';

const router = Router();

/**
 * GET /api/webrtc/ice-servers
 * STUN/TURN configuration never lives in frontend code - TURN credentials
 * stay in the environment and are handed out only to authenticated users.
 */
router.get('/ice-servers', requireAuth, (_req, res) => {
  const iceServers = [{ urls: env.webrtc.stunUrls }];

  if (env.webrtc.turnUrl) {
    iceServers.push({
      urls: env.webrtc.turnUrl,
      username: env.webrtc.turnUsername,
      credential: env.webrtc.turnCredential,
    });
  }

  res.json({ success: true, data: { iceServers } });
});

export { router as webrtcRoutes };
