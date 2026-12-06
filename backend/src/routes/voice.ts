import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { z } from 'zod';
import { logger } from '../config/logger';
import { getDb } from '../db';
import { type AuthenticatedRequest, requireAuth } from '../middleware/auth';
import { validateBody } from '../middleware/validate';
import { aiOrchestrator } from '../services/ai/aiOrchestrator';
import type { AiProviderId } from '../services/ai/types';
import { createEmergencyAlert, getUserSettings } from '../services/emergencyService';
import { emitToUser } from '../services/socketService';
import { parseBoundedLimit } from '../utils/security';

const router = Router();

const startSessionSchema = z.object({
  language: z.enum(['en', 'hi', 'bilingual']).default('bilingual'),
  aiProvider: z.enum(['local_fallback', 'gemini', 'openai', 'custom_http']).optional(),
  micPermission: z.enum(['granted', 'denied', 'prompt', 'simulated', 'unknown']).default('granted'),
});

const stopSessionSchema = z.object({
  sessionId: z.string().optional(),
});

const analyzeSchema = z.object({
  sessionId: z.string().optional(),
  transcript: z.string().max(1000).default(''),
  language: z.enum(['en', 'hi', 'bilingual']).optional(),
  aiProvider: z.enum(['local_fallback', 'gemini', 'openai', 'custom_http']).optional(),
  autoTriggerAlert: z.boolean().default(true),
  keywordOnlyMode: z.boolean().optional(),
  customKeywordsOnly: z.boolean().optional(),
  audioBase64Wav: z.string().max(2_000_000).optional(),
  acousticFeatures: z.object({
    rmsEnergy: z.number().min(0).max(1),
    peakAmplitude: z.number().min(0).max(1),
    zeroCrossingRate: z.number().min(0).max(1),
    spectralCentroidHz: z.number().min(0).max(20000),
    highFreqRatio: z.number().min(0).max(1),
    crestFactor: z.number().min(0).max(30),
    onsetSpikeScore: z.number().min(0).max(1),
    durationMs: z.number().min(50).max(30000).default(1500),
  }),
});

router.post('/session/start', requireAuth, validateBody(startSessionSchema), async (req: AuthenticatedRequest, res, next) => {
  try {
    const userId = req.user!.userId;
    const db = getDb();
    const settings = await getUserSettings(userId);
    const body = req.body as z.infer<typeof startSessionSchema>;

    // Close any lingering active session cleanly
    await db.query(
      "UPDATE voice_sessions SET status = 'stopped', stopped_at = $1 WHERE user_id = $2 AND status = 'active'",
      [new Date().toISOString(), userId]
    );

    const sessionId = uuidv4();
    const startedAt = new Date().toISOString();
    const aiProvider = body.aiProvider || settings.activeAiProvider;

    await db.query(
      `INSERT INTO voice_sessions (id, user_id, status, language, ai_provider, mic_permission, started_at)
       VALUES ($1, $2, 'active', $3, $4, $5, $6)`,
      [sessionId, userId, body.language, aiProvider, body.micPermission, startedAt]
    );

    const session = {
      id: sessionId,
      status: 'active',
      language: body.language,
      aiProvider,
      micPermission: body.micPermission,
      startedAt,
    };

    logger.info('voice', 'Started voice monitoring session', {
      userId,
      sessionId,
      aiProvider,
      language: body.language,
    });

    emitToUser(userId, 'voice:session', session);
    res.status(201).json({ session });
  } catch (err) {
    next(err);
  }
});

router.post('/session/stop', requireAuth, validateBody(stopSessionSchema), async (req: AuthenticatedRequest, res, next) => {
  try {
    const userId = req.user!.userId;
    const db = getDb();
    const { sessionId } = req.body as z.infer<typeof stopSessionSchema>;
    const stoppedAt = new Date().toISOString();

    if (sessionId) {
      await db.query(
        "UPDATE voice_sessions SET status = 'stopped', stopped_at = $1 WHERE id = $2 AND user_id = $3",
        [stoppedAt, sessionId, userId]
      );
    } else {
      await db.query(
        "UPDATE voice_sessions SET status = 'stopped', stopped_at = $1 WHERE user_id = $2 AND status = 'active'",
        [stoppedAt, userId]
      );
    }

    const payload = { id: sessionId || null, status: 'stopped', stoppedAt };
    emitToUser(userId, 'voice:session', payload);
    res.json({ session: payload });
  } catch (err) {
    next(err);
  }
});

router.post('/analyze', requireAuth, validateBody(analyzeSchema), async (req: AuthenticatedRequest, res, next) => {
  try {
    const userId = req.user!.userId;
    const db = getDb();
    const settings = await getUserSettings(userId);
    const body = req.body as z.infer<typeof analyzeSchema>;

    const preferredProvider = (body.aiProvider || settings.activeAiProvider) as AiProviderId;
    const language = body.language || settings.preferredLanguage;

    // Enforce privacy consent before passing raw audio to cloud providers
    const audioBase64Wav = settings.consentCloudAudio ? body.audioBase64Wav : undefined;

    const analysis = await aiOrchestrator.analyze({
      transcript: body.transcript,
      language,
      acousticFeatures: body.acousticFeatures,
      customKeywords: settings.customKeywords,
      threshold: settings.confidenceThreshold,
      preferredProvider,
      consentCloudAudio: settings.consentCloudAudio,
      audioBase64Wav,
      keywordOnlyMode: body.keywordOnlyMode,
      customKeywordsOnly: body.customKeywordsOnly,
    });

    const eventId = uuidv4();
    const createdAt = new Date().toISOString();

    let validSessionId: string | null = null;
    const requestedSessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
    if (requestedSessionId) {
      const sessionCheck = await db.query<{ id: string }>(
        'SELECT id FROM voice_sessions WHERE id = $1 AND user_id = $2',
        [requestedSessionId, userId]
      );
      if (sessionCheck.rows.length > 0) {
        validSessionId = sessionCheck.rows[0].id;
      } else {
        logger.warn('voice', 'Ignoring unknown or cross-user sessionId in /api/voice/analyze', {
          userId,
          requestedSessionId,
        });
      }
    }

    await db.query(
      `INSERT INTO detection_events (
        id, user_id, session_id, transcript, detected_keyword, sound_category,
        confidence, threshold, is_emergency_triggered, provider_used,
        analysis_latency_ms, acoustic_features_json, reasoning, created_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
      [
        eventId,
        userId,
        validSessionId,
        analysis.transcriptUsed,
        analysis.detectedKeyword,
        analysis.soundCategory,
        analysis.confidence,
        analysis.threshold,
        analysis.isEmergency,
        analysis.providerUsed,
        analysis.latencyMs,
        JSON.stringify(body.acousticFeatures),
        analysis.reasoning,
        createdAt,
      ]
    );

    const detectionEvent = {
      id: eventId,
      sessionId: validSessionId,
      ...analysis,
      createdAt,
    };

    emitToUser(userId, 'voice:detection', detectionEvent);

    let emergencyAlert = null;
    if (analysis.isEmergency && body.autoTriggerAlert) {
      emergencyAlert = await createEmergencyAlert({
        userId,
        userName: req.user!.name,
        detectionEventId: eventId,
        triggerType: 'voice_ai',
        detectedKeyword: analysis.detectedKeyword,
        soundCategory: analysis.soundCategory,
        confidence: analysis.confidence,
      });
    }

    res.json({
      detection: detectionEvent,
      emergencyAlert,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/history', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const userId = req.user!.userId;
    const db = getDb();
    const limit = parseBoundedLimit(req.query.limit, 50, 100);
    const category = typeof req.query.category === 'string' ? req.query.category : undefined;
    const search = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : undefined;

    const rowsRes = await db.query<{
      id: string;
      session_id: string | null;
      transcript: string;
      detected_keyword: string | null;
      sound_category: string;
      confidence: number;
      threshold: number;
      is_emergency_triggered: boolean | number;
      provider_used: string;
      analysis_latency_ms: number;
      acoustic_features_json: string;
      reasoning: string;
      created_at: string;
    }>('SELECT * FROM detection_events WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2', [
      userId,
      limit,
    ]);

    let items = rowsRes.rows.map((r) => ({
      id: r.id,
      sessionId: r.session_id,
      transcript: r.transcript,
      detectedKeyword: r.detected_keyword,
      soundCategory: r.sound_category,
      confidence: Number(r.confidence),
      threshold: Number(r.threshold),
      isEmergencyTriggered: Boolean(r.is_emergency_triggered),
      providerUsed: r.provider_used,
      analysisLatencyMs: Number(r.analysis_latency_ms),
      reasoning: r.reasoning,
      createdAt: r.created_at,
    }));

    if (category && category !== 'all') {
      items = items.filter((item) => item.soundCategory === category);
    }
    if (search) {
      items = items.filter(
        (item) =>
          item.transcript.toLowerCase().includes(search) ||
          (item.detectedKeyword || '').toLowerCase().includes(search) ||
          item.reasoning.toLowerCase().includes(search)
      );
    }

    res.json({ events: items, total: items.length });
  } catch (err) {
    next(err);
  }
});

export default router;
