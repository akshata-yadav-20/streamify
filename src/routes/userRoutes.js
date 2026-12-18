import { Router } from 'express';
import { updateMe, searchUsers, blockUser, unblockUser } from '../controllers/userController.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const router = Router();

router.use(requireAuth);

router.get('/search', asyncHandler(searchUsers));

router.patch(
  '/me',
  validate({
    body: {
      name: { type: 'string', minLength: 2, maxLength: 40 },
      bio: { type: 'string', maxLength: 280 },
      nativeLanguage: { type: 'string', maxLength: 40 },
      learningLanguage: { type: 'string', maxLength: 40 },
      theme: { type: 'string', oneOf: ['light', 'dark', 'system'] },
      avatarUrl: { type: 'string', maxLength: 500 },
      isOnboarded: { type: 'boolean' },
    },
  }),
  asyncHandler(updateMe)
);

router.post('/:userId/block', asyncHandler(blockUser));
router.delete('/:userId/block', asyncHandler(unblockUser));

export { router as userRoutes };
