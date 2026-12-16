import { describe, expect, it } from 'vitest';
import { healthResponseSchema } from './index.js';

describe('healthResponseSchema', () => {
  it('accepts a well-formed health payload', () => {
    const parsed = healthResponseSchema.parse({
      status: 'ok',
      service: 'FixFlow API',
      version: '0.1.0',
      timestamp: new Date().toISOString(),
    });
    expect(parsed.status).toBe('ok');
  });

  it('rejects unknown status values', () => {
    expect(() =>
      healthResponseSchema.parse({
        status: 'degraded',
        service: 'FixFlow API',
        version: '0.1.0',
        timestamp: 'now',
      }),
    ).toThrow();
  });
});
