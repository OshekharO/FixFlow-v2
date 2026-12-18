import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/index.js';
import { createMemoryAuth, type CreateAuthOptions } from '../src/services/auth.js';
import { CapturingMailer } from '../src/services/mailer.js';
import { MemoryIdentityStore } from '../src/services/identity/memory-store.js';
import type { UserProfile } from '../src/services/identity/store.js';
import type { Bindings } from '../src/env.js';

/**
 * Phase 2.1 Gate K additions on top of identity.test.ts: expired-session
 * enforcement, production cookie attributes, login-failure auditing,
 * recovery-endpoint rate limiting + anti-enumeration, email-verification
 * completion, cross-tenant member/audit isolation, and immediate role
 * revocation. Real Better Auth over the memory adapter (same divergence
 * caveat as identity.test.ts: the identity store is seeded from sign-up
 * responses because the two in-memory DBs are separate test doubles).
 */

const ORIGIN = 'http://localhost:5173';

type MemoryTables = NonNullable<CreateAuthOptions['memoryTables']>;

interface Fixture {
  app: ReturnType<typeof createApp>;
  store: MemoryIdentityStore;
  mailer: CapturingMailer;
  tables: MemoryTables;
  env: Bindings;
  req: (path: string, init?: RequestInit) => Promise<Response>;
  signUp: (
    name: string,
    email: string,
    password?: string,
  ) => Promise<{ cookie: string; userId: string; res: Response }>;
  authed: (cookie: string, path: string, init?: RequestInit) => Promise<Response>;
}

async function makeFixture(opts: { env?: Partial<Bindings>; authPerMinute?: number } = {}) {
  const env: Bindings = {
    APP_ENV: 'development',
    CORS_ORIGINS: ORIGIN,
    BETTER_AUTH_SECRET: 'test-secret-at-least-32-characters-long',
    BETTER_AUTH_URL: 'http://localhost:8787',
    ...opts.env,
  };
  const tables: MemoryTables = { user: [], session: [], account: [], verification: [] };
  const store = new MemoryIdentityStore();
  const mailer = new CapturingMailer();
  const auth = await createMemoryAuth({
    env,
    mailer,
    memoryTables: tables,
    audit: (entry) => store.appendAudit(entry),
  });
  const app = createApp({
    getStore: () => store,
    getAuth: async () => auth,
    rateLimits: { authPerMinute: opts.authPerMinute ?? 10_000, apiPerMinute: 100_000 },
  });

  const req: Fixture['req'] = async (path, init) => await app.request(path, init, env);

  const signUp: Fixture['signUp'] = async (name, email, password = 'correct-horse-10') => {
    const res = await req('/api/v1/auth/sign-up/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
      body: JSON.stringify({ name, email, password }),
    });
    const body = (await res.json()) as { user?: { id: string } };
    const setCookie = res.headers.getSetCookie?.() ?? [];
    const cookie = setCookie.map((c) => c.split(';')[0]).join('; ');
    const userId = body.user?.id ?? '';
    if (userId) {
      const profile: UserProfile = {
        id: userId,
        email,
        name,
        emailVerified: false,
        platformRole: 'user',
        deactivatedAt: null,
      };
      store.seedUser(profile);
    }
    return { cookie, userId, res };
  };

  const authed: Fixture['authed'] = (cookie, path, init) =>
    req(path, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        Origin: ORIGIN,
        Cookie: cookie,
        ...(init?.headers ?? {}),
      },
    });

  return { app, store, mailer, tables, env, req, signUp, authed };
}

async function createOrg(f: Fixture, cookie: string, name: string) {
  const res = await f.authed(cookie, '/api/v1/organizations', {
    method: 'POST',
    body: JSON.stringify({ name }),
  });
  const body = (await res.json()) as {
    data: { organization: { id: string }; membership: { id: string } };
  };
  return { res, orgId: body.data.organization.id, membershipId: body.data.membership.id };
}

function seedMembership(
  f: Fixture,
  orgId: string,
  userId: string,
  role: 'org_admin' | 'facility_manager' | 'technician' | 'requester',
) {
  const now = new Date();
  const id = crypto.randomUUID();
  f.store.memberships.set(id, {
    id,
    organizationId: orgId,
    userId,
    role,
    status: 'active',
    joinedAt: now,
    createdAt: now,
    updatedAt: now,
  });
  return id;
}

describe('Phase 2.1 security verification', () => {
  let f: Fixture;
  beforeEach(async () => {
    f = await makeFixture();
  });

  it('rejects an expired session even with a well-formed cookie', async () => {
    const owner = await f.signUp('Owner', 'owner@example.com');
    expect(f.tables.session.length).toBeGreaterThan(0);
    const sessionRow = f.tables.session[0]!;
    sessionRow['expiresAt'] =
      typeof sessionRow['expiresAt'] === 'string'
        ? new Date(Date.now() - 60_000).toISOString()
        : new Date(Date.now() - 60_000);

    const me = await f.authed(owner.cookie, '/api/v1/me');
    expect(me.status).toBe(401);
  });

  it('sets Secure + SameSite=None session cookies in production', async () => {
    const prod = await makeFixture({ env: { APP_ENV: 'production' } });

    // Sign up creates an unverified user; no session cookie is set until
    // email is verified (requireEmailVerification: true in production).
    const signUpRes = await prod.req('/api/v1/auth/sign-up/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
      body: JSON.stringify({
        name: 'Prod',
        email: 'prod@example.com',
        password: 'correct-horse-10',
      }),
    });
    expect(signUpRes.status).toBe(200);

    // Complete email verification via the emailed token link.
    const mail = prod.mailer.messages.find((m) => m.kind === 'verification');
    expect(mail).toBeDefined();
    const verifyUrl = new URL(mail!.url);
    const verifyRes = await prod.req(`${verifyUrl.pathname}${verifyUrl.search}`, {
      headers: { Origin: ORIGIN },
    });
    expect([200, 302, 303]).toContain(verifyRes.status);

    // Sign in now that email is verified — this creates the session cookie.
    const signInRes = await prod.req('/api/v1/auth/sign-in/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
      body: JSON.stringify({
        email: 'prod@example.com',
        password: 'correct-horse-10',
      }),
    });
    expect(signInRes.status).toBe(200);

    const setCookie = (signInRes.headers.getSetCookie?.() ?? []).join('\n');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('Secure');
    expect(setCookie).toContain('SameSite=None');
    expect(setCookie).toContain('Max-Age=604800');
    expect(setCookie).toContain('Path=/');
  });

  it('audits failed sign-ins without email, password, or token material', async () => {
    await f.signUp('Owner', 'owner@example.com');
    const auditsBefore = f.store.audits.length;

    const failed = await f.req('/api/v1/auth/sign-in/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
      body: JSON.stringify({ email: 'owner@example.com', password: 'wrong-password-99' }),
    });
    expect(failed.status).toBe(401);

    const newAudits = f.store.audits.slice(auditsBefore);
    const failure = newAudits.find((a) => a.action === 'auth.login_failed');
    expect(failure).toBeDefined();
    expect(failure!.actorUserId).toBeNull();
    expect(failure!.metadata).toMatchObject({ status: 401 });
    const serialized = JSON.stringify(newAudits);
    expect(serialized).not.toContain('wrong-password');
    expect(serialized).not.toContain('owner@example.com');
  });

  it('password-reset requests are generic for unknown emails', async () => {
    const unknown = await f.req('/api/v1/auth/request-password-reset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
      body: JSON.stringify({
        email: 'ghost@example.com',
        redirectTo: 'http://localhost:5173/reset-password',
      }),
    });
    expect(unknown.status).toBe(200);
    expect(f.mailer.messages).toHaveLength(0);
  });

  it('rate-limits password-reset requests per IP', async () => {
    const limited = await makeFixture({ authPerMinute: 2 });
    const attempt = () =>
      limited.req('/api/v1/auth/request-password-reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
        body: JSON.stringify({
          email: 'owner@example.com',
          redirectTo: 'http://localhost:5173/reset-password',
        }),
      });
    expect((await attempt()).status).toBe(200);
    expect((await attempt()).status).toBe(200);
    const third = await attempt();
    expect(third.status).toBe(429);
    expect(third.headers.get('retry-after')).toBeTruthy();
  });

  it('completes email verification via the emailed token link', async () => {
    const user = await f.signUp('Owner', 'owner@example.com');

    const send = await f.authed(user.cookie, '/api/v1/auth/send-verification-email', {
      method: 'POST',
      body: JSON.stringify({ email: 'owner@example.com', callbackURL: `${ORIGIN}/verify-email` }),
    });
    expect(send.status).toBe(200);
    const mail = f.mailer.messages.find((m) => m.kind === 'verification');
    expect(mail).toBeDefined();

    const verifyUrl = new URL(mail!.url);
    const verifyRes = await f.req(`${verifyUrl.pathname}${verifyUrl.search}`, {
      headers: { Origin: ORIGIN },
    });
    expect([200, 302, 303]).toContain(verifyRes.status);

    const sessionRes = await f.authed(user.cookie, '/api/v1/auth/get-session');
    const sessionBody = (await sessionRes.json()) as { user?: { emailVerified?: boolean } };
    expect(sessionBody.user?.emailVerified).toBe(true);
  });

  it('retargets the signup verification link to the frontend instead of the API root', async () => {
    const f = await makeFixture({
      env: { APP_ENV: 'production', FRONTEND_URL: 'https://fixflow.example.com' },
    });
    await f.signUp('Verifier', 'verify-signup@example.com');

    const mail = f.mailer.messages.find((m) => m.kind === 'verification');
    expect(mail).toBeDefined();
    const url = new URL(mail!.url);
    // Regression: Better Auth defaulted callbackURL to the API root ("/"),
    // which bounced the browser to the Worker root (404) after verifying.
    expect(url.searchParams.get('callbackURL')).toBe('https://fixflow.example.com/verify-email');
  });

  it('preserves an explicit verification callbackURL when the frontend is configured', async () => {
    const f = await makeFixture({ env: { FRONTEND_URL: 'https://fixflow.example.com' } });
    const user = await f.signUp('Resender', 'resend@example.com');
    const send = await f.authed(user.cookie, '/api/v1/auth/send-verification-email', {
      method: 'POST',
      body: JSON.stringify({ email: 'resend@example.com', callbackURL: `${ORIGIN}/verify-email` }),
    });
    expect(send.status).toBe(200);
    const mail = f.mailer.messages.find((m) => m.kind === 'verification');
    expect(mail).toBeDefined();
    expect(new URL(mail!.url).searchParams.get('callbackURL')).toBe(`${ORIGIN}/verify-email`);
  });

  it('creates a verification token on signup and can verify it', async () => {
    const f = await makeFixture({
      env: { APP_ENV: 'production', FRONTEND_URL: 'https://fixflow.example.com' },
    });
    await f.signUp('Verifier', 'verify-token@example.com');
    const mail = f.mailer.messages.find((m) => m.kind === 'verification');
    expect(mail).toBeDefined();
    const verifyUrl = new URL(mail!.url);
    const verifyRes = await f.req(`${verifyUrl.pathname}${verifyUrl.search}`, {
      headers: { Origin: ORIGIN },
    });
    expect([200, 302, 303]).toContain(verifyRes.status);
    const signIn = await f.req('/api/v1/auth/sign-in/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
      body: JSON.stringify({ email: 'verify-token@example.com', password: 'correct-horse-10' }),
    });
    expect(signIn.status).toBe(200);
  });

  it('creates a verification token on unauthenticated resend', async () => {
    const f = await makeFixture();
    await f.signUp('Resender', 'resend-anon@example.com');
    const send = await f.req('/api/v1/auth/send-verification-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
      body: JSON.stringify({ email: 'resend-anon@example.com', callbackURL: `${ORIGIN}/verify-email` }),
    });
    expect(send.status).toBe(200);
    const mail = f.mailer.messages.find(
      (m) => m.kind === 'verification' && m.to === 'resend-anon@example.com',
    );
    expect(mail).toBeDefined();
    const verifyUrl = new URL(mail!.url);
    const verifyRes = await f.req(`${verifyUrl.pathname}${verifyUrl.search}`, {
      headers: { Origin: ORIGIN },
    });
    expect([200, 302, 303]).toContain(verifyRes.status);
    const signIn = await f.req('/api/v1/auth/sign-in/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
      body: JSON.stringify({ email: 'resend-anon@example.com', password: 'correct-horse-10' }),
    });
    expect(signIn.status).toBe(200);
  });

  it('isolates member records and audit logs across organizations', async () => {
    const a = await f.signUp('A', 'a@example.com');
    const { orgId: orgA } = await createOrg(f, a.cookie, 'Org A');
    const b = await f.signUp('B', 'b@example.com');
    const { orgId: orgB, membershipId: membershipB } = await createOrg(f, b.cookie, 'Org B');

    const foreignMember = await f.authed(a.cookie, `/api/v1/organization/members/${membershipB}`, {
      headers: { 'x-organization-id': orgA },
    });
    expect(foreignMember.status).toBe(404);

    const foreignAudit = await f.authed(a.cookie, '/api/v1/organization/audit', {
      headers: { 'x-organization-id': orgB },
    });
    expect(foreignAudit.status).toBe(404);

    const ownAudit = await f.authed(a.cookie, '/api/v1/organization/audit', {
      headers: { 'x-organization-id': orgA },
    });
    expect(ownAudit.status).toBe(200);
    const body = (await ownAudit.json()) as { data: Array<{ organizationId: string | null }> };
    expect(body.data.length).toBeGreaterThan(0);
    expect(body.data.every((row) => row.organizationId === orgA)).toBe(true);
  });

  it('facility manager cannot rename; technician cannot read members', async () => {
    const owner = await f.signUp('Owner', 'owner@example.com');
    const { orgId } = await createOrg(f, owner.cookie, 'Acme');
    const fm = await f.signUp('FM', 'fm@example.com');
    seedMembership(f, orgId, fm.userId, 'facility_manager');
    const tech = await f.signUp('Tech', 'tech@example.com');
    seedMembership(f, orgId, tech.userId, 'technician');

    const fmRename = await f.authed(fm.cookie, '/api/v1/organization', {
      method: 'PATCH',
      headers: { 'x-organization-id': orgId },
      body: JSON.stringify({ name: 'Hijacked' }),
    });
    expect(fmRename.status).toBe(403);

    const techMembers = await f.authed(tech.cookie, '/api/v1/organization/members', {
      headers: { 'x-organization-id': orgId },
    });
    expect(techMembers.status).toBe(403);
  });

  it('role demotion takes effect immediately on the next request', async () => {
    const owner = await f.signUp('Owner', 'owner@example.com');
    const { orgId } = await createOrg(f, owner.cookie, 'Acme');
    const second = await f.signUp('Second', 'second@example.com');
    const secondMembershipId = seedMembership(f, orgId, second.userId, 'org_admin');

    const before = await f.authed(second.cookie, '/api/v1/organization/members', {
      headers: { 'x-organization-id': orgId },
    });
    expect(before.status).toBe(200);

    const demote = await f.authed(
      owner.cookie,
      `/api/v1/organization/members/${secondMembershipId}/role`,
      {
        method: 'PATCH',
        headers: { 'x-organization-id': orgId },
        body: JSON.stringify({ role: 'requester' }),
      },
    );
    expect(demote.status).toBe(200);

    const after = await f.authed(second.cookie, '/api/v1/organization/members', {
      headers: { 'x-organization-id': orgId },
    });
    expect(after.status).toBe(403);
  });
});
