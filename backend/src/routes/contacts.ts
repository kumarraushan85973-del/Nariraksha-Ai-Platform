import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { z } from 'zod';
import { getDb } from '../db';
import { type AuthenticatedRequest, requireAuth } from '../middleware/auth';
import { validateBody, validateParamId } from '../middleware/validate';
import { getLatestLocation, getUserSettings } from '../services/emergencyService';
import { notificationService } from '../services/notifications/notificationService';
import type { NotificationChannel } from '../services/notifications/types';

const router = Router();

const contactSchema = z.object({
  name: z.string().trim().min(2).max(80),
  phone: z.string().trim().min(6).max(25),
  email: z.string().trim().email(),
  relationship: z.string().trim().min(2).max(50),
  preferredMethod: z.enum(['sms', 'email', 'whatsapp', 'webhook']),
  isTestContact: z.boolean().default(false),
  shareLiveGps: z.boolean().default(true),
});

function mapContactRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    name: String(row.name),
    phone: String(row.phone),
    email: String(row.email),
    relationship: String(row.relationship),
    preferredMethod: String(row.preferred_method) as NotificationChannel,
    isTestContact: Boolean(row.is_test_contact),
    shareLiveGps: row.share_live_gps === undefined ? true : Boolean(row.share_live_gps),
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
  };
}

router.get('/', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const db = getDb();
    const result = await db.query(
      'SELECT * FROM trusted_contacts WHERE user_id = $1 ORDER BY created_at DESC',
      [req.user!.userId]
    );
    res.json({ contacts: result.rows.map(mapContactRow) });
  } catch (err) {
    next(err);
  }
});

router.post('/', requireAuth, validateBody(contactSchema), async (req: AuthenticatedRequest, res, next) => {
  try {
    const body = req.body as z.infer<typeof contactSchema>;
    const db = getDb();
    const id = uuidv4();
    const now = new Date().toISOString();

    await db.query(
      `INSERT INTO trusted_contacts (
        id, user_id, name, phone, email, relationship, preferred_method, is_test_contact, share_live_gps, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        id,
        req.user!.userId,
        body.name,
        body.phone,
        body.email,
        body.relationship,
        body.preferredMethod,
        body.isTestContact,
        body.shareLiveGps,
        now,
        now,
      ]
    );

    const created = await db.query('SELECT * FROM trusted_contacts WHERE id = $1', [id]);
    res.status(201).json({ contact: mapContactRow(created.rows[0]) });
  } catch (err) {
    next(err);
  }
});

router.put('/:id', requireAuth, validateParamId('id'), validateBody(contactSchema.partial()), async (req: AuthenticatedRequest, res, next) => {
  try {
    const db = getDb();
    const existingRes = await db.query(
      'SELECT * FROM trusted_contacts WHERE id = $1 AND user_id = $2',
      [req.params.id, req.user!.userId]
    );

    if (existingRes.rows.length === 0) {
      res.status(404).json({ error: 'Trusted contact not found', code: 'CONTACT_NOT_FOUND' });
      return;
    }

    const existing = mapContactRow(existingRes.rows[0]);
    const updates = req.body as Partial<z.infer<typeof contactSchema>>;
    const now = new Date().toISOString();

    await db.query(
      `UPDATE trusted_contacts
       SET name = $1, phone = $2, email = $3, relationship = $4,
           preferred_method = $5, is_test_contact = $6, share_live_gps = $7, updated_at = $8
       WHERE id = $9 AND user_id = $10`,
      [
        updates.name ?? existing.name,
        updates.phone ?? existing.phone,
        updates.email ?? existing.email,
        updates.relationship ?? existing.relationship,
        updates.preferredMethod ?? existing.preferredMethod,
        updates.isTestContact ?? existing.isTestContact,
        updates.shareLiveGps ?? existing.shareLiveGps,
        now,
        req.params.id,
        req.user!.userId,
      ]
    );

    const updatedRes = await db.query('SELECT * FROM trusted_contacts WHERE id = $1', [req.params.id]);
    res.json({ contact: mapContactRow(updatedRes.rows[0]) });
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', requireAuth, validateParamId('id'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const db = getDb();
    const result = await db.query(
      'DELETE FROM trusted_contacts WHERE id = $1 AND user_id = $2',
      [req.params.id, req.user!.userId]
    );
    if (result.rowCount === 0) {
      res.status(404).json({ error: 'Trusted contact not found', code: 'CONTACT_NOT_FOUND' });
      return;
    }
    res.json({ deleted: true, id: req.params.id });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/test', requireAuth, validateParamId('id'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const db = getDb();
    const contactRes = await db.query(
      'SELECT * FROM trusted_contacts WHERE id = $1 AND user_id = $2',
      [req.params.id, req.user!.userId]
    );

    if (contactRes.rows.length === 0) {
      res.status(404).json({ error: 'Trusted contact not found', code: 'CONTACT_NOT_FOUND' });
      return;
    }

    const contact = mapContactRow(contactRes.rows[0]);
    if (!contact.isTestContact) {
      res.status(400).json({
        error: 'Test notifications may only be sent to contacts explicitly marked as Test Contacts.',
        code: 'NOT_A_TEST_CONTACT',
      });
      return;
    }

    const [settings, latestLoc] = await Promise.all([
      getUserSettings(req.user!.userId),
      getLatestLocation(req.user!.userId),
    ]);

    const delivery = await notificationService.dispatchToContact(contact, {
      alertId: `test-${uuidv4().slice(0, 8)}`,
      userName: req.user!.name,
      detectedKeyword: 'test_notification',
      soundCategory: 'test_verification',
      confidence: 1,
      latitude: latestLoc?.latitude ?? null,
      longitude: latestLoc?.longitude ?? null,
      mapsUrl: latestLoc?.mapsUrl ?? null,
      triggeredAt: new Date().toISOString(),
      testMode: settings.testMode,
      isTestNotification: true,
    });

    res.json({ delivery, testMode: settings.testMode });
  } catch (err) {
    next(err);
  }
});

export default router;
