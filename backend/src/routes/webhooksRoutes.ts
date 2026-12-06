import { Router } from 'express';
import { messagingController } from '../controllers/messagingController';

const router = Router();

// Global SMS Status Callback (Twilio / MSG91 / Vonage)
router.post('/sms-status', messagingController.receiveSmsStatusWebhook);

// Meta WhatsApp Cloud API Webhook Verification & Delivery Status
router.get('/whatsapp', messagingController.verifyWhatsAppWebhook);
router.post('/whatsapp', messagingController.receiveWhatsAppWebhook);

export default router;
