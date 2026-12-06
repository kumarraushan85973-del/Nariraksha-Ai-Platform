import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { z } from 'zod';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { getDb } from '../db';
import { type AuthenticatedRequest, requireAuth, signAuthToken } from '../middleware/auth';
import { authRateLimiter } from '../middleware/rateLimiter';
import { validateBody } from '../middleware/validate';

const router = Router();

// Precomputed dummy hash to equalize login timing when an account does not exist
const DUMMY_BCRYPT_HASH = '$2a$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy';

const registerSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().email().toLowerCase(),
  password: z.string().min(8).max(128),
});

const loginSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
  password: z.string().min(1),
});

router.post('/register', authRateLimiter, validateBody(registerSchema), async (req, res, next) => {
  try {
    const { name, email, password } = req.body as z.infer<typeof registerSchema>;
    const db = getDb();

    const existing = await db.query<{ id: string }>('SELECT id FROM users WHERE email = $1', [email]);
    if (existing.rows.length > 0) {
      res.status(409).json({ error: 'An account with this email already exists', code: 'EMAIL_EXISTS' });
      return;
    }

    const userId = uuidv4();
    const passwordHash = await bcrypt.hash(password, 10);

    await db.transaction(async (tx) => {
      await tx.query(
        'INSERT INTO users (id, name, email, password_hash, role, is_demo) VALUES ($1, $2, $3, $4, $5, $6)',
        [userId, name, email, passwordHash, 'user', false]
      );

      await tx.query(
        `INSERT INTO user_settings (
          user_id, custom_keywords_json, confidence_threshold, countdown_seconds,
          active_ai_provider, consent_cloud_audio, sos_recording_duration_seconds,
          test_mode, preferred_language
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          userId,
          JSON.stringify([]),
          env.defaultConfidenceThreshold,
          env.defaultCountdownSeconds,
          env.activeAiProvider,
          false,
          env.defaultSosRecordingSeconds,
          env.prototypeTestMode,
          'bilingual',
        ]
      );
    });

    const token = signAuthToken({ userId, email, name, isDemo: false });
    logger.info('auth', 'User registered', { userId, email });

    res.status(201).json({
      token,
      user: { id: userId, name, email, isDemo: false },
    });
  } catch (err) {
    next(err);
  }
});

router.get('/me', requireAuth, (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  res.json({
    user: {
      id: user.userId,
      name: user.name,
      email: user.email,
      isDemo: user.isDemo,
    },
  });
});

router.post('/login', authRateLimiter, validateBody(loginSchema), async (req, res, next) => {
  try {
    const { email, password } = req.body as z.infer<typeof loginSchema>;
    const db = getDb();

    const userRes = await db.query<{
      id: string;
      name: string;
      email: string;
      password_hash: string;
      is_demo: boolean | number;
    }>('SELECT id, name, email, password_hash, is_demo FROM users WHERE email = $1', [email]);

    if (userRes.rows.length === 0) {
      await bcrypt.compare(password, DUMMY_BCRYPT_HASH);
      res.status(401).json({ error: 'Invalid email or password', code: 'INVALID_CREDENTIALS' });
      return;
    }

    const user = userRes.rows[0];
    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) {
      res.status(401).json({ error: 'Invalid email or password', code: 'INVALID_CREDENTIALS' });
      return;
    }

    const isDemo = Boolean(user.is_demo);
    const token = signAuthToken({ userId: user.id, email: user.email, name: user.name, isDemo });
    logger.info('auth', 'User logged in', { userId: user.id, isDemo });

    res.json({
      token,
      user: { id: user.id, name: user.name, email: user.email, isDemo },
    });
  } catch (err) {
    next(err);
  }
});

export default router;
