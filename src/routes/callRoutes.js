import { Router } from 'express';
import { listCalls } from '../controllers/callController.js';
import { requireAuth } from '../middleware/auth.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const router = Router();

router.use(requireAuth);
router.get('/', asyncHandler(listCalls));

export { router as callRoutes };
