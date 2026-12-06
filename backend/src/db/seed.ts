import bcrypt from 'bcryptjs';
import { v4 as uuidv4 } from 'uuid';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { getDb } from './index';
import type { DbAdapter } from './types';

export const DEMO_USER_ID = 'demo-user-nariraksha-001';
export const DEMO_USER_EMAIL = 'demo@nariraksha.ai';
export const DEMO_USER_PASSWORD = 'DemoSafe@2026';

export async function seedDemoData(db: DbAdapter = getDb()): Promise<void> {
  const existing = await db.query<{ id: string }>('SELECT id FROM users WHERE email = $1', [
    DEMO_USER_EMAIL,
  ]);

  if (existing.rows.length > 0) {
    const existingUserId = existing.rows[0].id;
    const settingsRes = await db.query<{ user_id: string }>(
      'SELECT user_id FROM user_settings WHERE user_id = $1',
      [existingUserId]
    );
    if (settingsRes.rows.length === 0) {
      await db.query(
        `INSERT INTO user_settings (
          user_id, custom_keywords_json, confidence_threshold, countdown_seconds,
          active_ai_provider, consent_cloud_audio, sos_recording_duration_seconds,
          test_mode, preferred_language
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          existingUserId,
          JSON.stringify(['leave me alone', 'chhodo mujhe', 'follow kar raha hai']),
          env.defaultConfidenceThreshold,
          env.defaultCountdownSeconds,
          env.activeAiProvider,
          false,
          env.defaultSosRecordingSeconds,
          env.prototypeTestMode,
          'bilingual',
        ]
      );
      logger.warn('seed', 'Repaired missing user_settings row for existing demo user', {
        userId: existingUserId,
      });
    }
    return;
  }

  const userId = DEMO_USER_ID;
  const passwordHash = await bcrypt.hash(DEMO_USER_PASSWORD, 10);

  await db.transaction(async (tx) => {
    await tx.query(
      `INSERT INTO users (id, name, email, password_hash, role, is_demo)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [userId, 'Ananya Sharma (Demo)', DEMO_USER_EMAIL, passwordHash, 'user', true]
    );

    await tx.query(
      `INSERT INTO user_settings (
        user_id, custom_keywords_json, confidence_threshold, countdown_seconds,
        active_ai_provider, consent_cloud_audio, sos_recording_duration_seconds,
        test_mode, preferred_language
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        userId,
        JSON.stringify(['leave me alone', 'chhodo mujhe', 'follow kar raha hai']),
        env.defaultConfidenceThreshold,
        env.defaultCountdownSeconds,
        env.activeAiProvider,
        false,
        env.defaultSosRecordingSeconds,
        env.prototypeTestMode,
        'bilingual',
      ]
    );

    const contacts = [
      {
        id: uuidv4(),
        name: 'Priya Sharma (Test Contact)',
        phone: '+91-9876500001',
        email: 'priya.test@nariraksha.local',
        relationship: 'Sister',
        preferred_method: 'sms',
        is_test_contact: true,
      },
      {
        id: uuidv4(),
        name: 'Meera Nair (Test Contact)',
        phone: '+91-9876500002',
        email: 'meera.test@nariraksha.local',
        relationship: 'Trusted Friend',
        preferred_method: 'email',
        is_test_contact: true,
      },
      {
        id: uuidv4(),
        name: 'Campus Security Desk (Sandbox)',
        phone: '+91-9876500003',
        email: 'security.sandbox@nariraksha.local',
        relationship: 'Campus Guard',
        preferred_method: 'webhook',
        is_test_contact: true,
      },
    ];

    for (const c of contacts) {
      await tx.query(
        `INSERT INTO trusted_contacts (id, user_id, name, phone, email, relationship, preferred_method, is_test_contact)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [c.id, userId, c.name, c.phone, c.email, c.relationship, c.preferred_method, c.is_test_contact]
      );
    }

    // Initial Demo Preset Location (Connaught Place, New Delhi)
    const lat = 28.6315;
    const lng = 77.2167;
    await tx.query(
      `INSERT INTO locations (id, user_id, latitude, longitude, accuracy, address_label, maps_url, source)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        uuidv4(),
        userId,
        lat,
        lng,
        18,
        'Connaught Place, New Delhi (Demo Fallback)',
        `https://www.google.com/maps?q=${lat},${lng}`,
        'demo_preset',
      ]
    );

    // Sample historical detection events & alerts so presentation dashboard has rich analytics immediately
    const now = Date.now();
    const sampleEvents = [
      {
        id: uuidv4(),
        transcript: 'Help me please!',
        keyword: 'help me',
        category: 'shouting',
        confidence: 0.89,
        triggered: true,
        provider: 'local_fallback',
        latency: 42,
        reasoning: 'High-confidence emergency keyword "help me" combined with elevated vocal energy.',
        hoursAgo: 18,
        alertStatus: 'confirmed_dispatched' as const,
        triggerType: 'voice_ai' as const,
      },
      {
        id: uuidv4(),
        transcript: 'Can you help me with the presentation slides?',
        keyword: null,
        category: 'speech_normal',
        confidence: 0.21,
        triggered: false,
        provider: 'local_fallback',
        latency: 28,
        reasoning: 'Benign conversational context suppressed false alarm.',
        hoursAgo: 12,
        alertStatus: null,
        triggerType: null,
      },
      {
        id: uuidv4(),
        transcript: 'Bachao! Madad karo!',
        keyword: 'bachao',
        category: 'scream',
        confidence: 0.94,
        triggered: true,
        provider: 'local_fallback',
        latency: 36,
        reasoning: 'Hindi distress keyword "bachao" + high-frequency scream spectral profile.',
        hoursAgo: 5,
        alertStatus: 'cancelled_false_alarm' as const,
        triggerType: 'voice_ai' as const,
      },
      {
        id: uuidv4(),
        transcript: '',
        keyword: null,
        category: 'panic_vocal',
        confidence: 0.82,
        triggered: true,
        provider: 'local_fallback',
        latency: 31,
        reasoning: 'Sustained panic vocal burst with sharp onset spike.',
        hoursAgo: 2,
        alertStatus: 'confirmed_dispatched' as const,
        triggerType: 'test_simulation' as const,
      },
    ];

    for (const ev of sampleEvents) {
      const createdIso = new Date(now - ev.hoursAgo * 3600 * 1000).toISOString();
      await tx.query(
        `INSERT INTO detection_events (
          id, user_id, transcript, detected_keyword, sound_category, confidence,
          threshold, is_emergency_triggered, provider_used, analysis_latency_ms,
          acoustic_features_json, reasoning, created_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
        [
          ev.id,
          userId,
          ev.transcript,
          ev.keyword,
          ev.category,
          ev.confidence,
          env.defaultConfidenceThreshold,
          ev.triggered,
          ev.provider,
          ev.latency,
          JSON.stringify({ rmsEnergy: ev.triggered ? 0.72 : 0.24, spectralCentroidHz: ev.triggered ? 2150 : 620 }),
          ev.reasoning,
          createdIso,
        ]
      );

      if (ev.alertStatus && ev.triggerType) {
        const alertId = uuidv4();
        await tx.query(
          `INSERT INTO emergency_alerts (
            id, user_id, detection_event_id, trigger_type, detected_keyword, sound_category,
            confidence, status, countdown_seconds, test_mode, latitude, longitude, maps_url,
            cancellation_reason, triggered_at, resolved_at
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
          [
            alertId,
            userId,
            ev.id,
            ev.triggerType,
            ev.keyword,
            ev.category,
            ev.confidence,
            ev.alertStatus,
            10,
            true,
            lat,
            lng,
            `https://www.google.com/maps?q=${lat},${lng}`,
            ev.alertStatus === 'cancelled_false_alarm' ? 'User cancelled during drill' : null,
            createdIso,
            new Date(new Date(createdIso).getTime() + 10000).toISOString(),
          ]
        );

        if (ev.alertStatus === 'confirmed_dispatched') {
          await tx.query(
            `INSERT INTO alert_deliveries (
              id, alert_id, contact_id, contact_name, channel, provider, status, provider_message_id, attempted_at
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
            [
              uuidv4(),
              alertId,
              contacts[0].id,
              contacts[0].name,
              contacts[0].preferred_method,
              'sandbox_simulator',
              'SANDBOX_SIMULATED',
              `sim-${alertId.slice(0, 8)}`,
              createdIso,
            ]
          );
        }
      }
    }
  });

  logger.info('seed', 'Seeded NariRaksha AI demo account and baseline data', { userId });
}

if (require.main === module) {
  seedDemoData()
    .then(() => {
      console.log('Seed completed.');
      process.exit(0);
    })
    .catch((err) => {
      console.error('Seed failed:', err);
      process.exit(1);
    });
}
