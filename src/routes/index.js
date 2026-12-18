import { Router } from 'express';
import { authRoutes } from './authRoutes.js';
import { userRoutes } from './userRoutes.js';
import { friendRoutes } from './friendRoutes.js';
import { chatRoutes } from './chatRoutes.js';
import { webrtcRoutes } from './webrtcRoutes.js';
import { callRoutes } from './callRoutes.js';

const router = Router();

router.use('/auth', authRoutes);
router.use('/users', userRoutes);
router.use('/friends', friendRoutes);
router.use('/conversations', chatRoutes);
router.use('/webrtc', webrtcRoutes);
router.use('/calls', callRoutes);

export { router as apiRoutes };
