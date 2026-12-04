import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db';
import { type AuthenticatedRequest, requireAuth } from '../middleware/auth';
import { validateBody } from '../middleware/validate';
import {
  cancelEmergencyAlert,
  confirmEmergencyAlert,
  createEmergencyAlert,
} from '../services/emergencyService';

const router = Router();

const detectSchema = z.object({
  triggerType: z.enum(['voice_ai', 'manual_sos', 'test_simulation']).default('manual_sos'),
  detectedKeyword: z.string().nullable().default(null),
  soundCategory: z.string().default('manual_trigger'),
  confidence: z.number().min(0).max(1).default(1),
  countdownSeconds: z.number().int().min(3).max(30).optional(),
  testMode: z.boolean().optional(),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
});

const confirmSchema = z.object({
  alertId: z.string().min(1),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
});

const cancelSchema = z.object({
  alertId: z.string().min(1),
  reason: z.string().max(240).optional(),
});

router.post('/detect', requireAuth, validateBody(detectSchema), async (req: AuthenticatedRequest, res, next) => {
  try {
    const body = req.body as z.infer<typeof detectSchema>;
    const alert = await createEmergencyAlert({
      userId: req.user!.userId,
      userName: req.user!.name,
      triggerType: body.triggerType,
      detectedKeyword: body.detectedKeyword,
      soundCategory: body.soundCategory,
      confidence: body.confidence,
      countdownSeconds: body.countdownSeconds,
      testMode: body.testMode,
      latitude: body.latitude,
      longitude: body.longitude,
    });

    res.status(201).json({ alert });
  } catch (err) {
    next(err);
  }
});

router.post('/confirm', requireAuth, validateBody(confirmSchema), async (req: AuthenticatedRequest, res, next) => {
  try {
    const body = req.body as z.infer<typeof confirmSchema>;
    const result = await confirmEmergencyAlert(
      req.user!.userId,
      req.user!.name,
      body.alertId,
      body.latitude,
      body.longitude
    );

    if (!result) {
      res.status(404).json({ error: 'Emergency alert not found', code: 'ALERT_NOT_FOUND' });
      return;
    }

    if ('alreadyCancelled' in result && result.alreadyCancelled) {
      res.status(409).json({
        error: 'Alert was already cancelled as a false alarm',
        code: 'ALERT_ALREADY_CANCELLED',
      });
      return;
    }

    res.json({ alert: result });
  } catch (err) {
    next(err);
  }
});

router.post('/cancel', requireAuth, validateBody(cancelSchema), async (req: AuthenticatedRequest, res, next) => {
  try {
    const body = req.body as z.infer<typeof cancelSchema>;
    const result = await cancelEmergencyAlert(
      req.user!.userId,
      body.alertId,
      body.reason || 'Cancelled by user during safety countdown'
    );

    if (!result) {
      res.status(404).json({ error: 'Emergency alert not found', code: 'ALERT_NOT_FOUND' });
      return;
    }

    res.json({ alert: result });
  } catch (err) {
    next(err);
  }
});

router.get('/history', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const userId = req.user!.userId;
    const db = getDb();
    const statusFilter = typeof req.query.status === 'string' ? req.query.status : undefined;
    const search = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : undefined;

    const alertsRes = await db.query<{
      id: string;
      detection_event_id: string | null;
      trigger_type: string;
      detected_keyword: string | null;
      sound_category: string;
      confidence: number;
      status: string;
      countdown_seconds: number;
      test_mode: boolean | number;
      latitude: number | null;
      longitude: number | null;
      maps_url: string | null;
      cancellation_reason: string | null;
      triggered_at: string;
      resolved_at: string | null;
    }>('SELECT * FROM emergency_alerts WHERE user_id = $1 ORDER BY triggered_at DESC LIMIT 100', [userId]);

    let alerts = await Promise.all(
      alertsRes.rows.map(async (a) => {
        const deliveriesRes = await db.query('SELECT * FROM alert_deliveries WHERE alert_id = $1', [
          a.id,
        ]);
        return {
          id: a.id,
          detectionEventId: a.detection_event_id,
          triggerType: a.trigger_type,
          detectedKeyword: a.detected_keyword,
          soundCategory: a.sound_category,
          confidence: Number(a.confidence),
          status: a.status,
          countdownSeconds: Number(a.countdown_seconds),
          testMode: Boolean(a.test_mode),
          latitude: a.latitude !== null ? Number(a.latitude) : null,
          longitude: a.longitude !== null ? Number(a.longitude) : null,
          mapsUrl: a.maps_url,
          cancellationReason: a.cancellation_reason,
          triggeredAt: a.triggered_at,
          resolvedAt: a.resolved_at,
          deliveries: deliveriesRes.rows.map((d) => ({
            id: d.id,
            contactId: d.contact_id,
            contactName: d.contact_name,
            channel: d.channel,
            provider: d.provider,
            status: d.status,
            providerMessageId: d.provider_message_id,
            errorMessage: d.error_message,
            attemptedAt: d.attempted_at,
          })),
        };
      })
    );

    if (statusFilter && statusFilter !== 'all') {
      alerts = alerts.filter((a) => a.status === statusFilter);
    }
    if (search) {
      alerts = alerts.filter(
        (a) =>
          (a.detectedKeyword || '').toLowerCase().includes(search) ||
          a.soundCategory.toLowerCase().includes(search) ||
          a.status.toLowerCase().includes(search)
      );
    }

    res.json({ alerts, total: alerts.length });
  } catch (err) {
    next(err);
  }
});

export default router;
