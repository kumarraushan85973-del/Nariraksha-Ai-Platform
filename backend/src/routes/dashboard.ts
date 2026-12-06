import { Router } from 'express';
import { z } from 'zod';
import { env } from '../config/env';
import { getDb } from '../db';
import { type AuthenticatedRequest, requireAuth } from '../middleware/auth';
import { validateBody } from '../middleware/validate';
import { aiOrchestrator } from '../services/ai/aiOrchestrator';
import { getLatestLocation, getSosLocationTrail, getUserSettings } from '../services/emergencyService';
import { getEvidenceForAlert, listAllEvidenceForUser } from '../services/evidenceService';
import { notificationService } from '../services/notifications/notificationService';

const router = Router();

const settingsUpdateSchema = z.object({
  customKeywords: z.array(z.string().trim().min(2).max(50)).max(25).optional(),
  confidenceThreshold: z.number().min(0.35).max(0.95).optional(),
  countdownSeconds: z.number().int().min(5).max(30).optional(),
  activeAiProvider: z.enum(['local_fallback', 'gemini', 'openai', 'custom_http']).optional(),
  consentCloudAudio: z.boolean().optional(),
  autoRecordSosEvidence: z.boolean().optional(),
  autoShareLiveLocation: z.boolean().optional(),
  sosRecordingDurationSeconds: z.number().int().min(30).max(600).optional(),
  testMode: z.boolean().optional(),
  preferredLanguage: z.enum(['en', 'hi', 'bilingual']).optional(),
});

router.get('/dashboard', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const userId = req.user!.userId;
    const db = getDb();

    const [
      settings,
      latestLocation,
      contactsRes,
      activeSessionRes,
      recentAlertsRes,
      recentDetectionsRes,
      statsEventsRes,
      statsAlertsRes,
      aiHealth,
      recentEvidence,
    ] = await Promise.all([
      getUserSettings(userId),
      getLatestLocation(userId),
      db.query('SELECT * FROM trusted_contacts WHERE user_id = $1 ORDER BY created_at DESC', [userId]),
      db.query(
        "SELECT * FROM voice_sessions WHERE user_id = $1 AND status = 'active' ORDER BY started_at DESC LIMIT 1",
        [userId]
      ),
      db.query('SELECT * FROM emergency_alerts WHERE user_id = $1 ORDER BY triggered_at DESC LIMIT 10', [
        userId,
      ]),
      db.query('SELECT * FROM detection_events WHERE user_id = $1 ORDER BY created_at DESC LIMIT 15', [
        userId,
      ]),
      db.query<{ total: number; avg_latency: number | null }>(
        'SELECT COUNT(*) as total, AVG(analysis_latency_ms) as avg_latency FROM detection_events WHERE user_id = $1',
        [userId]
      ),
      db.query<{ status: string; count: number }>(
        'SELECT status, COUNT(*) as count FROM emergency_alerts WHERE user_id = $1 GROUP BY status',
        [userId]
      ),
      aiOrchestrator.getAllHealth(),
      listAllEvidenceForUser(userId),
    ]);

    const alertStatusCounts: Record<string, number> = {};
    for (const row of statsAlertsRes.rows) {
      alertStatusCounts[row.status] = Number(row.count);
    }

    const totalDetections = Number(statsEventsRes.rows[0]?.total || 0);
    const avgDetectionLatencyMs = Math.round(Number(statsEventsRes.rows[0]?.avg_latency || 0));
    const confirmedEmergencies =
      (alertStatusCounts.confirmed_dispatched || 0) + (alertStatusCounts.dispatch_partial_failure || 0);
    const cancelledFalseAlarms = alertStatusCounts.cancelled_false_alarm || 0;

    const contacts = contactsRes.rows.map((c) => ({
      id: c.id,
      name: c.name,
      phone: c.phone,
      email: c.email,
      relationship: c.relationship,
      preferredMethod: c.preferred_method,
      isTestContact: Boolean(c.is_test_contact),
      shareLiveGps: c.share_live_gps === undefined ? true : Boolean(c.share_live_gps),
      createdAt: c.created_at,
    }));

    const recentAlerts = await Promise.all(
      recentAlertsRes.rows.map(async (a) => {
        const [deliv, evidence, locationTrail] = await Promise.all([
          db.query('SELECT * FROM alert_deliveries WHERE alert_id = $1', [a.id]),
          getEvidenceForAlert(String(a.id)),
          getSosLocationTrail(String(a.id)),
        ]);
        return {
          id: a.id,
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
          deliveries: deliv.rows.map((d) => ({
            id: d.id,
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

    const activeSession = activeSessionRes.rows[0]
      ? {
          id: activeSessionRes.rows[0].id,
          status: activeSessionRes.rows[0].status,
          language: activeSessionRes.rows[0].language,
          aiProvider: activeSessionRes.rows[0].ai_provider,
          micPermission: activeSessionRes.rows[0].mic_permission,
          startedAt: activeSessionRes.rows[0].started_at,
        }
      : null;

    res.json({
      user: req.user,
      settings,
      systemStatus: {
        backendOnline: true,
        databaseClient: db.client,
        prototypeTestMode: settings.testMode,
        voiceMonitoringActive: Boolean(activeSession),
        activeSession,
        activeAiProvider: settings.activeAiProvider,
      },
      latestLocation,
      trustedContacts: contacts,
      recentAlerts,
      recentEvidence,
      recentDetections: recentDetectionsRes.rows.map((d) => ({
        id: d.id,
        transcript: d.transcript,
        detectedKeyword: d.detected_keyword,
        soundCategory: d.sound_category,
        confidence: Number(d.confidence),
        threshold: Number(d.threshold),
        isEmergencyTriggered: Boolean(d.is_emergency_triggered),
        providerUsed: d.provider_used,
        analysisLatencyMs: Number(d.analysis_latency_ms),
        reasoning: d.reasoning,
        createdAt: d.created_at,
      })),
      analytics: {
        totalDetections,
        confirmedEmergencies,
        cancelledFalseAlarms,
        avgDetectionLatencyMs,
      },
      integrations: {
        aiProviders: aiHealth,
        notificationProviders: notificationService.getAllHealth(),
      },
    });
  } catch (err) {
    next(err);
  }
});

router.get('/system/status', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const db = getDb();
    const userId = req.user!.userId;
    const [settings, activeSessionRes, aiHealth] = await Promise.all([
      getUserSettings(userId),
      db.query(
        "SELECT id, status, language, ai_provider, mic_permission, started_at FROM voice_sessions WHERE user_id = $1 AND status = 'active' ORDER BY started_at DESC LIMIT 1",
        [userId]
      ),
      aiOrchestrator.getAllHealth(),
    ]);

    res.json({
      service: 'NariRaksha AI Backend',
      status: 'operational',
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.round(process.uptime()),
      databaseClient: db.client,
      prototypeTestMode: settings.testMode,
      envPrototypeTestMode: env.prototypeTestMode,
      activeAiProvider: settings.activeAiProvider,
      voiceSession: activeSessionRes.rows[0] || null,
      aiProviders: aiHealth,
      notificationProviders: notificationService.getAllHealth(),
    });
  } catch (err) {
    next(err);
  }
});

router.get('/settings', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const settings = await getUserSettings(req.user!.userId);
    res.json({ settings });
  } catch (err) {
    next(err);
  }
});

router.put('/settings', requireAuth, validateBody(settingsUpdateSchema), async (req: AuthenticatedRequest, res, next) => {
  try {
    const userId = req.user!.userId;
    const current = await getUserSettings(userId);
    const updates = req.body as z.infer<typeof settingsUpdateSchema>;

    const nextSettings = {
      customKeywords: updates.customKeywords ?? current.customKeywords,
      confidenceThreshold: updates.confidenceThreshold ?? current.confidenceThreshold,
      countdownSeconds: updates.countdownSeconds ?? current.countdownSeconds,
      activeAiProvider: updates.activeAiProvider ?? current.activeAiProvider,
      consentCloudAudio: updates.consentCloudAudio ?? current.consentCloudAudio,
      autoRecordSosEvidence: updates.autoRecordSosEvidence ?? current.autoRecordSosEvidence,
      autoShareLiveLocation: updates.autoShareLiveLocation ?? current.autoShareLiveLocation,
      sosRecordingDurationSeconds:
        updates.sosRecordingDurationSeconds ?? current.sosRecordingDurationSeconds,
      testMode: updates.testMode ?? current.testMode,
      preferredLanguage: updates.preferredLanguage ?? current.preferredLanguage,
    };

    const db = getDb();
    const now = new Date().toISOString();
    const existingSettings = await db.query<{ user_id: string }>(
      'SELECT user_id FROM user_settings WHERE user_id = $1 LIMIT 1',
      [userId]
    );

    if (existingSettings.rows.length === 0) {
      await db.query(
        `INSERT INTO user_settings (
          user_id, custom_keywords_json, confidence_threshold, countdown_seconds,
          active_ai_provider, consent_cloud_audio, auto_record_sos_evidence,
          auto_share_live_location, sos_recording_duration_seconds,
          test_mode, preferred_language, updated_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          userId,
          JSON.stringify(nextSettings.customKeywords),
          nextSettings.confidenceThreshold,
          nextSettings.countdownSeconds,
          nextSettings.activeAiProvider,
          nextSettings.consentCloudAudio,
          nextSettings.autoRecordSosEvidence,
          nextSettings.autoShareLiveLocation,
          nextSettings.sosRecordingDurationSeconds,
          nextSettings.testMode,
          nextSettings.preferredLanguage,
          now,
        ]
      );
    } else {
      await db.query(
        `UPDATE user_settings
         SET custom_keywords_json = $1, confidence_threshold = $2, countdown_seconds = $3,
             active_ai_provider = $4, consent_cloud_audio = $5, auto_record_sos_evidence = $6,
             auto_share_live_location = $7, sos_recording_duration_seconds = $8,
             test_mode = $9, preferred_language = $10, updated_at = $11
         WHERE user_id = $12`,
        [
          JSON.stringify(nextSettings.customKeywords),
          nextSettings.confidenceThreshold,
          nextSettings.countdownSeconds,
          nextSettings.activeAiProvider,
          nextSettings.consentCloudAudio,
          nextSettings.autoRecordSosEvidence,
          nextSettings.autoShareLiveLocation,
          nextSettings.sosRecordingDurationSeconds,
          nextSettings.testMode,
          nextSettings.preferredLanguage,
          now,
          userId,
        ]
      );
    }

    res.json({ settings: { userId, ...nextSettings } });
  } catch (err) {
    next(err);
  }
});

export default router;
