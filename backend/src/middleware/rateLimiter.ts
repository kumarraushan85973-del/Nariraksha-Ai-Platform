import rateLimit from 'express-rate-limit';
import { env } from '../config/env';

export const apiRateLimiter = rateLimit({
  windowMs: env.rateLimitWindowMs,
  max: env.rateLimitMaxRequests,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: 'Too many requests, please slow down and retry shortly.',
    code: 'RATE_LIMIT_EXCEEDED',
  },
});

export const authRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  message: {
    error: 'Too many authentication attempts. Please wait a minute.',
    code: 'AUTH_RATE_LIMIT_EXCEEDED',
  },
});

export const messagingRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: 'Too many messaging requests. Please wait a minute before sending again.',
    code: 'MESSAGING_RATE_LIMIT_EXCEEDED',
  },
});

export const bulkMessagingRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 6,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: 'Bulk messaging rate limit exceeded. Please wait before dispatching another batch.',
    code: 'BULK_MESSAGING_RATE_LIMIT_EXCEEDED',
  },
});

export const sosActivateRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 12,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: 'SOS activation rate limit reached. Please wait a few seconds before retrying.',
    code: 'SOS_RATE_LIMIT_EXCEEDED',
  },
});
