import { Hono } from 'hono';
import { requestId } from 'hono/request-id';
import { secureHeaders } from 'hono/secure-headers';
import { API_NAME } from '@fixflow/shared';
import type { AppEnv } from './env.js';
import { loggerMiddleware } from './middleware/logger.js';
import { corsMiddleware } from './middleware/cors.js';
import { AppError, failureBody, successBody } from './lib/errors.js';
import { health } from './routes/health.js';
import { devStorageRoutes } from './routes/dev-storage.js';
import packageJson from '../package.json' with { type: 'json' };

const APP_VERSION: string = packageJson.version;

/**
 * FixFlow API (Cloudflare Workers + Hono).
 * Middleware chain follows docs/ARCHITECTURE.md §5 minus auth/tenant/RBAC
 * (Phase 2 inserts them here without touching route handlers).
 * Routes are contributed by modules; nothing business-shaped ships in
 * Phase 1 beyond the dev-only storage spike.
 */
const app = new Hono<AppEnv>();

app.use(requestId());
app.use(loggerMiddleware);
app.use('*', corsMiddleware());
app.use(secureHeaders());

app.get('/api/v1', (c) =>
  c.json(
    successBody(
      {
        name: API_NAME,
        version: APP_VERSION,
        environment: c.env.APP_ENV ?? 'development',
        links: { health: '/api/v1/health', ready: '/api/v1/ready' },
      },
      c.get('requestId'),
    ),
  ),
);

app.route('/api/v1', health);
app.route('/api/v1/dev/storage', devStorageRoutes());

app.notFound((c) => c.json(failureBody('not_found', 'Route not found', c.get('requestId')), 404));

app.onError((err, c) => {
  const requestIdValue = c.get('requestId');
  if (err instanceof AppError) {
    return c.json(failureBody(err.code, err.message, requestIdValue, err.details), err.status);
  }
  if (err instanceof Error && err.message.includes('Malformed JSON')) {
    return c.json(
      failureBody('bad_request', 'Malformed JSON in request body', requestIdValue),
      400,
    );
  }
  console.error(
    JSON.stringify({
      ts: new Date().toISOString(),
      event: 'unhandled_error',
      requestId: requestIdValue,
      message: err instanceof Error ? err.message : 'unknown error',
    }),
  );
  return c.json(failureBody('internal_error', 'Internal server error', requestIdValue), 500);
});

export default app;
