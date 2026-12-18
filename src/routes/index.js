import { Router } from 'express';
import { authRoutes } from './authRoutes.js';
import { userRoutes } from './userRoutes.js';
import { friendRoutes } from './friendRoutes.js';
import { chatRoutes } from './chatRoutes.js';

const router = Router();

router.use('/auth', authRoutes);
router.use('/users', userRoutes);
router.use('/friends', friendRoutes);
router.use('/conversations', chatRoutes);

export { router as apiRoutes };
