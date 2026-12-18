import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { register, login, logout, me } from '../controllers/authController.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { isProduction } from '../config/env.js';

const router = Router();

// Stricter than the global limiter - auth endpoints are brute-force targets.
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: isProduction ? 20 : 200,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { success: false, message: 'Too many attempts, please try again later' },
});

const emailRule = { required: true, type: 'email', maxLength: 254 };
const passwordRule = { required: true, type: 'string', minLength: 8, maxLength: 128 };

router.post(
  '/register',
  authLimiter,
  validate({ body: { email: emailRule, password: passwordRule } }),
  asyncHandler(register)
);
router.post(
  '/login',
  authLimiter,
  validate({ body: { email: emailRule, password: passwordRule } }),
  asyncHandler(login)
);
router.post('/logout', asyncHandler(logout));
router.get('/me', requireAuth, asyncHandler(me));

export { router as authRoutes };
