import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { uploadAttachment } from '../controllers/uploadController.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const router = Router();

const uploadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { success: false, message: 'Too many uploads, please try again later' },
});

router.post(
  '/',
  requireAuth,
  uploadLimiter,
  validate({
    body: {
      dataUrl: { required: true, type: 'string', maxLength: 14_000_000 },
      name: { type: 'string', maxLength: 120 },
    },
  }),
  asyncHandler(uploadAttachment)
);

export { router as uploadRoutes };
