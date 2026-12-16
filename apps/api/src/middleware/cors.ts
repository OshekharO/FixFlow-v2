import { cors } from 'hono/cors';
import type { Context } from 'hono';
import type { AppEnv } from '../env.js';

const DEFAULT_ORIGINS = ['http://localhost:5173'];

/**
 * CORS allow-list from CORS_ORIGINS (comma-separated). Credentials mode
 * requires echoing an exact allowed origin — wildcards are never used.
 * Disallowed origins simply receive no Access-Control-Allow-Origin.
 */
export function corsMiddleware() {
  return cors({
    origin: (origin, c: Context<AppEnv>) => {
      const allowList = (c.env.CORS_ORIGINS ?? '')
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean);
      const effective = allowList.length > 0 ? allowList : DEFAULT_ORIGINS;
      return effective.includes(origin) ? origin : '';
    },
    credentials: true,
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization', 'X-Organization-Id'],
    exposeHeaders: ['X-Request-Id'],
    maxAge: 86400,
  });
}
