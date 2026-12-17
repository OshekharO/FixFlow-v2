/**
 * Worker bindings (secrets + vars). All optional so local/test runs without
 * credentials degrade gracefully (/ready reports not_configured) instead of
 * crashing. Real values come from `.dev.vars` locally and `wrangler secret`
 * in production — never from wrangler.toml, never to the browser.
 */
export interface Bindings {
  APP_ENV?: string;
  LOG_LEVEL?: string;
  /** Comma-separated CORS allow-list (also the auth trusted-origins source). */
  CORS_ORIGINS?: string;
  /** Neon pooled connection string (server-side secret). */
  DATABASE_URL?: string;
  /** Better Auth (secret server-side; URL is the public API origin). */
  BETTER_AUTH_SECRET?: string;
  BETTER_AUTH_URL?: string;
  /** Frontend URL for invitation links and email callbacks. */
  FRONTEND_URL?: string;
  /** Neon Object Storage (branch-scoped credential, server-side secret). */
  AWS_ENDPOINT_URL_S3?: string;
  AWS_ACCESS_KEY_ID?: string;
  AWS_SECRET_ACCESS_KEY?: string;
  AWS_REGION?: string;
  STORAGE_BUCKET?: string;
  /** Dev-only storage spike routes. Must stay unset/false in production. */
  STORAGE_DEV_ROUTES?: string;
  /** Smoke-harness only (scripts/auth-smoke): enables the seed-membership seam. Never set in production. */
  SMOKE_SEED?: string;
  /** Mailjet Send API v3.1 credentials (server-side secrets). */
  MAILJET_API_KEY?: string;
  MAILJET_API_SECRET?: string;
  MAILJET_FROM_EMAIL?: string;
  MAILJET_FROM_NAME?: string;
}

import type {
  IdentityStore,
  MembershipView,
  OrganizationView,
  UserProfile,
} from './services/identity/store.js';
import type { PermissionKey } from '@fixflow/shared';

export interface TenantContext {
  organization: OrganizationView;
  membership: MembershipView | null;
  /** Super admin viewing an org without membership (audited). */
  isSuperAdminView: boolean;
  permissions: ReadonlySet<PermissionKey>;
}

export interface Variables {
  requestId: string;
  user?: UserProfile;
  tenant?: TenantContext;
  identityStore?: IdentityStore;
  resolvedDeps?: import('./deps.js').AppDeps;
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

export function mailjetConfigured(env: Bindings): boolean {
  return Boolean(env.MAILJET_API_KEY && env.MAILJET_API_SECRET && env.MAILJET_FROM_EMAIL);
}
