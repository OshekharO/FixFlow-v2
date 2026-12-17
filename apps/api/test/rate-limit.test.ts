import { describe, expect, it } from 'vitest';
import { createRateLimiter, type RateLimitResult } from '../src/middleware/rate-limit.js';

describe('Gate C: Rate limiting', () => {
  it('allows requests up to the limit', async () => {
    let now = 0;
    const limiter = createRateLimiter({ limit: 3, windowMs: 60_000, keyPrefix: 'test' }, () => now);
    const results: RateLimitResult[] = [];
    for (let i = 0; i < 3; i += 1) {
      results.push(await limiter('user-1'));
    }
    expect(results.every((r) => r.allowed)).toBe(true);
    expect(results[2]!.remaining).toBe(0);
  });

  it('rejects requests beyond the limit', async () => {
    let now = 0;
    const limiter = createRateLimiter({ limit: 2, windowMs: 60_000, keyPrefix: 'test' }, () => now);
    await limiter('user-1');
    await limiter('user-1');
    const result = await limiter('user-1');
    expect(result.allowed).toBe(false);
    expect(result.remaining).toBe(0);
    expect(result.retryAfterSeconds).toBeGreaterThan(0);
  });

  it('resets the counter after the window expires', async () => {
    let now = 0;
    const limiter = createRateLimiter({ limit: 1, windowMs: 60_000, keyPrefix: 'test' }, () => now);
    await limiter('user-1');
    const blocked = await limiter('user-1');
    expect(blocked.allowed).toBe(false);

    now += 61_000; // Advance past the window
    const allowed = await limiter('user-1');
    expect(allowed.allowed).toBe(true);
  });

  it('keys are isolated per user', async () => {
    let now = 0;
    const limiter = createRateLimiter({ limit: 1, windowMs: 60_000, keyPrefix: 'test' }, () => now);
    await limiter('user-a');
    const result = await limiter('user-b');
    expect(result.allowed).toBe(true);
  });

  it('keyPrefix isolates buckets across routes', async () => {
    let now = 0;
    const apiLimiter = createRateLimiter(
      {
        limit: 1,
        windowMs: 60_000,
        keyPrefix: 'api',
      },
      () => now,
    );
    const authLimiter = createRateLimiter(
      {
        limit: 1,
        windowMs: 60_000,
        keyPrefix: 'auth',
      },
      () => now,
    );
    await apiLimiter('user-1');
    expect(await apiLimiter('user-1')).toMatchObject({ allowed: false });
    // Different prefix means independent bucket.
    expect(await authLimiter('user-1')).toMatchObject({ allowed: true });
  });
});
