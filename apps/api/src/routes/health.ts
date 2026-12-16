import { Hono } from 'hono';
import { API_NAME } from '@fixflow/shared';
import { createDb, pingDb } from '@fixflow/db';
import type { AppEnv } from '../env.js';
import { storageConfigured } from '../env.js';
import { successBody } from '../lib/errors.js';
import packageJson from '../../package.json' with { type: 'json' };

const VERSION: string = packageJson.version;

const health = new Hono<AppEnv>();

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

health.get('/ready', async (c) => {
  const databaseUrl = c.env.DATABASE_URL;
  let database: 'ok' | 'not_configured' | 'error';
  if (!databaseUrl) {
    database = 'not_configured';
  } else {
    try {
      database = (await pingDb(createDb(databaseUrl))) ? 'ok' : 'error';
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
        checks: { database, storage },
      },
      c.get('requestId'),
    ),
    ready ? 200 : 503,
  );
});

export { health };
