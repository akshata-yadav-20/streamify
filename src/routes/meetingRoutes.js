import { Router } from 'express';
import { createMeeting, getMeeting, joinMeeting } from '../controllers/meetingController.js';
import { requireAuth, optionalAuth } from '../middleware/auth.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const router = Router();

router.post('/', requireAuth, asyncHandler(createMeeting));
router.get('/:roomCode', asyncHandler(getMeeting));
router.post('/:roomCode/join', optionalAuth, asyncHandler(joinMeeting));

export { router as meetingRoutes };
