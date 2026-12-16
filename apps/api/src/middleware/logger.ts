import type { Next } from 'hono';
import type { Context } from 'hono';
import type { AppEnv } from '../env.js';

/**
 * Structured request logging: one JSON line per request.
 * Never logs bodies, headers, or secrets. Auth/tenant fields join in
 * later phases via request context.
 */
export async function loggerMiddleware(c: Context<AppEnv>, next: Next): Promise<void> {
  const startedAt = Date.now();
  await next();
  const payload = {
    ts: new Date().toISOString(),
    event: 'http_request',
    requestId: c.get('requestId'),
    method: c.req.method,
    path: c.req.path,
    status: c.res.status,
    durationMs: Date.now() - startedAt,
  };
  if (c.res.status >= 500) {
    console.error(JSON.stringify(payload));
  } else {
    console.log(JSON.stringify(payload));
  }
}
