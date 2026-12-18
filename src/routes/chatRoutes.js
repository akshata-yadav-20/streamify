import { Router } from 'express';
import { listConversations, openConversation, getMessages } from '../controllers/chatController.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const router = Router();

router.use(requireAuth);

router.get('/', asyncHandler(listConversations));
router.post(
  '/',
  validate({ body: { userId: { required: true, type: 'string', maxLength: 64 } } }),
  asyncHandler(openConversation)
);
router.get('/:conversationId/messages', asyncHandler(getMessages));

export { router as chatRoutes };
