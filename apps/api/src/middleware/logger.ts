import type { Context } from 'hono';
import type { Next } from 'hono';
import type { AppEnv } from '../env.js';

/**
 * Structured request logging: one JSON line per request.
 * Never logs bodies, headers, or secrets. Auth/tenant fields are enriched
 * from request context when available.
 *
 * Log events:
 *   http_request   - emitted for every request (request-scoped metadata)
 *   http_error     - emitted for 5xx responses with error code + class
 *
 * Organization/user fields are omitted on unauthenticated routes.
 */

interface LogContext {
  userId?: string;
  organizationId?: string;
  isSuperAdminView?: boolean;
}

function logContextFrom(c: Context<AppEnv>): LogContext {
  const ctx: LogContext = {};
  const user = c.get('user');
  if (user) ctx.userId = user.id;
  const tenant = c.get('tenant');
  if (tenant?.organization?.id) ctx.organizationId = tenant.organization.id;
  if (tenant?.isSuperAdminView) ctx.isSuperAdminView = true;
  return ctx;
}

export async function loggerMiddleware(c: Context<AppEnv>, next: Next): Promise<void> {
  const startedAt = Date.now();
  let error: unknown;

  try {
    await next();
  } catch (e) {
    error = e;
    throw e;
  } finally {
    const payload = {
      ts: new Date().toISOString(),
      event: 'http_request' as const,
      requestId: c.get('requestId'),
      method: c.req.method,
      path: c.req.path,
      status: c.res.status,
      durationMs: Date.now() - startedAt,
      ...logContextFrom(c),
    };

    if (c.res.status >= 500) {
      console.error(JSON.stringify(payload));
    } else {
      console.log(JSON.stringify(payload));
    }

    if (error) {
      const err = error as { code?: string; message?: string; status?: number };
      console.error(
        JSON.stringify({
          ts: new Date().toISOString(),
          event: 'http_error' as const,
          requestId: c.get('requestId'),
          status: c.res.status,
          errorCode: err.code ?? 'unknown',
          errorMessage: err.message ?? String(error),
          ...logContextFrom(c),
        }),
      );
    }
  }
}
