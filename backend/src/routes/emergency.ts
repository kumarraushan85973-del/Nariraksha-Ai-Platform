import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db';
import { type AuthenticatedRequest, requireAuth } from '../middleware/auth';
import { validateBody } from '../middleware/validate';
import {
  cancelEmergencyAlert,
  confirmEmergencyAlert,
  createEmergencyAlert,
  getSosLocationTrail,
  recordLiveSosLocation,
  updateEmergencyGpsRecipients,
} from '../services/emergencyService';
import {
  deleteEvidence,
  getEvidenceFile,
  getEvidenceForAlert,
  listAllEvidenceForUser,
  saveSosEvidence,
} from '../services/evidenceService';
import { isAllowedMediaMimeType } from '../utils/security';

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
  liveGpsContactIds: z.array(z.string().min(1)).optional(),
});

const confirmSchema = z.object({
  alertId: z.string().min(1),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
  liveGpsContactIds: z.array(z.string().min(1)).optional(),
  additionalRecipients: z
    .array(
      z.object({
        phone: z.string().trim().min(5).max(28),
        countryCode: z.string().trim().length(2).optional(),
        name: z.string().trim().max(80).nullable().optional(),
        channels: z.array(z.enum(['sms', 'whatsapp'])).min(1).max(2).optional(),
        consentConfirmed: z.boolean(),
      })
    )
    .max(10)
    .optional(),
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
      liveGpsContactIds: body.liveGpsContactIds,
    });

    res.status(201).json({ alert });
  } catch (err) {
    next(err);
  }
});

router.post('/confirm', requireAuth, validateBody(confirmSchema), async (req: AuthenticatedRequest, res, next) => {
  try {
    const body = req.body as z.infer<typeof confirmSchema>;
    if (body.additionalRecipients?.some((r) => !r.consentConfirmed)) {
      res.status(400).json({
        error: 'Authorization/consent must be confirmed for manually added recipients.',
        code: 'CONSENT_REQUIRED',
      });
      return;
    }
    const result = await confirmEmergencyAlert(
      req.user!.userId,
      req.user!.name,
      body.alertId,
      body.latitude,
      body.longitude,
      body.liveGpsContactIds,
      body.additionalRecipients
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
        const [deliveriesRes, evidence, locationTrail] = await Promise.all([
          db.query('SELECT * FROM alert_deliveries WHERE alert_id = $1', [a.id]),
          getEvidenceForAlert(a.id),
          getSosLocationTrail(a.id),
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
          evidence,
          locationTrail,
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

const uploadEvidenceSchema = z.object({
  mediaType: z.enum(['video_audio', 'audio_only']),
  mimeType: z
    .string()
    .min(3)
    .max(80)
    .refine((val) => isAllowedMediaMimeType(val), {
      message: 'Unsupported or unsafe media MIME type. Allowed: video/webm, video/mp4, audio/webm, audio/mp4, audio/ogg.',
    }),
  dataBase64: z.string().min(8).max(65_000_000),
  durationMs: z.number().min(0).max(600_000).default(0),
});

router.post(
  '/:alertId/evidence',
  requireAuth,
  validateBody(uploadEvidenceSchema),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const body = req.body as z.infer<typeof uploadEvidenceSchema>;
      const evidence = await saveSosEvidence({
        userId: req.user!.userId,
        alertId: String(req.params.alertId),
        mediaType: body.mediaType,
        mimeType: body.mimeType,
        dataBase64: body.dataBase64,
        durationMs: body.durationMs,
      });
      res.status(201).json({ evidence });
    } catch (err) {
      if (err instanceof Error && err.message === 'ALERT_NOT_FOUND') {
        res.status(404).json({ error: 'Emergency alert not found', code: 'ALERT_NOT_FOUND' });
        return;
      }
      if (err instanceof Error && err.message === 'ALERT_CANCELLED') {
        res.status(409).json({
          error: 'Cannot attach evidence to a cancelled false alarm',
          code: 'ALERT_ALREADY_CANCELLED',
        });
        return;
      }
      if (
        err instanceof Error &&
        (err.message === 'UNSUPPORTED_MEDIA_TYPE' ||
          err.message === 'INVALID_BASE64_MEDIA' ||
          err.message === 'EMPTY_MEDIA_BUFFER')
      ) {
        res.status(400).json({ error: 'Invalid media payload or MIME type', code: err.message });
        return;
      }
      if (err instanceof Error && err.message === 'MEDIA_TOO_LARGE') {
        res.status(413).json({ error: 'Recorded evidence exceeds maximum allowed size', code: 'MEDIA_TOO_LARGE' });
        return;
      }
      next(err);
    }
  }
);

router.get('/evidence', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const items = await listAllEvidenceForUser(req.user!.userId);
    const mediaType = typeof req.query.mediaType === 'string' ? req.query.mediaType : undefined;
    const filtered =
      mediaType && mediaType !== 'all'
        ? items.filter((item) => item.mediaType === mediaType)
        : items;
    res.json({ evidence: filtered, total: filtered.length });
  } catch (err) {
    next(err);
  }
});

router.get('/evidence/:evidenceId', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const file = await getEvidenceFile(req.user!.userId, String(req.params.evidenceId));
    if (!file) {
      res.status(404).json({ error: 'Evidence recording not found', code: 'EVIDENCE_NOT_FOUND' });
      return;
    }
    const ext = file.mimeType.includes('mp4') ? 'mp4' : file.mimeType.includes('ogg') ? 'ogg' : 'webm';
    res.sendFile(file.filePath, {
      headers: {
        'Content-Type': file.mimeType,
        'Content-Disposition': `inline; filename="nariraksha-evidence-${file.id}.${ext}"`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    next(err);
  }
});

router.delete('/evidence/:evidenceId', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const deleted = await deleteEvidence(req.user!.userId, String(req.params.evidenceId));
    if (!deleted) {
      res.status(404).json({ error: 'Evidence recording not found', code: 'EVIDENCE_NOT_FOUND' });
      return;
    }
    res.json({ deleted: true, id: req.params.evidenceId });
  } catch (err) {
    next(err);
  }
});

const liveLocationSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  accuracy: z.number().min(0).max(100000).nullable().optional(),
  source: z.enum(['browser_gps', 'manual_fallback', 'demo_preset']).default('browser_gps'),
});

router.post(
  '/:alertId/location',
  requireAuth,
  validateBody(liveLocationSchema),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const body = req.body as z.infer<typeof liveLocationSchema>;
      const result = await recordLiveSosLocation({
        userId: req.user!.userId,
        alertId: String(req.params.alertId),
        latitude: body.latitude,
        longitude: body.longitude,
        accuracy: body.accuracy,
        source: body.source,
      });

      if ('error' in result) {
        if (result.error === 'ALERT_NOT_FOUND') {
          res.status(404).json({ error: 'Emergency alert not found', code: 'ALERT_NOT_FOUND' });
          return;
        }
        res.status(409).json({
          error: 'Cannot share live location for a cancelled false alarm',
          code: 'ALERT_ALREADY_CANCELLED',
        });
        return;
      }

      res.status(201).json({ point: result.point });
    } catch (err) {
      next(err);
    }
  }
);

router.get('/:alertId/location-trail', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const db = getDb();
    const alertRes = await db.query(
      'SELECT id FROM emergency_alerts WHERE id = $1 AND user_id = $2',
      [req.params.alertId, req.user!.userId]
    );
    if (alertRes.rows.length === 0) {
      res.status(404).json({ error: 'Emergency alert not found', code: 'ALERT_NOT_FOUND' });
      return;
    }
    const trail = await getSosLocationTrail(String(req.params.alertId));
    res.json({ trail });
  } catch (err) {
    next(err);
  }
});

const gpsRecipientsSchema = z.object({
  contactIds: z.array(z.string().min(1)),
});

router.put(
  '/:alertId/gps-recipients',
  requireAuth,
  validateBody(gpsRecipientsSchema),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const body = req.body as z.infer<typeof gpsRecipientsSchema>;
      const updated = await updateEmergencyGpsRecipients(
        req.user!.userId,
        String(req.params.alertId),
        body.contactIds
      );
      if (!updated) {
        res.status(404).json({ error: 'Emergency alert not found', code: 'ALERT_NOT_FOUND' });
        return;
      }
      res.json(updated);
    } catch (err) {
      next(err);
    }
  }
);

export default router;
