import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import {
  updateMe,
  searchUsers,
  blockUser,
  unblockUser,
  uploadAvatar,
  changePassword,
} from '../controllers/userController.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const router = Router();

router.use(requireAuth);

// Uploads are expensive - keep them rare per user.
const uploadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { success: false, message: 'Too many uploads, please try again later' },
});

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

router.post(
  '/me/avatar',
  uploadLimiter,
  validate({ body: { dataUrl: { required: true, type: 'string', maxLength: 700000 } } }),
  asyncHandler(uploadAvatar)
);

router.put(
  '/me/password',
  validate({
    body: {
      currentPassword: { required: true, type: 'string', maxLength: 128 },
      newPassword: { required: true, type: 'string', minLength: 8, maxLength: 128 },
    },
  }),
  asyncHandler(changePassword)
);

router.post('/:userId/block', asyncHandler(blockUser));
router.delete('/:userId/block', asyncHandler(unblockUser));

export { router as userRoutes };
