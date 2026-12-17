import { Hono } from 'hono';
import { API_NAME } from '@fixflow/shared';
import { createDb, pingDb } from '@fixflow/db';
import { sql } from 'drizzle-orm';
import type { AppEnv } from '../env.js';
import { storageConfigured } from '../env.js';
import { successBody } from '../lib/errors.js';
import packageJson from '../../package.json' with { type: 'json' };

const VERSION: string = packageJson.version;

const health = new Hono<AppEnv>();

/** Liveness probe: service process is up. No dependency checks. */
health.get('/health/live', (c) =>
  c.json(
    successBody(
      {
        status: 'ok' as const,
        service: API_NAME,
        version: VERSION,
        timestamp: new Date().toISOString(),
      },
      c.get('requestId'),
    ),
  ),
);

/** Readiness probe: checks database connectivity, migration state, and storage config. */
health.get('/ready', async (c) => {
  const databaseUrl = c.env.DATABASE_URL;
  let database: 'ok' | 'not_configured' | 'error';
  let migrationCount: number | null = null;
  if (!databaseUrl) {
    database = 'not_configured';
  } else {
    try {
      database = (await pingDb(createDb(databaseUrl))) ? 'ok' : 'error';
      if (database === 'ok') {
        try {
          const result = await createDb(databaseUrl).execute(
            sql`select count(*) as count from __drizzle_migrations`,
          );
          const rows = Array.isArray(result)
            ? (result as { count?: string }[])
            : (((result as { rows?: unknown[] })?.rows ?? []) as { count?: string }[]);
          const latest = rows[0];
          migrationCount = latest?.count ? Number(latest.count) : null;
        } catch {
          // Migrations table may not exist yet; treat as unknown, not fatal.
          migrationCount = null;
        }
      }
    } catch {
      database = 'error';
    }
  }

  const storage = storageConfigured(c.env) ? 'configured' : 'not_configured';
  const ready = database === 'ok';
  return c.json(
    successBody(
      {
        status: ready ? ('ready' as const) : ('not_ready' as const),
        service: API_NAME,
        version: VERSION,
        timestamp: new Date().toISOString(),
        checks: { database, migrationCount, storage },
      },
      c.get('requestId'),
    ),
    ready ? 200 : 503,
  );
});

/** Backwards-compatible health alias (liveness). */
health.get('/health', (c) =>
  c.json(
    successBody(
      {
        status: 'ok' as const,
        service: API_NAME,
        version: VERSION,
        timestamp: new Date().toISOString(),
      },
      c.get('requestId'),
    ),
  ),
);

export { health };
