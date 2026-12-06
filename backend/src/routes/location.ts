import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { z } from 'zod';
import { logger } from '../config/logger';
import { getDb } from '../db';
import { type AuthenticatedRequest, requireAuth } from '../middleware/auth';
import { validateBody } from '../middleware/validate';
import { getLatestLocation, getUserSettings } from '../services/emergencyService';
import { notificationService } from '../services/notifications/notificationService';
import type { NotificationChannel, NotificationContact } from '../services/notifications/types';
import { emitToUser } from '../services/socketService';

const router = Router();

const locationUpdateSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  accuracy: z.number().min(0).max(100000).nullable().optional(),
  addressLabel: z.string().max(180).nullable().optional(),
  source: z.enum(['browser_gps', 'manual_fallback', 'demo_preset']).default('browser_gps'),
});

router.post('/update', requireAuth, validateBody(locationUpdateSchema), async (req: AuthenticatedRequest, res, next) => {
  try {
    const body = req.body as z.infer<typeof locationUpdateSchema>;
    const db = getDb();
    const id = uuidv4();
    const recordedAt = new Date().toISOString();
    const mapsUrl = `https://www.google.com/maps?q=${body.latitude},${body.longitude}`;

    await db.query(
      `INSERT INTO locations (id, user_id, latitude, longitude, accuracy, address_label, maps_url, source, recorded_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        id,
        req.user!.userId,
        body.latitude,
        body.longitude,
        body.accuracy ?? null,
        body.addressLabel ?? null,
        mapsUrl,
        body.source,
        recordedAt,
      ]
    );

    const location = {
      id,
      latitude: body.latitude,
      longitude: body.longitude,
      accuracy: body.accuracy ?? null,
      addressLabel: body.addressLabel ?? null,
      mapsUrl,
      source: body.source,
      recordedAt,
    };

    emitToUser(req.user!.userId, 'location:updated', location);
    logger.info('location', 'Recorded user location update', {
      userId: req.user!.userId,
      locationId: id,
      source: body.source,
    });
    res.status(201).json({ location });
  } catch (err) {
    next(err);
  }
});

router.get('/latest', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const location = await getLatestLocation(req.user!.userId);
    res.json({
      available: Boolean(location),
      location,
    });
  } catch (err) {
    next(err);
  }
});

const shareLiveSchema = z.object({
  contactIds: z.array(z.string().min(1)).min(1),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
  accuracy: z.number().min(0).max(100000).nullable().optional(),
  source: z.enum(['browser_gps', 'manual_fallback', 'demo_preset']).default('browser_gps'),
});

router.post('/share-live', requireAuth, validateBody(shareLiveSchema), async (req: AuthenticatedRequest, res, next) => {
  try {
    const userId = req.user!.userId;
    const body = req.body as z.infer<typeof shareLiveSchema>;
    const db = getDb();
    const [settings, latestLoc] = await Promise.all([
      getUserSettings(userId),
      getLatestLocation(userId),
    ]);

    let latitude = body.latitude ?? latestLoc?.latitude ?? null;
    let longitude = body.longitude ?? latestLoc?.longitude ?? null;
    if (latitude === null || longitude === null) {
      res.status(400).json({
        error: 'No GPS or fallback location available to share. Capture GPS or save a manual pin first.',
        code: 'LOCATION_UNAVAILABLE',
      });
      return;
    }

    const mapsUrl = `https://www.google.com/maps?q=${latitude},${longitude}`;
    const recordedAt = new Date().toISOString();

    if (body.latitude !== undefined && body.longitude !== undefined) {
      const locId = uuidv4();
      await db.query(
        `INSERT INTO locations (id, user_id, latitude, longitude, accuracy, address_label, maps_url, source, recorded_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          locId,
          userId,
          latitude,
          longitude,
          body.accuracy ?? null,
          'Live GPS Shared With Selected Contacts',
          mapsUrl,
          body.source,
          recordedAt,
        ]
      );
      emitToUser(userId, 'location:updated', {
        id: locId,
        latitude,
        longitude,
        accuracy: body.accuracy ?? null,
        addressLabel: 'Live GPS Shared With Selected Contacts',
        mapsUrl,
        source: body.source,
        recordedAt,
      });
    }

    const contactsRes = await db.query<{
      id: string;
      name: string;
      phone: string;
      email: string;
      preferred_method: NotificationChannel;
      is_test_contact: boolean | number;
    }>(
      'SELECT id, name, phone, email, preferred_method, is_test_contact FROM trusted_contacts WHERE user_id = $1',
      [userId]
    );

    const selectedIdSet = new Set(body.contactIds);
    const recipients: NotificationContact[] = contactsRes.rows
      .filter((c) => selectedIdSet.has(c.id))
      .map((c) => ({
        id: c.id,
        name: c.name,
        phone: c.phone,
        email: c.email,
        preferredMethod: c.preferred_method,
        isTestContact: Boolean(c.is_test_contact),
      }));

    if (recipients.length === 0) {
      res.status(400).json({
        error: 'None of the selected contacts were found.',
        code: 'NO_VALID_RECIPIENTS',
      });
      return;
    }

    const deliveries = await notificationService.dispatchBatch(recipients, {
      alertId: `live-gps-${uuidv4().slice(0, 8)}`,
      userName: req.user!.name,
      detectedKeyword: 'live_gps_share',
      soundCategory: 'live_location_update',
      confidence: 1,
      latitude,
      longitude,
      mapsUrl,
      triggeredAt: recordedAt,
      testMode: settings.testMode,
    });

    res.json({
      mapsUrl,
      latitude,
      longitude,
      testMode: settings.testMode,
      deliveries,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
