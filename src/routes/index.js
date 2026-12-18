import { Router } from 'express';
import { authRoutes } from './authRoutes.js';
import { userRoutes } from './userRoutes.js';
import { friendRoutes } from './friendRoutes.js';
import { chatRoutes } from './chatRoutes.js';
import { webrtcRoutes } from './webrtcRoutes.js';
import { callRoutes } from './callRoutes.js';
import { uploadRoutes } from './uploadRoutes.js';
import { meetingRoutes } from './meetingRoutes.js';

const router = Router();

router.use('/auth', authRoutes);
router.use('/users', userRoutes);
router.use('/friends', friendRoutes);
router.use('/conversations', chatRoutes);
router.use('/webrtc', webrtcRoutes);
router.use('/calls', callRoutes);
router.use('/uploads', uploadRoutes);
router.use('/meetings', meetingRoutes);

export { router as apiRoutes };
