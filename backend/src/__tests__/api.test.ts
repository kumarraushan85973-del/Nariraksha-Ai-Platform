import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import request from 'supertest';
import { createApp } from '../app';
import { setDbForTesting } from '../db';
import { runMigrations } from '../db/migrate';
import { DEMO_USER_EMAIL, DEMO_USER_PASSWORD, seedDemoData } from '../db/seed';
import { SqliteAdapter } from '../db/sqliteAdapter';

describe('NariRaksha AI Backend API & AI Pipeline', () => {
  const testDb = new SqliteAdapter(':memory:');
  const app = createApp();
  let authToken = '';
  let createdContactId = '';
  let createdAlertId = '';

  before(async () => {
    setDbForTesting(testDb);
    await runMigrations(testDb);
    await seedDemoData(testDb);
  });

  after(async () => {
    await testDb.close();
    setDbForTesting(null);
  });

  it('GET /api/health returns database & provider statuses', async () => {
    const res = await request(app).get('/api/health');
    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'ok');
    assert.equal(res.body.database.connected, true);
    assert.equal(Array.isArray(res.body.aiProviders), true);
    assert.equal(Array.isArray(res.body.notificationProviders), true);
  });

  it('Rejects unauthenticated access to protected routes', async () => {
    const res = await request(app).get('/api/dashboard');
    assert.equal(res.status, 401);
  });

  it('POST /api/auth/login logs in seeded demo user and returns JWT', async () => {
    const res = await request(app).post('/api/auth/login').send({
      email: DEMO_USER_EMAIL,
      password: DEMO_USER_PASSWORD,
    });
    assert.equal(res.status, 200);
    assert.ok(res.body.token);
    assert.equal(res.body.user.email, DEMO_USER_EMAIL);
    authToken = res.body.token;
  });

  it('POST /api/auth/register creates a new user and rejects duplicate email', async () => {
    const uniqueEmail = `test.${Date.now()}@nariraksha.local`;
    const reg = await request(app).post('/api/auth/register').send({
      name: 'Riya Verma',
      email: uniqueEmail,
      password: 'Password@123',
    });
    assert.equal(reg.status, 201);
    assert.ok(reg.body.token);

    const dup = await request(app).post('/api/auth/register').send({
      name: 'Riya Verma',
      email: uniqueEmail,
      password: 'Password@123',
    });
    assert.equal(dup.status, 409);
  });

  it('GET /api/dashboard returns system status, contacts, alerts, and analytics', async () => {
    const res = await request(app)
      .get('/api/dashboard')
      .set('Authorization', `Bearer ${authToken}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.systemStatus.backendOnline, true);
    assert.ok(Array.isArray(res.body.trustedContacts));
    assert.ok(res.body.trustedContacts.length >= 3);
    assert.ok(res.body.analytics.totalDetections >= 4);
  });

  it('Voice detection triggers on English & Hindi emergency keywords and distress acoustics', async () => {
    const startRes = await request(app)
      .post('/api/voice/session/start')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ language: 'bilingual', micPermission: 'granted' });
    assert.equal(startRes.status, 201);
    const sessionId = startRes.body.session.id;

    // 1. Hindi keyword + shouting
    const hindiRes = await request(app)
      .post('/api/voice/analyze')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        sessionId,
        transcript: 'Bachao! Madad karo!',
        language: 'bilingual',
        autoTriggerAlert: false,
        acousticFeatures: {
          rmsEnergy: 0.78,
          peakAmplitude: 0.91,
          zeroCrossingRate: 0.25,
          spectralCentroidHz: 2150,
          highFreqRatio: 0.61,
          crestFactor: 4.0,
          onsetSpikeScore: 0.85,
          durationMs: 1500,
        },
      });
    assert.equal(hindiRes.status, 200);
    assert.equal(hindiRes.body.detection.isEmergency, true);
    assert.ok(hindiRes.body.detection.confidence >= 0.8);
    assert.ok(hindiRes.body.detection.detectedKeyword);

    // 2. Non-speech scream acoustic detection (empty transcript!)
    const screamRes = await request(app)
      .post('/api/voice/analyze')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        sessionId,
        transcript: '',
        language: 'bilingual',
        autoTriggerAlert: false,
        acousticFeatures: {
          rmsEnergy: 0.88,
          peakAmplitude: 0.97,
          zeroCrossingRate: 0.38,
          spectralCentroidHz: 2800,
          highFreqRatio: 0.76,
          crestFactor: 5.2,
          onsetSpikeScore: 0.92,
          durationMs: 1500,
        },
      });
    assert.equal(screamRes.status, 200);
    assert.equal(screamRes.body.detection.soundCategory, 'scream');
    assert.equal(screamRes.body.detection.isEmergency, true);

    // 3. Ordinary conversation suppression (avoid false positive on "help")
    const benignRes = await request(app)
      .post('/api/voice/analyze')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        sessionId,
        transcript: 'Can you help me with my homework slides?',
        language: 'en',
        autoTriggerAlert: false,
        acousticFeatures: {
          rmsEnergy: 0.24,
          peakAmplitude: 0.36,
          zeroCrossingRate: 0.09,
          spectralCentroidHz: 540,
          highFreqRatio: 0.16,
          crestFactor: 1.9,
          onsetSpikeScore: 0.15,
          durationMs: 1500,
        },
      });
    assert.equal(benignRes.status, 200);
    assert.equal(benignRes.body.detection.isEmergency, false);

    const stopRes = await request(app)
      .post('/api/voice/session/stop')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ sessionId });
    assert.equal(stopRes.status, 200);
    assert.equal(stopRes.body.session.status, 'stopped');
  });

  it('Emergency alert workflow: detect -> cancel false alarm AND detect -> confirm sandbox dispatch', async () => {
    // Detect & Cancel
    const detect1 = await request(app)
      .post('/api/emergency/detect')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        triggerType: 'test_simulation',
        detectedKeyword: 'help',
        soundCategory: 'shouting',
        confidence: 0.84,
      });
    assert.equal(detect1.status, 201);
    const cancelId = detect1.body.alert.id;

    const cancelRes = await request(app)
      .post('/api/emergency/cancel')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ alertId: cancelId, reason: 'Automated test false alarm' });
    assert.equal(cancelRes.status, 200);
    assert.equal(cancelRes.body.alert.status, 'cancelled_false_alarm');

    // Detect & Confirm (Explicit Test Mode -> SANDBOX_SIMULATED, never DELIVERED)
    const detect2 = await request(app)
      .post('/api/emergency/detect')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        triggerType: 'test_simulation',
        detectedKeyword: 'bachao',
        soundCategory: 'scream',
        confidence: 0.93,
        testMode: true,
      });
    assert.equal(detect2.status, 201);
    createdAlertId = detect2.body.alert.id;

    const confirmRes = await request(app)
      .post('/api/emergency/confirm')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ alertId: createdAlertId });
    assert.equal(confirmRes.status, 200);
    assert.equal(confirmRes.body.alert.status, 'confirmed_dispatched');
    assert.ok(confirmRes.body.alert.deliveries.length >= 1);
    assert.equal(confirmRes.body.alert.deliveries[0].status, 'SANDBOX_SIMULATED');
  });

  it('Location update & retrieval generates Google Maps link', async () => {
    const updateRes = await request(app)
      .post('/api/location/update')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        latitude: 19.076,
        longitude: 72.8777,
        accuracy: 12,
        addressLabel: 'Mumbai Test Pin',
        source: 'manual_fallback',
      });
    assert.equal(updateRes.status, 201);
    assert.equal(updateRes.body.location.mapsUrl, 'https://www.google.com/maps?q=19.076,72.8777');

    const latestRes = await request(app)
      .get('/api/location/latest')
      .set('Authorization', `Bearer ${authToken}`);
    assert.equal(latestRes.status, 200);
    assert.equal(latestRes.body.available, true);
    assert.equal(latestRes.body.location.latitude, 19.076);
  });

  it('Trusted contacts CRUD & enforces test-contact-only test notifications', async () => {
    const createRes = await request(app)
      .post('/api/contacts')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        name: 'Non-Test Contact',
        phone: '+91-9999900000',
        email: 'nontest@example.com',
        relationship: 'Colleague',
        preferredMethod: 'email',
        isTestContact: false,
      });
    assert.equal(createRes.status, 201);
    createdContactId = createRes.body.contact.id;

    // Rejects test notification to non-test contact
    const blockedTest = await request(app)
      .post(`/api/contacts/${createdContactId}/test`)
      .set('Authorization', `Bearer ${authToken}`);
    assert.equal(blockedTest.status, 400);
    assert.equal(blockedTest.body.code, 'NOT_A_TEST_CONTACT');

    // Update to test contact and verify test notification succeeds in sandbox
    const updateRes = await request(app)
      .put(`/api/contacts/${createdContactId}`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ isTestContact: true });
    assert.equal(updateRes.status, 200);
    assert.equal(updateRes.body.contact.isTestContact, true);

    // Ensure dry-run mode for contact test-button check
    await request(app)
      .put('/api/settings')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ testMode: true });

    const allowedTest = await request(app)
      .post(`/api/contacts/${createdContactId}/test`)
      .set('Authorization', `Bearer ${authToken}`);
    assert.equal(allowedTest.status, 200);
    assert.equal(allowedTest.body.delivery.status, 'SANDBOX_SIMULATED');

    const delRes = await request(app)
      .delete(`/api/contacts/${createdContactId}`)
      .set('Authorization', `Bearer ${authToken}`);
    assert.equal(delRes.status, 200);
  });

  it('Integrations test reports unconfigured cloud providers honestly and falls back safely', async () => {
    const res = await request(app)
      .post('/api/integrations/test')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ type: 'ai', providerId: 'gemini' });
    assert.equal(res.status, 200);
    assert.equal(res.body.health.status, 'not_configured');
    assert.equal(res.body.testAnalysis.fallbackUsed, true);
    assert.equal(res.body.testAnalysis.providerUsed, 'local_fallback');
  });

  it('SOS evidence upload stores camera/audio clip and serves it to the owner', async () => {
    const sampleWebmBase64 = Buffer.from('WEBM_DEMO_BYTES_1234567890').toString('base64');
    const uploadRes = await request(app)
      .post(`/api/emergency/${createdAlertId}/evidence`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        mediaType: 'video_audio',
        mimeType: 'video/webm',
        dataBase64: sampleWebmBase64,
        durationMs: 4200,
      });
    assert.equal(uploadRes.status, 201);
    assert.equal(uploadRes.body.evidence.alertId, createdAlertId);
    assert.equal(uploadRes.body.evidence.mediaType, 'video_audio');
    const evidenceId = uploadRes.body.evidence.id;

    const fetchRes = await request(app)
      .get(`/api/emergency/evidence/${evidenceId}`)
      .set('Authorization', `Bearer ${authToken}`);
    assert.equal(fetchRes.status, 200);

    const histRes = await request(app)
      .get('/api/emergency/history')
      .set('Authorization', `Bearer ${authToken}`);
    assert.equal(histRes.status, 200);
    const matching = histRes.body.alerts.find((a: { id: string }) => a.id === createdAlertId);
    assert.ok(matching);
    assert.equal(matching.evidence.length, 1);

    const listRes = await request(app)
      .get('/api/emergency/evidence')
      .set('Authorization', `Bearer ${authToken}`);
    assert.equal(listRes.status, 200);
    assert.ok(listRes.body.evidence.some((e: { id: string }) => e.id === evidenceId));

    const delEvRes = await request(app)
      .delete(`/api/emergency/evidence/${evidenceId}`)
      .set('Authorization', `Bearer ${authToken}`);
    assert.equal(delEvRes.status, 200);
    assert.equal(delEvRes.body.deleted, true);
  });

  it('Live SOS location sharing records GPS trail and updates active alert', async () => {
    const ping1 = await request(app)
      .post(`/api/emergency/${createdAlertId}/location`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ latitude: 28.6139, longitude: 77.209, accuracy: 8, source: 'browser_gps' });
    assert.equal(ping1.status, 201);
    assert.equal(ping1.body.point.mapsUrl, 'https://www.google.com/maps?q=28.6139,77.209');

    const ping2 = await request(app)
      .post(`/api/emergency/${createdAlertId}/location`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ latitude: 28.6145, longitude: 77.2102, accuracy: 6, source: 'browser_gps' });
    assert.equal(ping2.status, 201);

    const trailRes = await request(app)
      .get(`/api/emergency/${createdAlertId}/location-trail`)
      .set('Authorization', `Bearer ${authToken}`);
    assert.equal(trailRes.status, 200);
    assert.equal(trailRes.body.trail.length, 2);
  });

  it('Selective Live GPS share dispatches only to chosen person(s) and Sandbox Receiver logs HTTP payloads', async () => {
    const contactsRes = await request(app)
      .get('/api/contacts')
      .set('Authorization', `Bearer ${authToken}`);
    assert.equal(contactsRes.status, 200);
    const chosenId = contactsRes.body.contacts[0].id;

    const shareRes = await request(app)
      .post('/api/location/share-live')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        contactIds: [chosenId],
        latitude: 28.6289,
        longitude: 77.2065,
        accuracy: 10,
        source: 'browser_gps',
      });
    assert.equal(shareRes.status, 200);
    assert.equal(shareRes.body.deliveries.length, 1);
    assert.equal(shareRes.body.deliveries[0].contactId, chosenId);

    const hookRes = await request(app)
      .post('/api/sandbox/webhook')
      .set('X-NariRaksha-Secret', process.env.ALERT_WEBHOOK_SECRET || '')
      .send({
        contact: { id: chosenId, name: 'Selected Person' },
        alert: { alertId: createdAlertId, mapsUrl: 'https://www.google.com/maps?q=28.6289,77.2065' },
        message: 'Live GPS sandbox test delivery',
      });
    assert.equal(hookRes.status, 201);
    assert.equal(hookRes.body.accepted, true);

    const inboxRes = await request(app)
      .get('/api/sandbox/inbox')
      .set('Authorization', `Bearer ${authToken}`);
    assert.equal(inboxRes.status, 200);
    assert.ok(inboxRes.body.items.length >= 1);

    const clearRes = await request(app)
      .delete('/api/sandbox/inbox')
      .set('Authorization', `Bearer ${authToken}`);
    assert.equal(clearRes.status, 200);
  });
});
