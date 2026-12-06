import type { NextFunction, Request, Response } from 'express';
import { logger } from '../config/logger';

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

  const message = err instanceof Error ? err.message : 'Internal server error';
  logger.error('http', `Unhandled error on ${req.method} ${req.originalUrl}`, { message });

  res.status(500).json({
    error: 'Internal server error',
    code: 'INTERNAL_SERVER_ERROR',
  });
}
