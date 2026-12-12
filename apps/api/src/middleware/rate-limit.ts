import { createApiErrorResponse } from '@virallens/shared';
import type { NextFunction, Request, Response } from 'express';

export interface RateLimitOptions {
  windowMs: number;
  maxRequests: number;
  message?: string;
  keyGenerator?: (req: Request) => string;
  now?: () => number;
}

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

/**
 * Creates a lightweight in-memory fixed-window rate limiter middleware.
 */
export function createRateLimitMiddleware(options: RateLimitOptions) {
  const buckets = new Map<string, RateLimitBucket>();
  const getNow = options.now ?? (() => Date.now());
  const getKey = options.keyGenerator ?? ((req: Request) => req.ip || 'unknown');
  const limitMessage =
    options.message ?? 'Too many requests. Please try again later.';

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = getNow();
    if (buckets.size > 10_000) {
      for (const [bucketKey, bucket] of buckets.entries()) {
        if (bucket.resetAt <= now) {
          buckets.delete(bucketKey);
        }
      }
    }
    const key = getKey(req);
    const existing = buckets.get(key);

    if (!existing || existing.resetAt <= now) {
      buckets.set(key, {
        count: 1,
        resetAt: now + options.windowMs,
      });
      next();
      return;
    }

    if (existing.count >= options.maxRequests) {
      const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSeconds));
      res.status(429).json(
        createApiErrorResponse({
          code: 'RATE_LIMITED',
          message: limitMessage,
        }),
      );
      return;
    }

    existing.count += 1;
    next();
  };
}
