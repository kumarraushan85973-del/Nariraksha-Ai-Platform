import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { z } from 'zod';
import { getDb } from '../db';
import { type AuthenticatedRequest, requireAuth } from '../middleware/auth';
import { validateBody } from '../middleware/validate';
import { getLatestLocation } from '../services/emergencyService';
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

export default router;
