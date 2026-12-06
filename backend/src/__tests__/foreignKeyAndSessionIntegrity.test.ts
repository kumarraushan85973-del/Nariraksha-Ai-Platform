import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { createApp } from '../app';
import { env } from '../config/env';
import { setDbForTesting } from '../db';
import { getMigrationStatus, runMigrations } from '../db/migrate';
import { DEMO_USER_EMAIL, DEMO_USER_ID, DEMO_USER_PASSWORD, seedDemoData } from '../db/seed';
import { SqliteAdapter } from '../db/sqliteAdapter';
import { createEmergencyAlert, insertAlertDelivery } from '../services/emergencyService';

describe('Foreign Key Integrity, Session Propagation & Safe DB Error Handling', () => {
  const testDb = new SqliteAdapter(':memory:');
  const app = createApp();
  let demoToken = '';

  before(async () => {
    setDbForTesting(testDb);
    await runMigrations(testDb);
    await runMigrations(testDb); // Verify idempotent re-run
    await seedDemoData(testDb);
    await seedDemoData(testDb); // Verify idempotent re-seed

    const loginRes = await request(app).post('/api/auth/login').send({
      email: DEMO_USER_EMAIL,
      password: DEMO_USER_PASSWORD,
    });
    assert.equal(loginRes.status, 200);
    assert.equal(loginRes.body.user.id, DEMO_USER_ID);
    demoToken = loginRes.body.token;
  });

  after(async () => {
    await testDb.close();
    setDbForTesting(null);
  });

  it('Keeps PRAGMA foreign_keys = ON and applies all 6 SQLite migrations cleanly', async () => {
    const fkRes = await testDb.query<{ foreign_keys: number }>('PRAGMA foreign_keys');
    assert.equal(Number(fkRes.rows[0]?.foreign_keys), 1);

    const migStatus = await getMigrationStatus(testDb);
    assert.equal(migStatus.pendingVersions.length, 0);
    assert.equal(migStatus.appliedVersions.length, 6);

    const healthRes = await request(app).get('/api/health');
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.body.database.appliedMigrations.length, 6);
    assert.equal(healthRes.body.database.pendingMigrations.length, 0);
  });

  it('Rejects valid JWT whose userId does not exist in users table across all 4 endpoints instead of failing FK constraints', async () => {
    const orphanedToken = jwt.sign(
      {
        userId: 'non-existent-user-after-sqlite-reset',
        email: 'ghost@nariraksha.local',
        name: 'Ghost User',
        isDemo: false,
      },
      env.jwtSecret,
      { algorithm: 'HS256', expiresIn: '1h' }
    );

    const dashRes = await request(app)
      .get('/api/dashboard')
      .set('Authorization', `Bearer ${orphanedToken}`);
    assert.equal(dashRes.status, 401);
    assert.equal(dashRes.body.code, 'AUTH_USER_NOT_FOUND');

    const startRes = await request(app)
      .post('/api/voice/session/start')
      .set('Authorization', `Bearer ${orphanedToken}`)
      .send({ language: 'bilingual', micPermission: 'granted' });
    assert.equal(startRes.status, 401);
    assert.equal(startRes.body.code, 'AUTH_USER_NOT_FOUND');

    const analyzeRes = await request(app)
      .post('/api/voice/analyze')
      .set('Authorization', `Bearer ${orphanedToken}`)
      .send({
        transcript: 'Help me',
        autoTriggerAlert: true,
        acousticFeatures: {
          rmsEnergy: 0.8,
          peakAmplitude: 0.9,
          zeroCrossingRate: 0.25,
          spectralCentroidHz: 2000,
          highFreqRatio: 0.6,
          crestFactor: 4,
          onsetSpikeScore: 0.8,
          durationMs: 1200,
        },
      });
    assert.equal(analyzeRes.status, 401);
    assert.equal(analyzeRes.body.code, 'AUTH_USER_NOT_FOUND');

    const detectRes = await request(app)
      .post('/api/emergency/detect')
      .set('Authorization', `Bearer ${orphanedToken}`)
      .send({
        triggerType: 'manual_sos',
        detectedKeyword: 'manual_sos',
        soundCategory: 'manual_sos',
        confidence: 1,
      });
    assert.equal(detectRes.status, 401);
    assert.equal(detectRes.body.code, 'AUTH_USER_NOT_FOUND');

    const locRes = await request(app)
      .post('/api/location/update')
      .set('Authorization', `Bearer ${orphanedToken}`)
      .send({
        latitude: 28.6315,
        longitude: 77.2167,
        source: 'manual_fallback',
      });
    assert.equal(locRes.status, 401);
    assert.equal(locRes.body.code, 'AUTH_USER_NOT_FOUND');
  });

  it('Handles stale/non-existent sessionId in POST /api/voice/analyze without FK error and propagates valid session/alert links', async () => {
    // 1. Stale sessionId should fall back safely to sessionId = null
    const staleRes = await request(app)
      .post('/api/voice/analyze')
      .set('Authorization', `Bearer ${demoToken}`)
      .send({
        sessionId: 'stale-session-id-does-not-exist',
        transcript: 'Bachao! Help me!',
        language: 'bilingual',
        autoTriggerAlert: true,
        acousticFeatures: {
          rmsEnergy: 0.82,
          peakAmplitude: 0.93,
          zeroCrossingRate: 0.27,
          spectralCentroidHz: 2150,
          highFreqRatio: 0.63,
          crestFactor: 4.1,
          onsetSpikeScore: 0.86,
          durationMs: 1400,
        },
      });
    assert.equal(staleRes.status, 200);
    assert.equal(staleRes.body.detection.sessionId, null);
    assert.ok(staleRes.body.emergencyAlert?.id);
    assert.equal(staleRes.body.emergencyAlert.detectionEventId, staleRes.body.detection.id);

    // 2. Valid session start -> analyze -> verify FK linkage in DB
    const startRes = await request(app)
      .post('/api/voice/session/start')
      .set('Authorization', `Bearer ${demoToken}`)
      .send({ language: 'bilingual', micPermission: 'granted' });
    assert.equal(startRes.status, 201);
    const sessionId = startRes.body.session.id;

    const validRes = await request(app)
      .post('/api/voice/analyze')
      .set('Authorization', `Bearer ${demoToken}`)
      .send({
        sessionId,
        transcript: 'Help me please!',
        language: 'bilingual',
        autoTriggerAlert: true,
        acousticFeatures: {
          rmsEnergy: 0.78,
          peakAmplitude: 0.91,
          zeroCrossingRate: 0.25,
          spectralCentroidHz: 2100,
          highFreqRatio: 0.6,
          crestFactor: 4.0,
          onsetSpikeScore: 0.84,
          durationMs: 1400,
        },
      });
    assert.equal(validRes.status, 200);
    assert.equal(validRes.body.detection.sessionId, sessionId);
    assert.equal(validRes.body.emergencyAlert.detectionEventId, validRes.body.detection.id);
  });

  it('Executes all 4 endpoints cleanly for a newly registered user and protects service-level FK inserts', async () => {
    const regRes = await request(app).post('/api/auth/register').send({
      name: 'Fresh User',
      email: `fresh.${Date.now()}@nariraksha.local`,
      password: 'Password@123',
    });
    assert.equal(regRes.status, 201);
    const freshToken = regRes.body.token;
    const freshUserId = regRes.body.user.id;

    // 1. POST /api/voice/session/start
    const sRes = await request(app)
      .post('/api/voice/session/start')
      .set('Authorization', `Bearer ${freshToken}`)
      .send({ language: 'en', micPermission: 'granted' });
    assert.equal(sRes.status, 201);

    // 2. POST /api/voice/analyze
    const aRes = await request(app)
      .post('/api/voice/analyze')
      .set('Authorization', `Bearer ${freshToken}`)
      .send({
        sessionId: sRes.body.session.id,
        transcript: 'Save me!',
        autoTriggerAlert: true,
        acousticFeatures: {
          rmsEnergy: 0.8,
          peakAmplitude: 0.92,
          zeroCrossingRate: 0.24,
          spectralCentroidHz: 2050,
          highFreqRatio: 0.58,
          crestFactor: 3.9,
          onsetSpikeScore: 0.82,
          durationMs: 1200,
        },
      });
    assert.equal(aRes.status, 200);
    assert.equal(aRes.body.detection.sessionId, sRes.body.session.id);

    // 3. POST /api/emergency/detect
    const eRes = await request(app)
      .post('/api/emergency/detect')
      .set('Authorization', `Bearer ${freshToken}`)
      .send({
        triggerType: 'manual_sos',
        detectedKeyword: 'manual_sos',
        soundCategory: 'manual_sos',
        confidence: 1,
        latitude: 28.6139,
        longitude: 77.209,
      });
    assert.equal(eRes.status, 201);
    const alertId = eRes.body.alert.id;

    // 4. POST /api/location/update
    const lRes = await request(app)
      .post('/api/location/update')
      .set('Authorization', `Bearer ${freshToken}`)
      .send({
        latitude: 28.6139,
        longitude: 77.209,
        accuracy: 10,
        source: 'browser_gps',
      });
    assert.equal(lRes.status, 201);

    // Service-level FK protections: stale detectionEventId & deleted contactId
    const svcAlert = await createEmergencyAlert({
      userId: freshUserId,
      userName: 'Fresh User',
      detectionEventId: 'missing-detection-event-id',
      triggerType: 'manual_sos',
      detectedKeyword: null,
      soundCategory: 'manual_sos',
      confidence: 1,
    });
    assert.equal(svcAlert.detectionEventId, null);

    const deliveryId = await insertAlertDelivery({
      alertId,
      contactId: 'deleted-contact-id',
      contactName: 'Removed Contact',
      channel: 'sms',
      provider: 'sandbox_simulator',
      status: 'SANDBOX_SIMULATED',
      providerMessageId: 'sim-fk-guard',
      errorMessage: null,
      attemptedAt: new Date().toISOString(),
    });
    assert.ok(deliveryId);
  });
});
