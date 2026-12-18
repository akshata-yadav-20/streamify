import { Router } from 'express';
import { updateMe } from '../controllers/userController.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const router = Router();

router.patch(
  '/me',
  requireAuth,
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

export { router as userRoutes };
