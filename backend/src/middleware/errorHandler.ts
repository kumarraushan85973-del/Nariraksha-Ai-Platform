import type { NextFunction, Request, Response } from 'express';
import { logger } from '../config/logger';
import type { AuthenticatedRequest } from './auth';

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(message: string, statusCode = 400, code = 'BAD_REQUEST', details?: unknown) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

interface DbErrorShape {
  code?: string;
  errcode?: number;
  errstr?: string;
  constraint?: string;
  table?: string;
  message?: string;
}

function classifyDbError(err: unknown): {
  statusCode: number;
  code: string;
  clientMessage: string;
  dbCode?: string | number;
  constraint?: string;
  table?: string;
} | null {
  if (!err || typeof err !== 'object') return null;
  const dbErr = err as DbErrorShape;
  const msg = dbErr.message || '';

  // SQLite extended error codes (787 = SQLITE_CONSTRAINT_FOREIGNKEY) or Postgres 23503
  if (
    dbErr.errcode === 787 ||
    dbErr.code === '23503' ||
    msg.includes('FOREIGN KEY constraint failed')
  ) {
    return {
      statusCode: 409,
      code: 'FOREIGN_KEY_CONSTRAINT_FAILED',
      clientMessage:
        'Referenced parent record does not exist. Please refresh your session or sign in again.',
      dbCode: dbErr.errcode ?? dbErr.code,
      constraint: dbErr.constraint,
      table: dbErr.table,
    };
  }

  // Unique constraint (SQLite 2067/1555 or Postgres 23505)
  if (
    dbErr.errcode === 2067 ||
    dbErr.errcode === 1555 ||
    dbErr.code === '23505' ||
    msg.includes('UNIQUE constraint failed')
  ) {
    return {
      statusCode: 409,
      code: 'UNIQUE_CONSTRAINT_FAILED',
      clientMessage: 'A conflicting record already exists.',
      dbCode: dbErr.errcode ?? dbErr.code,
      constraint: dbErr.constraint,
      table: dbErr.table,
    };
  }

  // Check / Not-null constraint (SQLite 275/1299/19 or Postgres 23502/23514)
  if (
    dbErr.errcode === 275 ||
    dbErr.errcode === 1299 ||
    dbErr.errcode === 19 ||
    dbErr.code === '23502' ||
    dbErr.code === '23514' ||
    msg.includes('constraint failed')
  ) {
    return {
      statusCode: 400,
      code: 'DB_CONSTRAINT_FAILED',
      clientMessage: 'Database validation constraint failed.',
      dbCode: dbErr.errcode ?? dbErr.code,
      constraint: dbErr.constraint,
      table: dbErr.table,
    };
  }

  return null;
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      error: err.message,
      code: err.code,
      details: err.details,
    });
    return;
  }

  const httpErr = err as { status?: number; statusCode?: number; type?: string; message?: string };
  const status = httpErr?.statusCode || httpErr?.status;
  if (typeof status === 'number' && status >= 400 && status < 500) {
    const code =
      httpErr.type === 'entity.too.large'
        ? 'PAYLOAD_TOO_LARGE'
        : httpErr.type === 'entity.parse.failed'
        ? 'INVALID_JSON'
        : 'BAD_REQUEST';
    res.status(status).json({
      error: httpErr.message || 'Invalid request',
      code,
    });
    return;
  }

  const authReq = req as AuthenticatedRequest;
  const dbFailure = classifyDbError(err);
  if (dbFailure) {
    logger.error('db.error', `Database error on ${req.method} ${req.originalUrl}`, {
      code: dbFailure.code,
      dbCode: dbFailure.dbCode,
      constraint: dbFailure.constraint,
      table: dbFailure.table,
      userId: authReq.user?.userId || null,
      message: err instanceof Error ? err.message : String(err),
    });
    res.status(dbFailure.statusCode).json({
      error: dbFailure.clientMessage,
      code: dbFailure.code,
    });
    return;
  }

  const message = err instanceof Error ? err.message : 'Internal server error';
  logger.error('http', `Unhandled error on ${req.method} ${req.originalUrl}`, {
    userId: authReq.user?.userId || null,
    message,
  });

  res.status(500).json({
    error: 'Internal server error',
    code: 'INTERNAL_SERVER_ERROR',
  });
}
