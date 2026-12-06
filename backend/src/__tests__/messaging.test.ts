import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import axios from 'axios';
import request from 'supertest';
import { createApp } from '../app';
import { env } from '../config/env';
import { setDbForTesting } from '../db';
import { runMigrations } from '../db/migrate';
import { DEMO_USER_EMAIL, DEMO_USER_PASSWORD, seedDemoData } from '../db/seed';
import { SqliteAdapter } from '../db/sqliteAdapter';

describe('Global Universal Direct Messaging API & SOS Integration', () => {
  const testDb = new SqliteAdapter(':memory:');
  const app = createApp();
  let authToken = '';
  let liveWaMessageId = '';
  let liveWaWamid = 'wamid.test.nariraksha.001';
  let liveSmsMessageId = '';
  let liveSmsSid = 'SM_TEST_NARIRAKSHA_001';

  const originalEnv = { ...env };
  const originalAxiosPost = axios.post.bind(axios);
  const originalAxiosGet = axios.get.bind(axios);

  before(async () => {
    setDbForTesting(testDb);
    await runMigrations(testDb);
    await seedDemoData(testDb);

    const loginRes = await request(app).post('/api/auth/login').send({
      email: DEMO_USER_EMAIL,
      password: DEMO_USER_PASSWORD,
    });
    assert.equal(loginRes.status, 200);
    authToken = loginRes.body.token;
  });

  after(async () => {
    axios.post = originalAxiosPost;
    axios.get = originalAxiosGet;
    Object.assign(env, originalEnv);
    await testDb.close();
    setDbForTesting(null);
  });

  it('Rejects invalid international phone numbers cleanly', async () => {
    const res = await request(app)
      .post('/api/messaging/send-sms')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        phone: '12345',
        message: 'Emergency test',
        testMode: true,
      });
    assert.equal(res.status, 400);
    assert.equal(res.body.messages[0].status, 'FAILED');
    assert.equal(res.body.messages[0].providerStatusRaw, 'invalid_phone_number');
  });

  it('POST /api/messaging/send-sms supports global numbers in sandbox without claiming DELIVERED', async () => {
    const res = await request(app)
      .post('/api/messaging/send-sms')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        phones: ['+919876543210', '+14155552671', '+447400123456'],
        message: 'Emergency! Please help immediately.',
        testMode: true,
      });

    assert.equal(res.status, 200);
    assert.equal(res.body.testMode, true);
    assert.equal(res.body.messages.length, 3);
    assert.equal(res.body.messages[0].countryCode, 'IN');
    assert.equal(res.body.messages[1].countryCode, 'US');
    assert.equal(res.body.messages[2].countryCode, 'GB');
    assert.ok(res.body.messages.every((m: { status: string }) => m.status === 'SANDBOX_SIMULATED'));
  });

  it('POST /api/messaging/send-whatsapp enforces opt-in consent and template policy', async () => {
    // Missing consent -> 400
    const noConsent = await request(app)
      .post('/api/messaging/send-whatsapp')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        phone: '+919876543210',
        templateName: 'nariraksha_sos',
        parameters: { name: 'Test User', location: 'Google Maps Location' },
        testMode: true,
      });
    assert.equal(noConsent.status, 400);
    assert.equal(noConsent.body.messages[0].providerStatusRaw, 'consent_required');

    // Free text outside 24h session without templateName -> 400
    const noTemplate = await request(app)
      .post('/api/messaging/send-whatsapp')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        phone: '+919876543210',
        message: 'Arbitrary text bypass attempt',
        consentConfirmed: true,
        testMode: true,
      });
    assert.equal(noTemplate.status, 400);
    assert.equal(noTemplate.body.code, 'WHATSAPP_TEMPLATE_REQUIRED');

    // Valid template + consent -> SANDBOX_SIMULATED
    const valid = await request(app)
      .post('/api/messaging/send-whatsapp')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        phone: '+919876543210',
        templateName: 'nariraksha_sos',
        parameters: { name: 'Test User', location: 'Google Maps Location' },
        consentConfirmed: true,
        testMode: true,
      });
    assert.equal(valid.status, 200);
    assert.equal(valid.body.messages[0].status, 'SANDBOX_SIMULATED');
    assert.equal(valid.body.messages[0].templateId, 'nariraksha_sos');
  });

  it('Live provider mode: Twilio retries transient 503 & returns QUEUED (never DELIVERED), Meta returns ACCEPTED', async () => {
    env.twilioAccountSid = 'AC_TEST_SID';
    env.twilioAuthToken = 'twilio_test_secret_token';
    env.twilioFromNumber = '+14155550100';
    env.twilioAlphaSenderId = 'NARIRK';
    env.whatsappAccessToken = 'wa_test_access_token';
    env.whatsappPhoneNumberId = '100200300400';
    env.whatsappTemplateName = 'nariraksha_sos_alert';
    env.whatsappAppSecret = 'meta_webhook_secret_key';
    env.whatsappWebhookVerifyToken = 'verify_nariraksha_token';
    env.smsWebhookSecret = 'sms_webhook_secret_key';

    let twilioAttempts = 0;
    (axios as unknown as { post: typeof axios.post }).post = (async (url: string, data: unknown) => {
      if (url.includes('api.twilio.com')) {
        twilioAttempts += 1;
        if (twilioAttempts === 1) {
          const err = new Error('Twilio temporary 503') as Error & {
            isAxiosError: boolean;
            response: { status: number; data: Record<string, unknown> };
          };
          err.isAxiosError = true;
          err.response = { status: 503, data: { message: 'Service Unavailable' } };
          throw err;
        }
        // Verify US destinations never receive alphanumeric Sender ID
        const bodyStr = String(data);
        assert.ok(!bodyStr.includes('From=NARIRK'), 'US SMS must not use alphanumeric Sender ID');
        return {
          status: 201,
          data: { sid: liveSmsSid, status: 'queued' },
        };
      }

      if (url.includes('graph.facebook.com')) {
        return {
          status: 200,
          data: {
            messages: [{ id: liveWaWamid, message_status: 'accepted' }],
          },
        };
      }

      throw new Error(`Unexpected URL in mock: ${url}`);
    }) as typeof axios.post;

    const smsRes = await request(app)
      .post('/api/messaging/send-sms')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        phone: '+14155552671',
        message: 'Emergency! Please help immediately.',
        testMode: false,
      });

    assert.equal(smsRes.status, 200);
    assert.equal(twilioAttempts, 2);
    assert.equal(smsRes.body.messages[0].status, 'QUEUED');
    assert.equal(smsRes.body.messages[0].retryCount, 1);
    assert.equal(smsRes.body.messages[0].providerMessageId, liveSmsSid);
    liveSmsMessageId = smsRes.body.messages[0].id;

    const waRes = await request(app)
      .post('/api/messaging/send-whatsapp')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        phone: '+447911123456',
        messageType: 'SOS',
        consentConfirmed: true,
        testMode: false,
      });

    assert.equal(waRes.status, 200);
    assert.equal(waRes.body.messages[0].status, 'ACCEPTED');
    assert.equal(waRes.body.messages[0].providerMessageId, liveWaWamid);
    liveWaMessageId = waRes.body.messages[0].id;
  });

  it('POST /api/messaging/send-both continues WhatsApp even when SMS provider fails', async () => {
    (axios as unknown as { post: typeof axios.post }).post = (async (url: string) => {
      if (url.includes('api.twilio.com')) {
        const err = new Error('Twilio rejected') as Error & {
          isAxiosError: boolean;
          response: { status: number; data: { message: string } };
        };
        err.isAxiosError = true;
        err.response = { status: 400, data: { message: 'Destination blocked by carrier' } };
        throw err;
      }
      if (url.includes('graph.facebook.com')) {
        return {
          status: 200,
          data: {
            messages: [{ id: 'wamid.independent.002', message_status: 'accepted' }],
          },
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as typeof axios.post;

    const bothRes = await request(app)
      .post('/api/messaging/send-both')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        phone: '+971501234567',
        channels: ['sms', 'whatsapp'],
        messageType: 'SOS',
        consentConfirmed: true,
        testMode: false,
      });

    assert.equal(bothRes.status, 200);
    const smsMsg = bothRes.body.messages.find((m: { channel: string }) => m.channel === 'sms');
    const waMsg = bothRes.body.messages.find((m: { channel: string }) => m.channel === 'whatsapp');
    assert.equal(smsMsg.status, 'FAILED');
    assert.equal(waMsg.status, 'ACCEPTED');
    assert.equal(waMsg.providerMessageId, 'wamid.independent.002');
  });

  it('POST /api/webhooks/whatsapp verifies HMAC signature and transitions ACCEPTED -> DELIVERED', async () => {
    // 1. Verify GET challenge
    const verifyRes = await request(app)
      .get('/api/webhooks/whatsapp')
      .query({
        'hub.mode': 'subscribe',
        'hub.verify_token': 'verify_nariraksha_token',
        'hub.challenge': 'challenge_998877',
      });
    assert.equal(verifyRes.status, 200);
    assert.equal(verifyRes.text, 'challenge_998877');

    // 2. Reject invalid HMAC signature
    const webhookBody = {
      entry: [
        {
          changes: [
            {
              value: {
                statuses: [
                  {
                    id: liveWaWamid,
                    status: 'delivered',
                    timestamp: String(Math.floor(Date.now() / 1000)),
                  },
                ],
              },
            },
          ],
        },
      ],
    };
    const rawStr = JSON.stringify(webhookBody);

    const badSigRes = await request(app)
      .post('/api/webhooks/whatsapp')
      .set('Content-Type', 'application/json')
      .set('X-Hub-Signature-256', 'sha256=0000000000000000000000000000000000000000000000000000000000000000')
      .send(rawStr);
    assert.equal(badSigRes.status, 401);

    // 3. Accept valid HMAC-SHA256 signature and confirm DELIVERED
    const validSig =
      'sha256=' +
      crypto.createHmac('sha256', env.whatsappAppSecret).update(rawStr).digest('hex');

    const okRes = await request(app)
      .post('/api/webhooks/whatsapp')
      .set('Content-Type', 'application/json')
      .set('X-Hub-Signature-256', validSig)
      .send(rawStr);
    assert.equal(okRes.status, 200);
    assert.equal(okRes.body.updatedCount, 1);

    const statusRes = await request(app)
      .get(`/api/messaging/status/${liveWaMessageId}`)
      .set('Authorization', `Bearer ${authToken}`);
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.body.message.status, 'DELIVERED');
    assert.ok(statusRes.body.deliveryEvents.length >= 2);
  });

  it('POST /api/webhooks/sms-status updates queued SMS to DELIVERED', async () => {
    const hookRes = await request(app)
      .post('/api/webhooks/sms-status')
      .set('x-sms-webhook-secret', 'sms_webhook_secret_key')
      .send({
        MessageSid: liveSmsSid,
        MessageStatus: 'delivered',
        To: '+14155552671',
      });
    assert.equal(hookRes.status, 200);
    assert.equal(hookRes.body.updatedCount, 1);

    const statusRes = await request(app)
      .get(`/api/messaging/status/${liveSmsMessageId}`)
      .set('Authorization', `Bearer ${authToken}`);
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.body.message.status, 'DELIVERED');
  });

  it('POST /api/messaging/send-bulk enforces consent and sends to multiple countries', async () => {
    const blocked = await request(app)
      .post('/api/messaging/send-bulk')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        recipients: [{ phone: '+919876543210' }],
        channels: ['sms'],
        consentConfirmed: false,
        testMode: true,
      });
    assert.equal(blocked.status, 400);

    const ok = await request(app)
      .post('/api/messaging/send-bulk')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        recipients: [
          { phone: '+919876543210', name: 'Contact IN' },
          { phone: '+61412345678', name: 'Contact AU' },
        ],
        channels: ['sms', 'whatsapp'],
        messageType: 'SOS',
        consentConfirmed: true,
        testMode: true,
      });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.messages.length, 4);
  });

  it('POST /api/sos/activate notifies contacts + manual recipient and blocks immediate duplicate SOS', async () => {
    const sosRes = await request(app)
      .post('/api/sos/activate')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        latitude: 28.6315,
        longitude: 77.2167,
        locationLabel: 'Connaught Place, New Delhi',
        additionalRecipients: [
          {
            phone: '+447911123456',
            name: 'UK Emergency Contact',
            channels: ['sms', 'whatsapp'],
            consentConfirmed: true,
          },
        ],
        testMode: true,
      });

    assert.equal(sosRes.status, 201);
    assert.equal(sosRes.body.alert.status, 'confirmed_dispatched');
    assert.ok(sosRes.body.messages.length >= 2);
    assert.ok(
      sosRes.body.messages.some((m: { recipientPhone: string }) => m.recipientPhone === '+447911123456')
    );

    // Immediate duplicate SOS activation within 5s must be prevented
    const dupSos = await request(app)
      .post('/api/sos/activate')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ testMode: true });
    assert.equal(dupSos.status, 409);
    assert.equal(dupSos.body.code, 'DUPLICATE_SOS_PREVENTED');
  });

  it('GET /api/messaging/history lists logged messages with filtering', async () => {
    const histRes = await request(app)
      .get('/api/messaging/history?channel=whatsapp&status=DELIVERED')
      .set('Authorization', `Bearer ${authToken}`);
    assert.equal(histRes.status, 200);
    assert.ok(histRes.body.messages.length >= 1);
    assert.ok(
      histRes.body.messages.every(
        (m: { channel: string; status: string }) =>
          m.channel === 'whatsapp' && m.status === 'DELIVERED'
      )
    );
  });
});
