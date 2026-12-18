import { Router } from 'express';
import {
  listFriends,
  listRequests,
  sendRequest,
  acceptRequest,
  declineRequest,
  cancelRequest,
  removeFriend,
} from '../controllers/friendController.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const router = Router();

router.use(requireAuth);

router.get('/', asyncHandler(listFriends));
router.get('/requests', asyncHandler(listRequests));

router.post(
  '/requests',
  validate({ body: { userId: { required: true, type: 'string', maxLength: 64 } } }),
  asyncHandler(sendRequest)
);
router.post('/requests/:requestId/accept', asyncHandler(acceptRequest));
router.post('/requests/:requestId/decline', asyncHandler(declineRequest));
router.delete('/requests/:requestId', asyncHandler(cancelRequest));

router.delete('/:userId', asyncHandler(removeFriend));

export { router as friendRoutes };
