import { Router } from 'express';
import {
  bulkMessagingSchema,
  directMessagingSchema,
  messagingController,
  previewMessagingSchema,
} from '../controllers/messagingController';
import { requireAuth } from '../middleware/auth';
import { bulkMessagingRateLimiter, messagingRateLimiter } from '../middleware/rateLimiter';
import { validateBody } from '../middleware/validate';

const router = Router();

router.get('/health', requireAuth, messagingController.health);
router.post('/preview', requireAuth, validateBody(previewMessagingSchema), messagingController.preview);

router.post(
  '/send-sms',
  requireAuth,
  messagingRateLimiter,
  validateBody(directMessagingSchema),
  messagingController.sendSms
);
router.post(
  '/send-whatsapp',
  requireAuth,
  messagingRateLimiter,
  validateBody(directMessagingSchema),
  messagingController.sendWhatsApp
);
router.post(
  '/send-both',
  requireAuth,
  messagingRateLimiter,
  validateBody(directMessagingSchema),
  messagingController.sendBoth
);
router.post(
  '/send-bulk',
  requireAuth,
  bulkMessagingRateLimiter,
  validateBody(bulkMessagingSchema),
  messagingController.sendBulk
);

router.get('/status/:messageId', requireAuth, messagingController.getStatus);
router.get('/history', requireAuth, messagingController.getHistory);

export default router;
