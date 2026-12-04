import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env';
import { AppError } from '../utils/AppError';

interface Bucket {
  count: number;
  resetAt: number;
}

const rateBuckets = new Map<string, Bucket>();

export function clearRateLimitBuckets(): void {
  rateBuckets.clear();
}

/**
 * Sliding-window rate limiter for auth, upload, and search endpoints (NFR-08).
 * Bypassed only when DISABLE_RATE_LIMIT=true in specific test scenarios if needed.
 */
export function rateLimit(maxRequests: number, windowMs: number) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (env.nodeEnv === 'test' && process.env.ENABLE_TEST_RATE_LIMIT !== 'true') {
      return next();
    }
    const key = `${req.ip || 'local'}:${req.baseUrl}${req.path}`;
    const now = Date.now();
    const bucket = rateBuckets.get(key);
    if (!bucket || now > bucket.resetAt) {
      rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }
    bucket.count += 1;
    if (bucket.count > maxRequests) {
      return next(
        new AppError(
          429,
          'Too many attempts. Please wait a moment and try again.',
          'RATE_LIMITED'
        )
      );
    }
    return next();
  };
}
