import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { getDb } from '../db';
import { TtlCache } from '../utils/ttlCache';

const activeUserCache = new TtlCache<AuthPayload>(10_000, 1000);

export interface AuthPayload {
  userId: string;
  email: string;
  name: string;
  isDemo: boolean;
}

export interface AuthenticatedRequest extends Request {
  user?: AuthPayload;
}

export function signAuthToken(payload: AuthPayload): string {
  return jwt.sign(payload, env.jwtSecret, {
    algorithm: 'HS256',
    expiresIn: env.jwtExpiresIn as jwt.SignOptions['expiresIn'],
  });
}

export function verifyAuthToken(token: string): AuthPayload {
  const decoded = jwt.verify(token, env.jwtSecret, {
    algorithms: ['HS256'],
  }) as Partial<AuthPayload>;

  if (
    !decoded ||
    typeof decoded.userId !== 'string' ||
    !decoded.userId.trim() ||
    typeof decoded.email !== 'string' ||
    !decoded.email.trim()
  ) {
    throw new Error('INVALID_TOKEN_PAYLOAD');
  }

  return {
    userId: decoded.userId,
    email: decoded.email,
    name: typeof decoded.name === 'string' ? decoded.name : 'User',
    isDemo: Boolean(decoded.isDemo),
  };
}

export async function findActiveUserById(userId: string): Promise<AuthPayload | null> {
  const cached = activeUserCache.get(userId);
  if (cached) {
    return cached;
  }

  const db = getDb();
  const userRes = await db.query<{
    id: string;
    email: string;
    name: string;
    is_demo: boolean | number;
  }>('SELECT id, email, name, is_demo FROM users WHERE id = $1 LIMIT 1', [userId]);

  if (userRes.rows.length === 0) {
    return null;
  }

  const row = userRes.rows[0];
  const payload: AuthPayload = {
    userId: row.id,
    email: row.email,
    name: row.name,
    isDemo: Boolean(row.is_demo),
  };
  activeUserCache.set(userId, payload);
  return payload;
}

export function invalidateActiveUserCache(userId: string): void {
  activeUserCache.delete(userId);
}

export async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({
      error: 'Authentication required',
      code: 'AUTH_MISSING_TOKEN',
    });
    return;
  }

  const token = header.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({
      error: 'Authentication required',
      code: 'AUTH_MISSING_TOKEN',
    });
    return;
  }

  let decoded: AuthPayload;
  try {
    decoded = verifyAuthToken(token);
  } catch {
    res.status(401).json({
      error: 'Invalid or expired authentication token',
      code: 'AUTH_INVALID_TOKEN',
    });
    return;
  }

  try {
    const activeUser = await findActiveUserById(decoded.userId);
    if (!activeUser) {
      logger.warn('auth', 'Rejected valid JWT whose userId does not exist in users table', {
        userId: decoded.userId,
        method: req.method,
        path: req.originalUrl,
      });
      res.status(401).json({
        error: 'Your session is no longer valid because the user account does not exist in the current database. Please sign in again.',
        code: 'AUTH_USER_NOT_FOUND',
      });
      return;
    }

    req.user = activeUser;
    next();
  } catch (err) {
    next(err);
  }
}
