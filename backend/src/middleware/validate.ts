import type { NextFunction, Request, Response } from 'express';
import { type ZodSchema } from 'zod';

const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{1,100}$/;

export function validateBody<T>(schema: ZodSchema<T>) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Validation failed',
        code: 'VALIDATION_ERROR',
        details: parsed.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      });
      return;
    }
    req.body = parsed.data;
    next();
  };
}

export function validateParamId(paramName: string) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const raw = req.params[paramName];
    const value = typeof raw === 'string' ? raw.trim() : '';
    if (!value || !SAFE_ID_REGEX.test(value)) {
      res.status(400).json({
        error: `Invalid route parameter "${paramName}"`,
        code: 'INVALID_ROUTE_PARAMETER',
      });
      return;
    }
    next();
  };
}
