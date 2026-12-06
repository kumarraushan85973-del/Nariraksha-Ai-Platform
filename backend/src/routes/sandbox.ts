import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { env } from '../config/env';
import { getDb } from '../db';
import { type AuthenticatedRequest, requireAuth } from '../middleware/auth';
import { emitToUser } from '../services/socketService';
import { timingSafeEqualStrings } from '../utils/security';

const router = Router();

/**
 * Actual HTTP Sandbox Webhook Receiver.
 * Point ALERT_WEBHOOK_URL=http://localhost:5000/api/sandbox/webhook (or any external webhook)
 * to inspect real signed HTTP webhook deliveries inside NariRaksha AI.
 */
router.post('/webhook', async (req, res, next) => {
  try {
    const providedSecret = String(req.headers['x-nariraksha-secret'] || '');
    const secretConfigured = Boolean(env.alertWebhookSecret);
    if (secretConfigured && !timingSafeEqualStrings(providedSecret, env.alertWebhookSecret)) {
      res.status(401).json({ error: 'Invalid X-NariRaksha-Secret header', code: 'INVALID_WEBHOOK_SECRET' });
      return;
    }
    if (!secretConfigured && env.nodeEnv === 'production') {
      res.status(401).json({ error: 'Webhook secret must be configured in production', code: 'WEBHOOK_SECRET_REQUIRED' });
      return;
    }
    const secretVerified = secretConfigured || env.nodeEnv !== 'production';

    const body = (req.body || {}) as {
      contact?: { id?: string; name?: string; relationship?: string };
      alert?: { alertId?: string; mapsUrl?: string | null };
      message?: string;
    };

    const receiptId = `rcpt-${uuidv4().slice(0, 8)}`;
    const receivedAt = new Date().toISOString();
    const db = getDb();

    let ownerUserId: string | null = null;
    if (body.alert?.alertId) {
      const alertRes = await db.query<{ user_id: string }>(
        'SELECT user_id FROM emergency_alerts WHERE id = $1',
        [body.alert.alertId]
      );
      ownerUserId = alertRes.rows[0]?.user_id || null;
    }

    await db.query(
      `INSERT INTO sandbox_inbox (
        id, user_id, alert_id, contact_id, contact_name, channel, recipient_target,
        message, maps_url, payload_json, secret_verified, received_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
        receiptId,
        ownerUserId,
        body.alert?.alertId || null,
        body.contact?.id || null,
        body.contact?.name || 'Webhook Recipient',
        'webhook',
        env.alertWebhookUrl || 'http://localhost:5000/api/sandbox/webhook',
        body.message || 'NariRaksha AI Webhook Payload',
        body.alert?.mapsUrl || null,
        JSON.stringify(body),
        secretVerified,
        receivedAt,
      ]
    );

    if (ownerUserId) {
      emitToUser(ownerUserId, 'sandbox:received', {
        id: receiptId,
        contactName: body.contact?.name || 'Webhook Recipient',
        message: body.message || '',
        mapsUrl: body.alert?.mapsUrl || null,
        receivedAt,
      });
    }

    res.status(201).json({ accepted: true, receiptId, receivedAt });
  } catch (err) {
    next(err);
  }
});

router.get('/inbox', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const db = getDb();
    const rowsRes = await db.query<{
      id: string;
      user_id: string | null;
      alert_id: string | null;
      contact_id: string | null;
      contact_name: string;
      channel: string;
      recipient_target: string;
      message: string;
      maps_url: string | null;
      payload_json: string;
      secret_verified: boolean | number;
      received_at: string;
    }>(
      env.nodeEnv === 'production'
        ? 'SELECT * FROM sandbox_inbox WHERE user_id = $1 ORDER BY received_at DESC LIMIT 50'
        : 'SELECT * FROM sandbox_inbox WHERE user_id = $1 OR user_id IS NULL ORDER BY received_at DESC LIMIT 50',
      [req.user!.userId]
    );

    res.json({
      items: rowsRes.rows.map((r) => ({
        id: r.id,
        alertId: r.alert_id,
        contactId: r.contact_id,
        contactName: r.contact_name,
        channel: r.channel,
        recipientTarget: r.recipient_target,
        message: r.message,
        mapsUrl: r.maps_url,
        secretVerified: Boolean(r.secret_verified),
        receivedAt: r.received_at,
      })),
    });
  } catch (err) {
    next(err);
  }
});

router.delete('/inbox', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const db = getDb();
    await db.query(
      env.nodeEnv === 'production'
        ? 'DELETE FROM sandbox_inbox WHERE user_id = $1'
        : 'DELETE FROM sandbox_inbox WHERE user_id = $1 OR user_id IS NULL',
      [req.user!.userId]
    );
    res.json({ cleared: true });
  } catch (err) {
    next(err);
  }
});

export default router;
