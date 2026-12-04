import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db';
import { type AuthenticatedRequest, requireAuth } from '../middleware/auth';
import { validateBody } from '../middleware/validate';
import { aiOrchestrator } from '../services/ai/aiOrchestrator';
import { getLatestLocation, getUserSettings } from '../services/emergencyService';
import { notificationService } from '../services/notifications/notificationService';
import type { NotificationChannel, NotificationContact } from '../services/notifications/types';

const router = Router();

const testIntegrationSchema = z.object({
  type: z.enum(['ai', 'notification']),
  providerId: z.string().min(1),
  contactId: z.string().optional(),
  sampleTranscript: z.string().max(300).optional(),
});

router.get('/', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const [settings, aiProviders] = await Promise.all([
      getUserSettings(req.user!.userId),
      aiOrchestrator.getAllHealth(),
    ]);

    res.json({
      activeAiProvider: settings.activeAiProvider,
      testMode: settings.testMode,
      consentCloudAudio: settings.consentCloudAudio,
      aiProviders,
      notificationProviders: notificationService.getAllHealth(),
    });
  } catch (err) {
    next(err);
  }
});

router.post('/test', requireAuth, validateBody(testIntegrationSchema), async (req: AuthenticatedRequest, res, next) => {
  try {
    const body = req.body as z.infer<typeof testIntegrationSchema>;
    const userId = req.user!.userId;

    if (body.type === 'ai') {
      const providerId = body.providerId as 'local_fallback' | 'gemini' | 'openai' | 'custom_http';
      const health = await aiOrchestrator.getProviderHealth(providerId);
      const analysis = await aiOrchestrator.analyze({
        transcript: body.sampleTranscript || 'Help me, bachao!',
        language: 'bilingual',
        acousticFeatures: {
          rmsEnergy: 0.78,
          peakAmplitude: 0.92,
          zeroCrossingRate: 0.24,
          spectralCentroidHz: 2180,
          highFreqRatio: 0.62,
          crestFactor: 4.1,
          onsetSpikeScore: 0.85,
          durationMs: 1400,
        },
        customKeywords: [],
        threshold: 0.68,
        preferredProvider: providerId,
        consentCloudAudio: false,
      });

      res.json({
        type: 'ai',
        providerId,
        health,
        testAnalysis: analysis,
      });
      return;
    }

    // Notification provider test: strictly requires an explicitly marked test contact (or sandbox check)
    const channel = body.providerId as NotificationChannel;
    const channelHealth = notificationService.getChannelHealth(channel);
    const db = getDb();

    let contact: NotificationContact | null = null;
    if (body.contactId) {
      const cRes = await db.query(
        'SELECT * FROM trusted_contacts WHERE id = $1 AND user_id = $2',
        [body.contactId, userId]
      );
      if (cRes.rows.length > 0) {
        const row = cRes.rows[0];
        contact = {
          id: String(row.id),
          name: String(row.name),
          phone: String(row.phone),
          email: String(row.email),
          preferredMethod: channel,
          isTestContact: Boolean(row.is_test_contact),
        };
      }
    } else {
      const cRes = await db.query(
        'SELECT * FROM trusted_contacts WHERE user_id = $1 AND is_test_contact = $2 LIMIT 1',
        [userId, true]
      );
      if (cRes.rows.length > 0) {
        const row = cRes.rows[0];
        contact = {
          id: String(row.id),
          name: String(row.name),
          phone: String(row.phone),
          email: String(row.email),
          preferredMethod: channel,
          isTestContact: true,
        };
      }
    }

    if (!contact || !contact.isTestContact) {
      res.status(400).json({
        error: 'No explicitly marked Test Contact found. Mark a contact as a Test Contact before testing notification dispatch.',
        code: 'TEST_CONTACT_REQUIRED',
        health: channelHealth,
      });
      return;
    }

    const [settings, latestLoc] = await Promise.all([
      getUserSettings(userId),
      getLatestLocation(userId),
    ]);

    const delivery = await notificationService.dispatchToContact(contact, {
      alertId: `int-test-${Date.now()}`,
      userName: req.user!.name,
      detectedKeyword: 'integration_test',
      soundCategory: 'test_verification',
      confidence: 1,
      latitude: latestLoc?.latitude ?? null,
      longitude: latestLoc?.longitude ?? null,
      mapsUrl: latestLoc?.mapsUrl ?? null,
      triggeredAt: new Date().toISOString(),
      testMode: settings.testMode,
      isTestNotification: true,
    });

    res.json({
      type: 'notification',
      channel,
      testMode: settings.testMode,
      health: channelHealth,
      delivery,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
