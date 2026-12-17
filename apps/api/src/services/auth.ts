import { betterAuth } from 'better-auth/minimal';
import { drizzleAdapter } from '@better-auth/drizzle-adapter';
import * as schema from '@fixflow/db';
import type { FixFlowDb, UserRow } from '@fixflow/db';
import type { Bindings } from '../env.js';
import { isProduction } from '../env.js';
import type { AuthMailer } from './mailer.js';
import type { AuditEntryInput } from './identity/store.js';

/**
 * Better Auth instance factory (ADR-0014).
 *
 * Production instances are created per request in the Worker: `neon-http`
 * is stateless HTTP, so no pooled client is held across requests
 * (Cloudflare Workers cannot hold open connections between requests).
 * Tests inject the official memory adapter via createMemoryAuth().
 *
 * Auth-event audit rows are written by top-level `databaseHooks` as
 * best-effort, non-transactional appends (Better Auth owns its tables;
 * hooks must never break authentication, so failures are swallowed after
 * logging a fixed event name — never payload data or secrets).
 */
export interface CreateAuthOptions {
  env: Bindings;
  db?: FixFlowDb | undefined;
  mailer: AuthMailer;
  audit?: ((entry: AuditEntryInput) => Promise<void>) | undefined;
  /**
   * Test-only: pre-allocated memory-adapter tables so tests can manipulate
   * BA-internal rows (e.g. expire a session) and assert enforcement.
   * Ignored by the production Drizzle factory.
   */
  memoryTables?:
    | {
        user: Array<Record<string, unknown>>;
        session: Array<Record<string, unknown>>;
        account: Array<Record<string, unknown>>;
        verification: Array<Record<string, unknown>>;
      }
    | undefined;
}

export type AuthInstance = ReturnType<typeof createAuth>;

const DAY_SECONDS = 24 * 60 * 60;

function trustedOriginsFromEnv(env: Bindings): string[] {
  const origins = new Set<string>();
  for (const raw of (env.CORS_ORIGINS ?? '').split(',')) {
    const origin = raw.trim();
    if (origin) origins.add(origin);
  }
  if (env.BETTER_AUTH_URL) {
    try {
      origins.add(new URL(env.BETTER_AUTH_URL).origin);
    } catch {
      // Malformed BETTER_AUTH_URL: auth creation fails closed elsewhere.
    }
  }
  return [...origins];
}

/**
 * Better Auth builds email-verification links with `callbackURL` defaulting
 * to the API root ("/"). Clicking such a link verifies the token but then
 * redirects the browser to the Worker root, which has no route (404). When
 * the callback is missing or the API root, retarget it to the frontend's
 * /verify-email page. Explicit callbacks (e.g. the resend flow) are kept.
 */
function withSafeVerificationCallback(url: string, env: Bindings): string {
  if (!env.FRONTEND_URL) return url;
  try {
    const parsed = new URL(url);
    const callback = parsed.searchParams.get('callbackURL');
    if (callback && callback !== '/') return url;
    parsed.searchParams.set('callbackURL', `${env.FRONTEND_URL.replace(/\/+$/, '')}/verify-email`);
    return parsed.toString();
  } catch {
    return url;
  }
}

const userAdditionalFields = {
  platformRole: {
    type: 'string' as const,
    required: false,
    defaultValue: 'user',
    input: false,
  },
  deactivatedAt: {
    type: 'date' as const,
    required: false,
    input: false,
    returned: false,
  },
};

function buildDatabaseHooks(writeAudit: (entry: AuditEntryInput) => Promise<void>) {
  return {
    user: {
      create: {
        after: async (user: { id: string }) => {
          await writeAudit({
            actorUserId: user.id,
            organizationId: null,
            action: 'auth.registered',
            entityType: 'user',
            entityId: user.id,
          });
        },
      },
    },
    session: {
      create: {
        after: async (session: { userId: string }) => {
          await writeAudit({
            actorUserId: session.userId,
            organizationId: null,
            action: 'auth.login',
            entityType: 'session',
            // Deliberately no session id/token in audit metadata.
          });
        },
      },
      delete: {
        after: async (session: { userId: string }) => {
          await writeAudit({
            actorUserId: session.userId,
            organizationId: null,
            action: 'auth.session_ended',
            entityType: 'session',
          });
        },
      },
    },
    account: {
      update: {
        after: async (account: { userId: string; password?: string | null | undefined }) => {
          if (account.password) {
            await writeAudit({
              actorUserId: account.userId,
              organizationId: null,
              action: 'auth.password_changed',
              entityType: 'account',
            });
          }
        },
      },
    },
  };
}

function commonOptions(options: CreateAuthOptions, isTestMemory: boolean) {
  const { env, mailer, audit } = options;
  const production = isProduction(env);

  const writeAudit = async (entry: AuditEntryInput): Promise<void> => {
    if (!audit) return;
    try {
      await audit(entry);
    } catch {
      console.error(
        JSON.stringify({ ts: new Date().toISOString(), event: 'auth_audit_write_failed' }),
      );
    }
  };

  return {
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    basePath: '/api/v1/auth',
    trustedOrigins: trustedOriginsFromEnv(env),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 10,
      maxPasswordLength: 128,
      // Require email verification for production security.
      // DevMailer logs the verification link; Mailjet delivers it in production.
      // Disabled in non-production (tests/dev) so sign-up creates a session immediately.
      requireEmailVerification: production,
      sendResetPassword: async ({
        user,
        url,
      }: {
        user: { email: string; name?: string };
        url: string;
      }) => {
        await mailer.sendPasswordReset({ to: user.email, url, userName: user.name });
      },
      resetPasswordTokenExpiresIn: 60 * 60,
      revokeSessionsOnPasswordReset: true,
    },
    emailVerification: {
      sendVerificationEmail: async ({
        user,
        url,
      }: {
        user: { email: string; name?: string };
        url: string;
      }) => {
        await mailer.sendVerification({
          to: user.email,
          url: withSafeVerificationCallback(url, env),
          userName: user.name,
        });
      },
      expiresIn: 60 * 60,
    },
    session: {
      expiresIn: 7 * DAY_SECONDS,
      updateAge: DAY_SECONDS,
      cookieCache: { enabled: false },
    },
    user: {
      additionalFields: userAdditionalFields,
    },
    advanced: {
      database: {
        generateId: () => crypto.randomUUID(),
      },
      cookies: {
        session_token: {
          attributes: production
            ? { sameSite: 'none' as const, secure: true }
            : { sameSite: 'lax' as const },
        },
      },
      ipAddress: {
        ipAddressHeaders: ['cf-connecting-ip', 'x-forwarded-for'],
      },
    },
    databaseHooks: buildDatabaseHooks(writeAudit),
    // BA's built-in limiter storage is process-global across instances,
    // which would leak between test fixtures; the per-app Hono limiter is
    // the tested control there. Production keeps BA's limiter enabled.
    rateLimit: isTestMemory ? { enabled: false } : { enabled: true, window: 60, max: 100 },
  };
}

export function createAuth(options: CreateAuthOptions) {
  if (!options.db) {
    throw new Error('createAuth: DATABASE_URL-backed db is required for drizzle adapter');
  }
  return betterAuth({
    ...commonOptions(options, false),
    database: drizzleAdapter(options.db, { provider: 'pg', schema }),
  });
}

/** Test-only factory: real Better Auth semantics over the memory adapter. */
export async function createMemoryAuth(options: CreateAuthOptions) {
  const { memoryAdapter } = await import('@better-auth/memory-adapter');
  const env = {
    ...options.env,
    BETTER_AUTH_SECRET: options.env.BETTER_AUTH_SECRET ?? 'test-secret-at-least-32-characters-long',
    BETTER_AUTH_URL: options.env.BETTER_AUTH_URL ?? 'http://localhost:8787',
  };
  return betterAuth({
    ...commonOptions({ ...options, env }, true),
    database: memoryAdapter(
      options.memoryTables ?? { user: [], session: [], account: [], verification: [] },
    ),
  });
}

export type SessionUser = {
  id: string;
  email: string;
  platformRole?: string;
  deactivatedAt?: Date | string | null;
};

export function toSessionUser(row: UserRow): SessionUser {
  return {
    id: row.id,
    email: row.email,
    platformRole: row.platformRole,
    deactivatedAt: row.deactivatedAt,
  };
}
