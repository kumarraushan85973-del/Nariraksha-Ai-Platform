import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { createApp } from '../app';
import { env, isPostgresUrl, redactDatabaseUrl, validateSecurityConfig } from '../config/env';
import { createDbAdapter, setDbForTesting } from '../db';
import { backupSqliteDatabase } from '../db/backupSqlite';
import { getMigrationStatus, runMigrations } from '../db/migrate';
import { copySqliteDataToDb } from '../db/migrateSqliteToPostgres';
import { DEMO_USER_EMAIL, DEMO_USER_ID, DEMO_USER_PASSWORD, seedDemoData } from '../db/seed';
import { SqliteAdapter } from '../db/sqliteAdapter';
import { createEmergencyAlert, insertAlertDelivery } from '../services/emergencyService';

describe('Foreign Key Integrity, Session Propagation, Migration, Email & Persistence', () => {
  const testDb = new SqliteAdapter(':memory:');
  const app = createApp();
  const originalEnv = { ...env };
  let demoToken = '';

  before(async () => {
    setDbForTesting(testDb);
    await runMigrations(testDb);
    await runMigrations(testDb);
    await seedDemoData(testDb);
    await seedDemoData(testDb);

    const loginRes = await request(app).post('/api/auth/login').send({
      email: DEMO_USER_EMAIL,
      password: DEMO_USER_PASSWORD,
    });
    assert.equal(loginRes.status, 200);
    assert.equal(loginRes.body.user.id, DEMO_USER_ID);
    demoToken = loginRes.body.token;
  });

  after(async () => {
    Object.assign(env, originalEnv);
    await testDb.close();
    setDbForTesting(null);
  });

  it('Keeps PRAGMA foreign_keys = ON and applies all 7 SQLite migrations cleanly', async () => {
    const fkRes = await testDb.query<{ foreign_keys: number }>('PRAGMA foreign_keys');
    assert.equal(Number(fkRes.rows[0]?.foreign_keys), 1);

    const migStatus = await getMigrationStatus(testDb);
    assert.equal(migStatus.pendingVersions.length, 0);
    assert.equal(migStatus.appliedVersions.length, 7);

    const healthRes = await request(app).get('/api/health');
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.body.database.appliedMigrations.length, 7);
    assert.equal(healthRes.body.database.pendingMigrations.length, 0);
  });

  it('Validates PostgreSQL URL redaction and strict DB_CLIENT=postgres configuration', () => {
    assert.equal(isPostgresUrl('postgresql://user:secret@host:5432/db?sslmode=require'), true);
    assert.equal(isPostgresUrl('sqlite://local'), false);

    const redacted = redactDatabaseUrl('postgresql://admin:superSecretPass@db.neon.tech:5432/nariraksha');
    assert.equal(redacted.includes('superSecretPass'), false);
    assert.equal(redacted.includes('admin'), false);
    assert.equal(redacted.includes('db.neon.tech'), true);

    env.dbClient = 'postgres';
    env.databaseUrl = '';
    assert.throws(() => validateSecurityConfig(), /DATABASE_CONFIG_ERROR/);
    assert.throws(() => createDbAdapter(), /DATABASE_CONFIG_ERROR/);
    Object.assign(env, originalEnv);
  });

  it('Rejects valid JWT whose userId does not exist in users table across all endpoints', async () => {
    const orphanedToken = jwt.sign(
      {
        userId: '1fa9bbb7-34f4-4919-a695-986d8ce2bfe0',
        email: 'ghost@nariraksha.local',
        name: 'Ghost User',
        isDemo: false,
      },
      env.jwtSecret,
      { algorithm: 'HS256', expiresIn: '1h' }
    );

    const endpoints: Array<Promise<request.Response>> = [
      request(app).get('/api/dashboard').set('Authorization', `Bearer ${orphanedToken}`),
      request(app).get('/api/auth/me').set('Authorization', `Bearer ${orphanedToken}`),
      request(app)
        .post('/api/voice/session/start')
        .set('Authorization', `Bearer ${orphanedToken}`)
        .send({ language: 'bilingual', micPermission: 'granted' }),
      request(app)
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
        }),
      request(app)
        .post('/api/emergency/detect')
        .set('Authorization', `Bearer ${orphanedToken}`)
        .send({
          triggerType: 'manual_sos',
          detectedKeyword: 'manual_sos',
          soundCategory: 'manual_sos',
          confidence: 1,
        }),
      request(app)
        .post('/api/location/update')
        .set('Authorization', `Bearer ${orphanedToken}`)
        .send({
          latitude: 28.6315,
          longitude: 77.2167,
          source: 'manual_fallback',
        }),
    ];

    const responses = await Promise.all(endpoints);
    for (const res of responses) {
      assert.equal(res.status, 401);
      assert.equal(res.body.code, 'AUTH_USER_NOT_FOUND');
    }
  });

  it('Handles stale/non-existent sessionId in POST /api/voice/analyze and propagates valid links', async () => {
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

  it('Executes full user lifecycle, email integration, and service-level FK guards cleanly', async () => {
    const regRes = await request(app).post('/api/auth/register').send({
      name: 'Fresh User',
      email: `fresh.${Date.now()}@nariraksha.local`,
      password: 'Password@123',
    });
    assert.equal(regRes.status, 201);
    const freshToken = regRes.body.token;
    const freshUserId = regRes.body.user.id;

    const meRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${freshToken}`);
    assert.equal(meRes.status, 200);
    assert.equal(meRes.body.user.id, freshUserId);

    const contactRes = await request(app)
      .post('/api/contacts')
      .set('Authorization', `Bearer ${freshToken}`)
      .send({
        name: 'Email Guardian',
        phone: '+919876543210',
        email: 'guardian@example.com',
        relationship: 'Sister',
        preferredMethod: 'email',
        isTestContact: true,
      });
    assert.equal(contactRes.status, 201);
    const contactId = contactRes.body.contact.id;

    const sRes = await request(app)
      .post('/api/voice/session/start')
      .set('Authorization', `Bearer ${freshToken}`)
      .send({ language: 'en', micPermission: 'granted' });
    assert.equal(sRes.status, 201);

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
        testMode: false,
      });
    assert.equal(eRes.status, 201);
    const alertId = eRes.body.alert.id;

    // Email notification integration test via ResendEmailAdapter (mocked HTTP)
    const originalFetch = globalThis.fetch;
    env.resendApiKey = 're_test_mock_key';
    env.emailFrom = 'alerts@nariraksha.local';
    let emailApiCalled = false;
    globalThis.fetch = (async (url: string | URL | Request) => {
      if (String(url).includes('api.resend.com/emails')) {
        emailApiCalled = true;
        return new Response(JSON.stringify({ id: 'email_mock_123' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return originalFetch(url);
    }) as typeof fetch;

    try {
      const confirmRes = await request(app)
        .post('/api/emergency/confirm')
        .set('Authorization', `Bearer ${freshToken}`)
        .send({ alertId });
      assert.equal(confirmRes.status, 200);
      assert.equal(emailApiCalled, true);
      assert.equal(confirmRes.body.alert.status, 'confirmed_dispatched');
      assert.equal(confirmRes.body.alert.deliveries[0].channel, 'email');
      assert.equal(confirmRes.body.alert.deliveries[0].status, 'DELIVERED');
      assert.equal(confirmRes.body.alert.deliveries[0].providerMessageId, 'email_mock_123');
    } finally {
      globalThis.fetch = originalFetch;
      Object.assign(env, originalEnv);
    }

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

    // Service-level FK protections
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
    assert.ok(contactId);
  });

  it('Backs up, verifies, migrates data cleanly, and preserves records across backend restarts', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nariraksha-persist-'));
    const dbPath = path.join(tmpDir, 'persist.db');
    const backupDir = path.join(tmpDir, 'backups');

    try {
      // Boot #1: create persistent user, contact, session, detection, alert, and location
      let db1: SqliteAdapter | null = new SqliteAdapter(dbPath);
      setDbForTesting(db1);
      await runMigrations(db1);
      await seedDemoData(db1);

      const userEmail = `persist.${Date.now()}@nariraksha.local`;
      const reg = await request(app).post('/api/auth/register').send({
        name: 'Persistent User',
        email: userEmail,
        password: 'Password@123',
      });
      assert.equal(reg.status, 201);
      const token1 = reg.body.token;

      await request(app)
        .post('/api/contacts')
        .set('Authorization', `Bearer ${token1}`)
        .send({
          name: 'Saved Contact',
          phone: '+919876543211',
          email: 'saved@example.com',
          relationship: 'Mother',
          preferredMethod: 'sms',
          isTestContact: true,
        });
      const sess = await request(app)
        .post('/api/voice/session/start')
        .set('Authorization', `Bearer ${token1}`)
        .send({ language: 'bilingual', micPermission: 'granted' });
      assert.equal(sess.status, 201);

      const det = await request(app)
        .post('/api/emergency/detect')
        .set('Authorization', `Bearer ${token1}`)
        .send({
          triggerType: 'manual_sos',
          detectedKeyword: 'manual_sos',
          soundCategory: 'manual_sos',
          confidence: 1,
          latitude: 19.076,
          longitude: 72.8777,
        });
      assert.equal(det.status, 201);

      await request(app)
        .post('/api/location/update')
        .set('Authorization', `Bearer ${token1}`)
        .send({ latitude: 19.076, longitude: 72.8777, source: 'browser_gps' });

      await db1.close();
      db1 = null;

      // Verify non-destructive backup + JSON export + data migration into target DB
      const backupRes = backupSqliteDatabase(dbPath, backupDir);
      assert.equal(backupRes.integrityCheck, 'ok');
      assert.equal(backupRes.foreignKeyViolations, 0);
      assert.equal(backupRes.tableCounts.users, 2);

      const targetDb = new SqliteAdapter(':memory:');
      const migSummary = await copySqliteDataToDb(dbPath, targetDb, backupDir);
      assert.equal(migSummary.targetCountsAfter.users, 2);
      assert.equal(migSummary.targetCountsAfter.trusted_contacts, 4);
      assert.equal(migSummary.targetCountsAfter.emergency_alerts, migSummary.sourceCounts.emergency_alerts);
      await targetDb.close();

      // Boot #2 (simulate backend restart): reopen DB, re-run migrations & seed, verify persistence
      const db2 = new SqliteAdapter(dbPath);
      setDbForTesting(db2);
      await runMigrations(db2);
      await seedDemoData(db2);

      const login2 = await request(app).post('/api/auth/login').send({
        email: userEmail,
        password: 'Password@123',
      });
      assert.equal(login2.status, 200);
      const token2 = login2.body.token;

      const dash2 = await request(app)
        .get('/api/dashboard')
        .set('Authorization', `Bearer ${token2}`);
      assert.equal(dash2.status, 200);
      assert.equal(dash2.body.trustedContacts.length, 1);
      assert.equal(dash2.body.recentAlerts.length, 1);
      assert.equal(dash2.body.latestLocation.latitude, 19.076);

      await db2.close();
    } finally {
      setDbForTesting(testDb);
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
