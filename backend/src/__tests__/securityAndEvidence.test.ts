import assert from 'node:assert/strict';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { createApp } from '../app';
import { env, validateSecurityConfig } from '../config/env';
import { setDbForTesting } from '../db';
import { runMigrations } from '../db/migrate';
import { DEMO_USER_EMAIL, DEMO_USER_PASSWORD, seedDemoData } from '../db/seed';
import { SqliteAdapter } from '../db/sqliteAdapter';
import { verifyMetaWebhookSignature } from '../services/whatsappService';
import {
  isAllowedMediaMimeType,
  isPathInsideRoot,
  isValidHttpUrl,
  parseBoundedLimit,
  resolveSafeStoragePath,
  timingSafeEqualStrings,
} from '../utils/security';

describe('Security, Isolation & Extended Video Recording Tests', () => {
  const testDb = new SqliteAdapter(':memory:');
  const app = createApp();
  const originalEnv = { ...env };

  let userAToken = '';
  let userBToken = '';
  let userAAlertId = '';
  let userAEvidenceId = '';
  let userAContactId = '';

  before(async () => {
    setDbForTesting(testDb);
    await runMigrations(testDb);
    await seedDemoData(testDb);

    const loginA = await request(app).post('/api/auth/login').send({
      email: DEMO_USER_EMAIL,
      password: DEMO_USER_PASSWORD,
    });
    assert.equal(loginA.status, 200);
    userAToken = loginA.body.token;

    const regB = await request(app).post('/api/auth/register').send({
      name: 'User B Isolation',
      email: `userb.${Date.now()}@nariraksha.local`,
      password: 'StrongPassword@99',
    });
    assert.equal(regB.status, 201);
    userBToken = regB.body.token;

    const contactsA = await request(app)
      .get('/api/contacts')
      .set('Authorization', `Bearer ${userAToken}`);
    userAContactId = contactsA.body.contacts[0].id;

    const alertRes = await request(app)
      .post('/api/emergency/detect')
      .set('Authorization', `Bearer ${userAToken}`)
      .send({
        triggerType: 'test_simulation',
        detectedKeyword: 'security_test',
        soundCategory: 'shouting',
        confidence: 0.9,
        testMode: true,
      });
    assert.equal(alertRes.status, 201);
    userAAlertId = alertRes.body.alert.id;
  });

  after(async () => {
    Object.assign(env, originalEnv);
    await testDb.close();
    setDbForTesting(null);
  });

  it('Security helpers validate URLs, MIME types, paths, limits, and timing-safe comparisons', () => {
    assert.equal(timingSafeEqualStrings('secret-123', 'secret-123'), true);
    assert.equal(timingSafeEqualStrings('secret-123', 'secret-124'), false);
    assert.equal(timingSafeEqualStrings('short', 'much-longer-secret'), false);

    assert.equal(isValidHttpUrl('https://example.com/webhook'), true);
    assert.equal(isValidHttpUrl('http://localhost:5000/api/sandbox/webhook'), true);
    assert.equal(isValidHttpUrl('ftp://example.com/file'), false);
    assert.equal(isValidHttpUrl('javascript:alert(1)'), false);
    assert.equal(isValidHttpUrl('not-a-url'), false);

    assert.equal(isAllowedMediaMimeType('video/webm;codecs=vp8,opus'), true);
    assert.equal(isAllowedMediaMimeType('audio/mp4'), true);
    assert.equal(isAllowedMediaMimeType('text/html'), false);
    assert.equal(isAllowedMediaMimeType('image/svg+xml'), false);
    assert.equal(isAllowedMediaMimeType('application/javascript'), false);
    assert.equal(isAllowedMediaMimeType('video/webm;filename=evil.html'), false);

    const root = path.resolve('data', 'evidence');
    const safePath = resolveSafeStoragePath(root, 'user-123', 'clip.webm');
    assert.equal(isPathInsideRoot(root, safePath), true);
    assert.equal(isPathInsideRoot(root, path.resolve(root, '..', 'nariraksha.db')), false);

    assert.equal(parseBoundedLimit('abc', 50, 100), 50);
    assert.equal(parseBoundedLimit('-5', 50, 100), 50);
    assert.equal(parseBoundedLimit('500', 50, 100), 100);
    assert.equal(parseBoundedLimit('25', 50, 100), 25);
  });

  it('Rejects tampered, missing, or wrong-secret JWTs and enforces production JWT_SECRET check', async () => {
    const emptyBearer = await request(app)
      .get('/api/dashboard')
      .set('Authorization', 'Bearer ');
    assert.equal(emptyBearer.status, 401);

    const badSecretToken = jwt.sign(
      { userId: 'demo-user-nariraksha-001', email: DEMO_USER_EMAIL, name: 'Demo', isDemo: true },
      'wrong-secret-key',
      { algorithm: 'HS256' }
    );
    const badRes = await request(app)
      .get('/api/dashboard')
      .set('Authorization', `Bearer ${badSecretToken}`);
    assert.equal(badRes.status, 401);

    const missingPayloadToken = jwt.sign({ email: 'only@email.com' }, env.jwtSecret, {
      algorithm: 'HS256',
    });
    const invalidPayloadRes = await request(app)
      .get('/api/dashboard')
      .set('Authorization', `Bearer ${missingPayloadToken}`);
    assert.equal(invalidPayloadRes.status, 401);

    env.nodeEnv = 'production';
    env.jwtSecret = 'short';
    assert.throws(() => validateSecurityConfig(), /SECURITY_CONFIG_ERROR/);
    env.nodeEnv = originalEnv.nodeEnv;
    env.jwtSecret = originalEnv.jwtSecret;
  });

  it('Rejects unsafe MIME types and invalid base64 on SOS evidence upload', async () => {
    const htmlUpload = await request(app)
      .post(`/api/emergency/${userAAlertId}/evidence`)
      .set('Authorization', `Bearer ${userAToken}`)
      .send({
        mediaType: 'video_audio',
        mimeType: 'text/html',
        dataBase64: Buffer.from('<script>alert(1)</script>').toString('base64'),
        durationMs: 1000,
      });
    assert.equal(htmlUpload.status, 400);

    const badBase64 = await request(app)
      .post(`/api/emergency/${userAAlertId}/evidence`)
      .set('Authorization', `Bearer ${userAToken}`)
      .send({
        mediaType: 'video_audio',
        mimeType: 'video/webm',
        dataBase64: '!!!not-valid-base64!!!',
        durationMs: 1000,
      });
    assert.equal(badBase64.status, 400);
    assert.equal(badBase64.body.code, 'INVALID_BASE64_MEDIA');
  });

  it('Supports extended SOS recording duration settings (30s..600s) and large (>5MB) video uploads', async () => {
    const initialSettings = await request(app)
      .get('/api/settings')
      .set('Authorization', `Bearer ${userAToken}`);
    assert.equal(initialSettings.status, 200);
    assert.equal(initialSettings.body.settings.sosRecordingDurationSeconds, 180);

    const tooShort = await request(app)
      .put('/api/settings')
      .set('Authorization', `Bearer ${userAToken}`)
      .send({ sosRecordingDurationSeconds: 10 });
    assert.equal(tooShort.status, 400);

    const tooLong = await request(app)
      .put('/api/settings')
      .set('Authorization', `Bearer ${userAToken}`)
      .send({ sosRecordingDurationSeconds: 900 });
    assert.equal(tooLong.status, 400);

    const updated = await request(app)
      .put('/api/settings')
      .set('Authorization', `Bearer ${userAToken}`)
      .send({ sosRecordingDurationSeconds: 300, countdownSeconds: 18 });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.settings.sosRecordingDurationSeconds, 300);
    assert.equal(updated.body.settings.countdownSeconds, 18);

    const countdownAlertRes = await request(app)
      .post('/api/emergency/detect')
      .set('Authorization', `Bearer ${userAToken}`)
      .send({
        triggerType: 'test_simulation',
        detectedKeyword: 'countdown_check',
        soundCategory: 'shouting',
        confidence: 0.91,
        testMode: true,
      });
    assert.equal(countdownAlertRes.status, 201);
    assert.equal(countdownAlertRes.body.alert.countdownSeconds, 18);

    // Verify global JSON body limit blocks >5MB on standard endpoints
    const oversizedLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: DEMO_USER_EMAIL, password: 'x'.repeat(6 * 1024 * 1024) });
    assert.equal(oversizedLogin.status, 413);

    // Verify dedicated 65MB limit accepts >5MB extended video evidence (~6.2MB base64)
    const largeBytes = Buffer.alloc(4_600_000, 0x41);
    const largeBase64 = largeBytes.toString('base64');
    assert.ok(largeBase64.length > 6_000_000);

    const uploadRes = await request(app)
      .post(`/api/emergency/${userAAlertId}/evidence`)
      .set('Authorization', `Bearer ${userAToken}`)
      .send({
        mediaType: 'video_audio',
        mimeType: 'video/webm;codecs=vp8,opus',
        dataBase64: largeBase64,
        durationMs: 300_000, // 5 minutes
      });
    assert.equal(uploadRes.status, 201);
    assert.equal(uploadRes.body.evidence.durationMs, 300_000);
    userAEvidenceId = uploadRes.body.evidence.id;

    const downloadRes = await request(app)
      .get(`/api/emergency/evidence/${userAEvidenceId}`)
      .set('Authorization', `Bearer ${userAToken}`);
    assert.equal(downloadRes.status, 200);
    assert.equal(downloadRes.headers['x-content-type-options'], 'nosniff');
    assert.equal(downloadRes.headers['cache-control'], 'no-store');
  });

  it('Enforces cross-user (IDOR) isolation across alerts, evidence, contacts, and GPS', async () => {
    assert.ok(userAEvidenceId, 'Expected User A evidence ID to be created first');
    const evGetB = await request(app)
      .get(`/api/emergency/evidence/${userAEvidenceId}`)
      .set('Authorization', `Bearer ${userBToken}`);
    assert.equal(evGetB.status, 404);

    const evDelB = await request(app)
      .delete(`/api/emergency/evidence/${userAEvidenceId}`)
      .set('Authorization', `Bearer ${userBToken}`);
    assert.equal(evDelB.status, 404);

    const confirmB = await request(app)
      .post('/api/emergency/confirm')
      .set('Authorization', `Bearer ${userBToken}`)
      .send({ alertId: userAAlertId });
    assert.equal(confirmB.status, 404);

    const cancelB = await request(app)
      .post('/api/emergency/cancel')
      .set('Authorization', `Bearer ${userBToken}`)
      .send({ alertId: userAAlertId });
    assert.equal(cancelB.status, 404);

    const trailB = await request(app)
      .get(`/api/emergency/${userAAlertId}/location-trail`)
      .set('Authorization', `Bearer ${userBToken}`);
    assert.equal(trailB.status, 404);

    const contactPutB = await request(app)
      .put(`/api/contacts/${userAContactId}`)
      .set('Authorization', `Bearer ${userBToken}`)
      .send({ name: 'Hijacked' });
    assert.equal(contactPutB.status, 404);

    const contactDelB = await request(app)
      .delete(`/api/contacts/${userAContactId}`)
      .set('Authorization', `Bearer ${userBToken}`);
    assert.equal(contactDelB.status, 404);

    // Clean up User A's large evidence artifact from disk
    const cleanup = await request(app)
      .delete(`/api/emergency/evidence/${userAEvidenceId}`)
      .set('Authorization', `Bearer ${userAToken}`);
    assert.equal(cleanup.status, 200);
  });

  it('Hardens webhook verification and safely handles non-numeric history limits', async () => {
    env.whatsappAppSecret = 'meta_secret_for_test';
    assert.equal(
      verifyMetaWebhookSignature(Buffer.from('{}'), 'sha256=zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz'),
      false
    );

    // Production SMS webhook rejects unauthenticated calls when no secret is configured
    env.nodeEnv = 'production';
    env.smsWebhookSecret = '';
    env.msg91WebhookSecret = '';
    const unauthSmsHook = await request(app)
      .post('/api/webhooks/sms-status')
      .send({ MessageSid: 'SM123', MessageStatus: 'delivered' });
    assert.equal(unauthSmsHook.status, 401);

    // Sandbox webhook rejects invalid secret
    env.alertWebhookSecret = 'expected-webhook-secret';
    const badSandboxHook = await request(app)
      .post('/api/sandbox/webhook')
      .set('X-NariRaksha-Secret', 'wrong-secret')
      .send({ message: 'spoofed' });
    assert.equal(badSandboxHook.status, 401);

    env.nodeEnv = originalEnv.nodeEnv;
    env.smsWebhookSecret = originalEnv.smsWebhookSecret;
    env.msg91WebhookSecret = originalEnv.msg91WebhookSecret;
    env.alertWebhookSecret = originalEnv.alertWebhookSecret;
    env.whatsappAppSecret = originalEnv.whatsappAppSecret;

    const voiceHist = await request(app)
      .get('/api/voice/history?limit=notanumber')
      .set('Authorization', `Bearer ${userAToken}`);
    assert.equal(voiceHist.status, 200);

    const msgHist = await request(app)
      .get('/api/messaging/history?limit=notanumber')
      .set('Authorization', `Bearer ${userAToken}`);
    assert.equal(msgHist.status, 200);

    // Stale or cross-user sessionId must not trigger SQLite FK 500 error
    const staleSessionAnalyze = await request(app)
      .post('/api/voice/analyze')
      .set('Authorization', `Bearer ${userAToken}`)
      .send({
        sessionId: 'non-existent-session-id',
        transcript: 'Help me!',
        language: 'bilingual',
        autoTriggerAlert: false,
        acousticFeatures: {
          rmsEnergy: 0.72,
          peakAmplitude: 0.88,
          zeroCrossingRate: 0.22,
          spectralCentroidHz: 1850,
          highFreqRatio: 0.56,
          crestFactor: 3.9,
          onsetSpikeScore: 0.81,
          durationMs: 2200,
        },
      });
    assert.equal(staleSessionAnalyze.status, 200);
    assert.equal(staleSessionAnalyze.body.detection.isEmergency, true);
  });

  it('Prevents arbitrary spoken words from starting SOS and enforces keywordOnlyMode & customKeywordsOnly', async () => {
    // 1. Ordinary words spoken loudly must NOT start SOS
    const ordinaryLoud = await request(app)
      .post('/api/voice/analyze')
      .set('Authorization', `Bearer ${userAToken}`)
      .send({
        transcript: 'Hello good morning everyone testing microphone volume',
        language: 'bilingual',
        autoTriggerAlert: true,
        acousticFeatures: {
          rmsEnergy: 0.78,
          peakAmplitude: 0.9,
          zeroCrossingRate: 0.22,
          spectralCentroidHz: 1550,
          highFreqRatio: 0.45,
          crestFactor: 3.1,
          onsetSpikeScore: 0.8,
          durationMs: 2200,
        },
      });
    assert.equal(ordinaryLoud.status, 200);
    assert.equal(ordinaryLoud.body.detection.isEmergency, false);
    assert.equal(ordinaryLoud.body.detection.soundCategory, 'speech_normal');
    assert.equal(ordinaryLoud.body.emergencyAlert, null);

    // 2. keywordOnlyMode blocks loud non-keyword scream acoustics too
    const keywordOnlyAcoustic = await request(app)
      .post('/api/voice/analyze')
      .set('Authorization', `Bearer ${userAToken}`)
      .send({
        transcript: '',
        language: 'bilingual',
        autoTriggerAlert: true,
        keywordOnlyMode: true,
        acousticFeatures: {
          rmsEnergy: 0.88,
          peakAmplitude: 0.97,
          zeroCrossingRate: 0.38,
          spectralCentroidHz: 2800,
          highFreqRatio: 0.76,
          crestFactor: 5.2,
          onsetSpikeScore: 0.92,
          durationMs: 2200,
        },
      });
    assert.equal(keywordOnlyAcoustic.status, 200);
    assert.equal(keywordOnlyAcoustic.body.detection.isEmergency, false);
    assert.equal(keywordOnlyAcoustic.body.emergencyAlert, null);

    // 3. customKeywordsOnly ignores built-in "help" and triggers only on configured custom keywords
    const builtinIgnored = await request(app)
      .post('/api/voice/analyze')
      .set('Authorization', `Bearer ${userAToken}`)
      .send({
        transcript: 'help',
        language: 'en',
        autoTriggerAlert: true,
        keywordOnlyMode: true,
        customKeywordsOnly: true,
        acousticFeatures: {
          rmsEnergy: 0.45,
          peakAmplitude: 0.65,
          zeroCrossingRate: 0.16,
          spectralCentroidHz: 950,
          highFreqRatio: 0.32,
          crestFactor: 2.5,
          onsetSpikeScore: 0.35,
          durationMs: 2200,
        },
      });
    assert.equal(builtinIgnored.status, 200);
    assert.equal(builtinIgnored.body.detection.isEmergency, false);
    assert.equal(builtinIgnored.body.emergencyAlert, null);

    // 4. Configured custom keyword ("leave me alone") triggers SOS cleanly
    const customTriggered = await request(app)
      .post('/api/voice/analyze')
      .set('Authorization', `Bearer ${userAToken}`)
      .send({
        transcript: 'leave me alone',
        language: 'en',
        autoTriggerAlert: true,
        keywordOnlyMode: true,
        customKeywordsOnly: true,
        acousticFeatures: {
          rmsEnergy: 0.45,
          peakAmplitude: 0.65,
          zeroCrossingRate: 0.16,
          spectralCentroidHz: 950,
          highFreqRatio: 0.32,
          crestFactor: 2.5,
          onsetSpikeScore: 0.35,
          durationMs: 2200,
        },
      });
    assert.equal(customTriggered.status, 200);
    assert.equal(customTriggered.body.detection.isEmergency, true);
    assert.equal(customTriggered.body.detection.detectedKeyword, 'leave me alone');
    assert.ok(customTriggered.body.emergencyAlert?.id);
  });
});
