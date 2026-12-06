import { Router } from 'express';
import { messagingController, sosActivateSchema } from '../controllers/messagingController';
import { requireAuth } from '../middleware/auth';
import { sosActivateRateLimiter } from '../middleware/rateLimiter';
import { validateBody } from '../middleware/validate';

const router = Router();

router.post(
  '/activate',
  requireAuth,
  sosActivateRateLimiter,
  validateBody(sosActivateSchema),
  messagingController.activateSos
);

export default router;
