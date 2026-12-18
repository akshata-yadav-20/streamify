import { Router } from 'express';
import {
  listConversations,
  openConversation,
  getMessages,
  createGroup,
  addMembers,
  leaveGroup,
  removeMember,
} from '../controllers/chatController.js';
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

router.post(
  '/group',
  validate({
    body: {
      name: { required: true, type: 'string', minLength: 2, maxLength: 60 },
      participantIds: { required: true, type: 'array' },
    },
  }),
  asyncHandler(createGroup)
);
router.patch('/:conversationId/participants', asyncHandler(addMembers));
router.delete('/:conversationId/participants/me', asyncHandler(leaveGroup));
router.delete('/:conversationId/participants/:userId', asyncHandler(removeMember));

router.get('/:conversationId/messages', asyncHandler(getMessages));

export { router as chatRoutes };
