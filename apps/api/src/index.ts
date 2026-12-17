import { Hono } from 'hono';
import { requestId } from 'hono/request-id';
import { secureHeaders } from 'hono/secure-headers';
import { createDb, type FixFlowDb } from '@fixflow/db';
import { API_NAME } from '@fixflow/shared';
import type { AppEnv } from './env.js';
import type { AppDeps } from './deps.js';
import { loggerMiddleware } from './middleware/logger.js';
import { corsMiddleware } from './middleware/cors.js';
import { originGuard } from './middleware/origin.js';
import { apiRateLimiter, authRateLimiter, clientIp } from './middleware/rate-limit.js';
import { isProduction, mailjetConfigured } from './env.js';
import { AppError, failureBody, successBody } from './lib/errors.js';
import { health } from './routes/health.js';
import { devStorageRoutes } from './routes/dev-storage.js';
import { identityRoutes } from './routes/identity.js';
import { dashboardRoutes } from './routes/dashboard.js';
import { requestsRoutes } from './routes/requests.js';
import { techniciansRoutes, workOrdersRoutes } from './routes/work-orders.js';
import { locationsRoutes } from './routes/locations.js';
import { assetsRoutes } from './routes/assets.js';
import { preventiveMaintenanceRoutes } from './routes/preventive-maintenance.js';
import { automationRulesRoutes } from './routes/automation-rules.js';
import { notificationsRoutes } from './routes/notifications.js';
import { analyticsRoutes } from './routes/analytics.js';
import { platformRoutes } from './routes/platform.js';
import { createAuth, type AuthInstance } from './services/auth.js';
import { DevMailer, createMailjetMailer, type AuthMailer } from './services/mailer.js';
import { createDrizzleIdentityStore, type IdentityStore } from './services/identity/store.js';
import { createDrizzleRequestsStore, type RequestsStore } from './services/requests/store.js';
import {
  createDrizzleWorkOrdersStore,
  type WorkOrdersStore,
} from './services/work-orders/store.js';
import { createDrizzleLocationsStore, type LocationsStore } from './services/locations/store.js';
import { createDrizzleAssetsStore, type AssetsStore } from './services/assets/store.js';
import {
  createDrizzlePreventiveMaintenanceStore,
  type PreventiveMaintenanceStore,
} from './services/preventive-maintenance/store.js';
import { createDrizzleAutomationRulesStore } from './services/automation/store.js';
import { createAutomationEngine } from './services/automation/engine.js';
import { createDrizzleNotificationsStore, processOutbox } from './services/notifications/store.js';
import { slaSweep } from './services/automation/sla-sweep.js';
import type { SlaSweepResult } from './services/automation/sla-sweep.js';
import packageJson from '../package.json' with { type: 'json' };

const APP_VERSION: string = packageJson.version;

/**
 * FixFlow API (Cloudflare Workers + Hono).
 * Middleware chain (ARCHITECTURE §5, Phase 2): request-id -> logger ->
 * CORS -> secure headers -> origin guard -> rate limit -> routes.
 * Protected routes apply requireAuth -> tenantContext -> requirePermission
 * inside their sub-apps (routes/identity.ts). Nothing business-shaped
 * beyond identity ships in Phase 2.
 */

const dbCache = new Map<string, FixFlowDb>();
export function dbForUrl(databaseUrl: string): FixFlowDb {
  let db = dbCache.get(databaseUrl);
  if (!db) {
    db = createDb(databaseUrl);
    dbCache.set(databaseUrl, db);
  }
  return db;
}

export function defaultDeps(): Required<
  Pick<
    AppDeps,
    | 'getStore'
    | 'getAuth'
    | 'getRequestsStore'
    | 'getWorkOrdersStore'
    | 'getLocationsStore'
    | 'getAssetsStore'
    | 'getPreventiveMaintenanceStore'
    | 'getAutomationRulesStore'
    | 'getNotificationsStore'
    | 'getAutomationEngine'
    | 'getMailer'
  >
> {
  const getStore = (env: AppEnv['Bindings']): IdentityStore | null => {
    if (!env.DATABASE_URL) return null;
    return createDrizzleIdentityStore(dbForUrl(env.DATABASE_URL));
  };

  const getRequestsStore = (env: AppEnv['Bindings']): RequestsStore | null => {
    if (!env.DATABASE_URL) return null;
    return createDrizzleRequestsStore(dbForUrl(env.DATABASE_URL));
  };

  const getWorkOrdersStore = (env: AppEnv['Bindings']): WorkOrdersStore | null => {
    if (!env.DATABASE_URL) return null;
    return createDrizzleWorkOrdersStore(dbForUrl(env.DATABASE_URL));
  };

  const getLocationsStore = (env: AppEnv['Bindings']): LocationsStore | null => {
    if (!env.DATABASE_URL) return null;
    return createDrizzleLocationsStore(dbForUrl(env.DATABASE_URL));
  };

  const getAssetsStore = (env: AppEnv['Bindings']): AssetsStore | null => {
    if (!env.DATABASE_URL) return null;
    return createDrizzleAssetsStore(dbForUrl(env.DATABASE_URL));
  };

  const getPreventiveMaintenanceStore = (
    env: AppEnv['Bindings'],
  ): PreventiveMaintenanceStore | null => {
    if (!env.DATABASE_URL) return null;
    return createDrizzlePreventiveMaintenanceStore(dbForUrl(env.DATABASE_URL));
  };

  const getAutomationRulesStore = (env: AppEnv['Bindings']) => {
    if (!env.DATABASE_URL) return null;
    return createDrizzleAutomationRulesStore(dbForUrl(env.DATABASE_URL));
  };

  const getNotificationsStore = (env: AppEnv['Bindings']) => {
    if (!env.DATABASE_URL) return null;
    return createDrizzleNotificationsStore(dbForUrl(env.DATABASE_URL));
  };

  const getAutomationEngine = (env: AppEnv['Bindings']) => {
    if (!env.DATABASE_URL) return null;
    const rulesStore = createDrizzleAutomationRulesStore(dbForUrl(env.DATABASE_URL));
    return createAutomationEngine(rulesStore);
  };

  const getAuth = async (c: { env: AppEnv['Bindings'] }): Promise<AuthInstance> => {
    const env = c.env;
    if (!env.DATABASE_URL) {
      throw new AppError('database_unavailable', 'Database is not configured', 503);
    }
    if (!env.BETTER_AUTH_SECRET) {
      throw new AppError('auth_not_configured', 'Authentication is not configured', 503);
    }
    const store = getStore(env);

    // Resolve mailer: use Mailjet in production when configured, otherwise DevMailer
    const resolvedMailer: AuthMailer = mailjetConfigured(env)
      ? (createMailjetMailer(env) as AuthMailer)
      : new DevMailer(isProduction(env));

    return createAuth({
      env,
      db: dbForUrl(env.DATABASE_URL),
      mailer: resolvedMailer,
      audit: store ? (entry) => store.appendAudit(entry) : undefined,
    }) as AuthInstance;
  };

  const getMailer = (env: AppEnv['Bindings']): AuthMailer => {
    return mailjetConfigured(env)
      ? (createMailjetMailer(env) as AuthMailer)
      : new DevMailer(isProduction(env));
  };

  return {
    getStore,
    getAuth,
    getRequestsStore,
    getWorkOrdersStore,
    getLocationsStore,
    getAssetsStore,
    getPreventiveMaintenanceStore,
    getAutomationRulesStore,
    getNotificationsStore,
    getAutomationEngine,
    getMailer,
  };
}

export function createApp(deps: AppDeps = {}) {
  const prod = defaultDeps();
  const resolved: AppDeps = {
    getStore: deps.getStore ?? prod.getStore,
    getAuth: deps.getAuth ?? prod.getAuth,
    getRequestsStore: deps.getRequestsStore ?? prod.getRequestsStore,
    getWorkOrdersStore: deps.getWorkOrdersStore ?? prod.getWorkOrdersStore,
    getLocationsStore: deps.getLocationsStore ?? prod.getLocationsStore,
    getAssetsStore: deps.getAssetsStore ?? prod.getAssetsStore,
    getPreventiveMaintenanceStore:
      deps.getPreventiveMaintenanceStore ?? prod.getPreventiveMaintenanceStore,
    getAutomationRulesStore: deps.getAutomationRulesStore ?? prod.getAutomationRulesStore,
    getNotificationsStore: deps.getNotificationsStore ?? prod.getNotificationsStore,
    getAutomationEngine: deps.getAutomationEngine ?? prod.getAutomationEngine,
    getMailer: deps.getMailer ?? prod.getMailer,
    resolveUserId: deps.resolveUserId,
    rateLimits: deps.rateLimits,
    now: deps.now,
  };

  const app = new Hono<AppEnv>();

  app.use(requestId());
  app.use(loggerMiddleware);
  app.use('*', corsMiddleware());
  app.use(secureHeaders());
  app.use('/api/v1/*', originGuard());
  app.use('/api/v1/*', apiRateLimiter(resolved.rateLimits?.apiPerMinute ?? 600, resolved.now));
  // Make resolved deps available to middleware/helpers (e.g., getMailer).
  app.use('*', async (c, next) => {
    c.set('resolvedDeps', resolved);
    await next();
  });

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

  // Better Auth catch-all (sign-up/sign-in/out, session, password flows).
  app.use(
    '/api/v1/auth/*',
    authRateLimiter(resolved.rateLimits?.authPerMinute ?? 10, resolved.now),
  );
  app.on(['GET', 'POST'], '/api/v1/auth/*', async (c) => {
    if (!resolved.getAuth) {
      throw new AppError('auth_not_configured', 'Authentication is not configured', 503);
    }
    const auth = await resolved.getAuth(c);
    const res = await auth.handler(c.req.raw);
    // Phase 2.1 (Gate I): Better Auth hooks only observe successes, so audit
    // failed sign-ins here — actor unknown, no email/token persisted, only
    // the status code and client IP. Best-effort: never mask the response.
    const pathname = new URL(c.req.url).pathname;
    if (c.req.method === 'POST' && pathname.endsWith('/sign-in/email') && res.status >= 400) {
      try {
        const store = resolved.getStore?.(c.env) ?? null;
        await store?.appendAudit({
          actorUserId: null,
          organizationId: null,
          action: 'auth.login_failed',
          entityType: 'user',
          entityId: null,
          metadata: { status: res.status },
          ipAddress: clientIp(c),
        });
      } catch {
        console.error(
          JSON.stringify({
            ts: new Date().toISOString(),
            event: 'auth_audit_write_failed',
            action: 'auth.login_failed',
          }),
        );
      }
    }
    return res;
  });

  app.route('/api/v1', health);
  app.route('/api/v1', identityRoutes(resolved));
  app.route('/api/v1/dashboard', dashboardRoutes(resolved));
  app.route('/api/v1/requests', requestsRoutes(resolved));
  app.route('/api/v1/work-orders', workOrdersRoutes(resolved));
  app.route('/api/v1/technicians', techniciansRoutes(resolved));
  app.route('/api/v1/locations', locationsRoutes(resolved));
  app.route('/api/v1/assets', assetsRoutes(resolved));
  app.route('/api/v1/preventive-maintenance', preventiveMaintenanceRoutes(resolved));
  app.route('/api/v1/automation/rules', automationRulesRoutes(resolved));
  app.route('/api/v1/notifications', notificationsRoutes(resolved));
  app.route('/api/v1/analytics', analyticsRoutes(resolved));
  app.route('/api/v1/platform', platformRoutes(resolved));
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
        stack: err instanceof Error ? err.stack : undefined,
      }),
    );
    return c.json(failureBody('internal_error', 'Internal server error', requestIdValue), 500);
  });

  return app;
}

const app = createApp();

/**
 * Phase 7.1 Cloudflare Worker scheduled-event handler.
 *
 * The Worker's `scheduled()` handler runs `slaSweep()` on an explicit cron
 * schedule so SLA breach detection and escalation fire automatically without
 * requiring an external cron caller. The HTTP POST endpoint at
 * `POST /api/v1/automation/rules/sla-sweep` remains available for on-demand
 * sweeps and for testing.
 *
 * Failures are isolated per organization: one org's error does not abort the
 * sweep for other orgs. Overlapping invocations are safe because
 * `slaSweep()` checks for an existing `sla.breached` notification before
 * creating a new one (idempotency key = organization + entity + type).
 *
 * Logs a structured execution summary; never logs sensitive data.
 */
export default {
  async fetch(request: Request, env: AppEnv['Bindings'], ctx: ExecutionContext): Promise<Response> {
    return app.fetch(request, env, ctx);
  },
  async scheduled(
    controller: ScheduledController,
    env: AppEnv['Bindings'],
    _ctx: ExecutionContext,
  ): Promise<void> {
    const cron = controller.cron;
    const log = (event: string, detail?: unknown) => {
      console.error(
        JSON.stringify({
          ts: new Date().toISOString(),
          event: 'sla_sweep_scheduled',
          cron,
          ...(detail ?? {}),
        }),
      );
    };

    const databaseUrl = env.DATABASE_URL;
    if (!databaseUrl) {
      log('skipped_no_database_url');
      return;
    }

    try {
      const result: SlaSweepResult = await slaSweep(databaseUrl, {});
      log('completed', result);

      // Process the reliable notification outbox on every scheduled tick so
      // pending/expired-lease events are delivered automatically without an
      // external caller. Failures here do not fail the cron invocation: a
      // stuck outbox is retried on the next tick via lease expiry.
      try {
        const store = createDrizzleNotificationsStore(dbForUrl(databaseUrl));
        const outboxResult = await processOutbox(
          store,
          async (_event: {
            eventType: string;
            payload: Record<string, unknown>;
            recipientMembershipId: string | null;
          }) => {
            console.error(
              JSON.stringify({
                ts: new Date().toISOString(),
                event: 'notification_outbox_scheduled_delivery',
                eventType: _event.eventType,
                recipientMembershipId: _event.recipientMembershipId,
              }),
            );
          },
          { limitPerBatch: 50 },
        );
        log('outbox_completed', outboxResult);
      } catch (outboxErr) {
        log('outbox_failed', {
          error: outboxErr instanceof Error ? outboxErr.message : 'unknown error',
        });
      }
    } catch (err) {
      log('failed', {
        error: err instanceof Error ? err.message : 'unknown error',
      });
      throw err;
    }
  },
};
