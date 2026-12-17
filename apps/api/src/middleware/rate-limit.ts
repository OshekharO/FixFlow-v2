import type { Context } from 'hono';
import type { AppEnv } from '../env.js';
import { AppError } from '../lib/errors.js';

/**
 * In-isolate fixed-window rate limiting.
 * LIMITATION (documented, ADR-0014): counters live in Worker isolate memory,
 * so they are per-isolate and reset on isolate recycling. This blunts naive
 * brute force but is NOT a globally consistent limiter; production should
 * add Cloudflare WAF/rate-limiting rules at the edge. Counters are keyed by
 * an opaque string so callers can scope by IP, tenant, or endpoint group.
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

export interface RateLimitResult {
  allowed: boolean;
  /** Requests remaining in the current window (0 when limited). */
  remaining: number;
  /** Epoch milliseconds when the current window resets. */
  resetAt: number;
  retryAfterSeconds: number;
}

export function createRateLimiter(options: RateLimitOptions, now: () => number = Date.now) {
  const buckets = new Map<string, Bucket>();

  return async (key: string): Promise<RateLimitResult> => {
    const at = now();
    const bucketKey = `${options.keyPrefix}:${key}`;
    let bucket = buckets.get(bucketKey);
    if (!bucket || bucket.resetAt <= at) {
      bucket = { count: 0, resetAt: at + options.windowMs };
      buckets.set(bucketKey, bucket);
    }
    bucket.count += 1;
    const remaining = Math.max(0, options.limit - bucket.count);
    if (bucket.count > options.limit) {
      return {
        allowed: false,
        remaining: 0,
        resetAt: bucket.resetAt,
        retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt - at) / 1000)),
      };
    }
    return { allowed: true, remaining, resetAt: bucket.resetAt, retryAfterSeconds: 0 };
  };
}

function rateLimitHeaders(c: Context<AppEnv>, result: RateLimitResult): void {
  c.header('X-RateLimit-Limit', String(Math.max(0, result.remaining + (result.allowed ? 1 : 0))));
  c.header('X-RateLimit-Remaining', String(result.remaining));
  c.header('X-RateLimit-Reset', String(Math.floor(result.resetAt / 1000)));
  if (!result.allowed) {
    c.header('Retry-After', String(result.retryAfterSeconds));
  }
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
    rateLimitHeaders(c, result);
    if (!result.allowed) {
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
    rateLimitHeaders(c, result);
    if (!result.allowed) {
      throw new AppError('rate_limited', 'Too many requests. Try again later.', 429);
    }
    await next();
  };
}
