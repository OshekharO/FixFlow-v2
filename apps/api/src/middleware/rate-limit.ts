import type { Context } from 'hono';
import type { AppEnv } from '../env.js';
import { AppError } from '../lib/errors.js';

/**
 * In-isolate fixed-window rate limiting.
 * LIMITATION (documented, ADR-0014): counters live in Worker isolate memory,
 * so they are per-isolate and reset on isolate recycling. This blunts naive
 * brute force but is NOT a globally consistent limiter; production should
 * add Cloudflare WAF/rate-limiting rules at the edge (Phase 9). Better Auth's
 * own limiter shares the same isolate limitation.
 */

export function clientIp(c: Context<AppEnv>): string {
  const cf = c.req.header('cf-connecting-ip');
  if (cf) return cf;
  const forwarded = c.req.header('x-forwarded-for');
  if (forwarded) return forwarded.split(',')[0]!.trim();
  return 'unknown';
}

interface Bucket {
  count: number;
  resetAt: number;
}

export interface RateLimitOptions {
  limit: number;
  windowMs: number;
  /** Key prefix (e.g. endpoint group) so buckets don't share across routes. */
  keyPrefix: string;
}

export function createRateLimiter(options: RateLimitOptions, now: () => number = Date.now) {
  const buckets = new Map<string, Bucket>();

  return async (key: string): Promise<{ allowed: boolean; retryAfterSeconds: number }> => {
    const at = now();
    const bucketKey = `${options.keyPrefix}:${key}`;
    let bucket = buckets.get(bucketKey);
    if (!bucket || bucket.resetAt <= at) {
      bucket = { count: 0, resetAt: at + options.windowMs };
      buckets.set(bucketKey, bucket);
    }
    bucket.count += 1;
    if (bucket.count > options.limit) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt - at) / 1000)),
      };
    }
    return { allowed: true, retryAfterSeconds: 0 };
  };
}

export function authRateLimiter(limitPerMinute: number, now?: () => number) {
  const limiter = createRateLimiter(
    { limit: limitPerMinute, windowMs: 60_000, keyPrefix: 'auth' },
    now,
  );
  return async (c: Context<AppEnv>, next: () => Promise<void>) => {
    const path = new URL(c.req.url).pathname;
    const sensitive =
      path.endsWith('/sign-in/email') ||
      path.endsWith('/sign-up/email') ||
      path.endsWith('/request-password-reset') ||
      path.endsWith('/send-verification-email') ||
      path.endsWith('/reset-password');
    if (!sensitive) {
      await next();
      return;
    }
    const result = await limiter(`${clientIp(c)}:${path}`);
    if (!result.allowed) {
      c.header('Retry-After', String(result.retryAfterSeconds));
      throw new AppError('rate_limited', 'Too many attempts. Try again later.', 429);
    }
    await next();
  };
}

export function apiRateLimiter(limitPerMinute: number, now?: () => number) {
  const limiter = createRateLimiter(
    { limit: limitPerMinute, windowMs: 60_000, keyPrefix: 'api' },
    now,
  );
  return async (c: Context<AppEnv>, next: () => Promise<void>) => {
    const result = await limiter(clientIp(c));
    if (!result.allowed) {
      c.header('Retry-After', String(result.retryAfterSeconds));
      throw new AppError('rate_limited', 'Too many requests. Try again later.', 429);
    }
    await next();
  };
}
