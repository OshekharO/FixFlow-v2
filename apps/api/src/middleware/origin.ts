import { createMiddleware } from 'hono/factory';
import type { AppEnv } from '../env.js';
import { AppError } from '../lib/errors.js';

/**
 * CSRF/origin guard for cookie-authenticated mutating requests.
 * Browsers always send Origin on POST/PUT/PATCH/DELETE; when present it must
 * be an allow-listed origin (CORS_ORIGINS / BETTER_AUTH_URL origin) or the
 * request's own origin (same-origin dev proxy). Absent Origin (non-browser
 * clients) is allowed — session cookies are still required downstream.
 * Layered with Better Auth's trustedOrigins check and SameSite cookies.
 */
export function allowedOrigins(env: AppEnv['Bindings']): Set<string> {
  const origins = new Set<string>();
  for (const raw of (env.CORS_ORIGINS ?? '').split(',')) {
    const origin = raw.trim();
    if (origin) origins.add(origin);
  }
  if (env.BETTER_AUTH_URL) {
    try {
      origins.add(new URL(env.BETTER_AUTH_URL).origin);
    } catch {
      // Ignore malformed config here; auth creation fails closed.
    }
  }
  return origins;
}

export const originGuard = () =>
  createMiddleware<AppEnv>(async (c, next) => {
    const method = c.req.method.toUpperCase();
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
      await next();
      return;
    }
    const origin = c.req.header('origin');
    if (origin) {
      const allowed = allowedOrigins(c.env);
      const sameOrigin = isSameOrigin(c.req.url, origin);
      if (!allowed.has(origin) && !sameOrigin) {
        throw new AppError('forbidden', 'Origin not allowed', 403);
      }
    }
    await next();
  });

function isSameOrigin(requestUrl: string, origin: string): boolean {
  try {
    return new URL(requestUrl).origin === origin;
  } catch {
    return false;
  }
}
