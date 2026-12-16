/**
 * Worker bindings (secrets + vars). All optional so local/test runs without
 * credentials degrade gracefully (/ready reports not_configured) instead of
 * crashing. Real values come from `.dev.vars` locally and `wrangler secret`
 * in production — never from wrangler.toml, never to the browser.
 */
export interface Bindings {
  APP_ENV?: string;
  LOG_LEVEL?: string;
  /** Comma-separated CORS allow-list. */
  CORS_ORIGINS?: string;
  /** Neon pooled connection string (server-side secret). */
  DATABASE_URL?: string;
  /** Neon Object Storage (branch-scoped credential, server-side secret). */
  AWS_ENDPOINT_URL_S3?: string;
  AWS_ACCESS_KEY_ID?: string;
  AWS_SECRET_ACCESS_KEY?: string;
  AWS_REGION?: string;
  STORAGE_BUCKET?: string;
  /** Dev-only storage spike routes. Must stay unset/false in production. */
  STORAGE_DEV_ROUTES?: string;
}

export interface Variables {
  requestId: string;
}

export type AppEnv = { Bindings: Bindings; Variables: Variables };

export function isProduction(env: Bindings): boolean {
  return env.APP_ENV === 'production';
}

export function storageConfigured(env: Bindings): boolean {
  return Boolean(
    env.AWS_ENDPOINT_URL_S3 &&
    env.AWS_ACCESS_KEY_ID &&
    env.AWS_SECRET_ACCESS_KEY &&
    env.STORAGE_BUCKET,
  );
}
