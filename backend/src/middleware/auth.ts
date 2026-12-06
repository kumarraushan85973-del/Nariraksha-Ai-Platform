import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';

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

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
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

  try {
    req.user = verifyAuthToken(token);
    next();
  } catch {
    res.status(401).json({
      error: 'Invalid or expired authentication token',
      code: 'AUTH_INVALID_TOKEN',
    });
  }
}
