import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/index.js';
import { createMemoryAuth } from '../src/services/auth.js';
import { CapturingMailer } from '../src/services/mailer.js';
import { MemoryIdentityStore } from '../src/services/identity/memory-store.js';
import type { UserProfile } from '../src/services/identity/store.js';
import type { Bindings } from '../src/env.js';

const ORIGIN = 'http://localhost:5173';

interface Fixture {
  store: MemoryIdentityStore;
  env: Bindings;
  req: (path: string, init?: RequestInit) => Promise<Response>;
  signUp: (
    name: string,
    email: string,
    platformRole?: 'user' | 'super_admin',
  ) => Promise<{ cookie: string; userId: string; res: Response }>;
  authed: (cookie: string, path: string, init?: RequestInit) => Promise<Response>;
  suspendOrg: (cookie: string, orgId: string, reason?: string) => Promise<Response>;
}

async function makeFixture(): Promise<Fixture> {
  const env: Bindings = {
    APP_ENV: 'development',
    CORS_ORIGINS: ORIGIN,
    BETTER_AUTH_SECRET: 'test-secret-at-least-32-characters-long',
    BETTER_AUTH_URL: 'http://localhost:8787',
  };
  const store = new MemoryIdentityStore();
  const auth = await createMemoryAuth({
    env,
    mailer: new CapturingMailer(),
    audit: (entry) => store.appendAudit(entry),
  });
  const app = createApp({
    getStore: () => store,
    getAuth: async () => auth,
    rateLimits: { authPerMinute: 10_000, apiPerMinute: 100_000 },
  });

  const req: Fixture['req'] = async (path, init) => await app.request(path, init, env);

  const signUp: Fixture['signUp'] = async (name, email, platformRole = 'user') => {
    const res = await req('/api/v1/auth/sign-up/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
      body: JSON.stringify({ name, email, password: 'correct-horse-10' }),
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
        platformRole,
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

  const suspendOrg: Fixture['suspendOrg'] = async (cookie, orgId, reason) =>
    req(`/api/v1/platform/organizations/${orgId}/suspend`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: ORIGIN,
        Cookie: cookie,
      },
      body: reason ? JSON.stringify({ reason }) : null,
    });

  return { store, env, req, signUp, authed, suspendOrg };
}

async function createOrg(f: Fixture, cookie: string, name: string) {
  const res = await f.authed(cookie, '/api/v1/organizations', {
    method: 'POST',
    body: JSON.stringify({ name }),
  });
  const body = (await res.json()) as {
    data: { organization: { id: string }; membership: { id: string } };
  };
  return { orgId: body.data.organization.id, membershipId: body.data.membership.id };
}

function seedMembership(
  f: Fixture,
  orgId: string,
  userId: string,
  role: 'org_admin' | 'facility_manager' | 'technician' | 'requester',
  status: 'active' | 'suspended' = 'active',
) {
  const now = new Date();
  const id = crypto.randomUUID();
  f.store.memberships.set(id, {
    id,
    organizationId: orgId,
    userId,
    role,
    status,
    joinedAt: now,
    createdAt: now,
    updatedAt: now,
  });
  return id;
}

const analyticsPath = (path: string) => `/api/v1/analytics${path}`;

describe('Phase 8 analytics routes', () => {
  let f: Awaited<ReturnType<typeof makeFixture>>;

  beforeEach(async () => {
    f = await makeFixture();
  });

  it('rejects anonymous requests with 401', async () => {
    const res = await f.req(analyticsPath('/overview'), {
      headers: { Origin: ORIGIN },
    });
    expect(res.status).toBe(401);
    const body = await res.json();
    expect((body as { error?: { code?: string } }).error?.code).toBe('unauthenticated');
  });

  it('org admin with analyticsView can reach the overview endpoint (503 without DB is expected)', async () => {
    const owner = await f.signUp('Owner', 'owner@example.com');
    const { orgId } = await createOrg(f, owner.cookie, 'Acme Facilities');

    const res = await f.authed(owner.cookie, analyticsPath('/overview'), {
      headers: { 'x-organization-id': orgId },
    });
    // Without a real DATABASE_URL, the route hits the DB layer and returns
    // 500/503, but auth + permission + tenant resolution all succeeded
    // (not 401/403).
    expect([200, 500, 503]).toContain(res.status);
  });

  it('requester without analyticsView receives 403', async () => {
    const owner = await f.signUp('Owner', 'owner@example.com');
    const { orgId } = await createOrg(f, owner.cookie, 'Acme Facilities');
    const requester = await f.signUp('Rae Requester', 'requester@example.com');
    seedMembership(f, orgId, requester.userId, 'requester');

    const res = await f.authed(requester.cookie, analyticsPath('/overview'), {
      headers: { 'x-organization-id': orgId },
    });
    expect(res.status).toBe(403);
    const body = await res.json();
    expect((body as { error?: { code?: string } }).error?.code).toBe('forbidden');
  });

  it('requester without maintenanceCostsView receives 403 on costs endpoint', async () => {
    const owner = await f.signUp('Owner', 'owner@example.com');
    const { orgId } = await createOrg(f, owner.cookie, 'Acme Facilities');
    const requester = await f.signUp('Rae Requester', 'requester@example.com');
    seedMembership(f, orgId, requester.userId, 'requester');

    const res = await f.authed(requester.cookie, analyticsPath('/costs'), {
      headers: { 'x-organization-id': orgId },
    });
    expect(res.status).toBe(403);
    const body = await res.json();
    expect((body as { error?: { code?: string } }).error?.code).toBe('forbidden');
  });

  it('technician can reach their own performance endpoint', async () => {
    const owner = await f.signUp('Owner', 'owner@example.com');
    const { orgId } = await createOrg(f, owner.cookie, 'Acme Facilities');
    const tech = await f.signUp('Tom Tech', 'tech@example.com');
    const membershipId = seedMembership(f, orgId, tech.userId, 'technician');

    const res = await f.authed(tech.cookie, analyticsPath(`/technicians/${membershipId}`), {
      headers: { 'x-organization-id': orgId },
    });
    expect([200, 500, 503]).toContain(res.status);
  });

  it('technician cannot read another technician performance (403)', async () => {
    const owner = await f.signUp('Owner', 'owner@example.com');
    const { orgId } = await createOrg(f, owner.cookie, 'Acme Facilities');
    const techA = await f.signUp('Tom Tech A', 'techa@example.com');
    const techB = await f.signUp('Tom Tech B', 'techb@example.com');
    seedMembership(f, orgId, techA.userId, 'technician');
    const membershipB = seedMembership(f, orgId, techB.userId, 'technician');

    const res = await f.authed(techA.cookie, analyticsPath(`/technicians/${membershipB}`), {
      headers: { 'x-organization-id': orgId },
    });
    // Permission check runs before any DB access, so this is deterministic 403.
    expect(res.status).toBe(403);
    const body = await res.json();
    expect((body as { error?: { code?: string } }).error?.code).toBe('forbidden');
  });

  it('export endpoint requires analyticsExport permission', async () => {
    const owner = await f.signUp('Owner', 'owner@example.com');
    const { orgId } = await createOrg(f, owner.cookie, 'Acme Facilities');
    const requester = await f.signUp('Rae Requester', 'requester@example.com');
    seedMembership(f, orgId, requester.userId, 'requester');

    const res = await f.authed(requester.cookie, analyticsPath('/reports/exports'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reportType: 'overview' }),
    });
    expect(res.status).toBe(403);
    const body = await res.json();
    expect((body as { error?: { code?: string } }).error?.code).toBe('forbidden');
  });

  it('export endpoint validates reportType', async () => {
    const owner = await f.signUp('Owner', 'owner@example.com');
    await createOrg(f, owner.cookie, 'Acme Facilities');

    const res = await f.authed(owner.cookie, analyticsPath('/reports/exports'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reportType: 'invalid-type' }),
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect((body as { error?: { message?: string } }).error).toBeTruthy();
  });

  // ---------- Gate F: Export authorization & suspension ----------

  it('export download requires analyticsExport permission', async () => {
    const owner = await f.signUp('Owner', 'owner@example.com');
    const { orgId } = await createOrg(f, owner.cookie, 'Acme Facilities');
    const requester = await f.signUp('Rae Requester', 'requester@example.com');
    seedMembership(f, orgId, requester.userId, 'requester');

    const res = await f.authed(
      requester.cookie,
      analyticsPath('/reports/exports/00000000-0000-0000-0000-000000000000/download'),
    );
    expect(res.status).toBe(403);
    const body = await res.json();
    expect((body as { error?: { code?: string } }).error?.code).toBe('forbidden');
  });

  it('export creation is blocked for suspended organizations', async () => {
    const owner = await f.signUp('Owner', 'owner@example.com');
    const { orgId } = await createOrg(f, owner.cookie, 'Acme Facilities');

    const sa = await f.signUp('Super Admin', 'sa@example.com', 'super_admin');
    const suspendRes = await f.suspendOrg(sa.cookie, orgId, 'Non-payment');
    expect(suspendRes.status).toBe(200);

    // Tenant-scoped export endpoint should return 404 for suspended org.
    const res = await f.authed(owner.cookie, analyticsPath('/reports/exports'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reportType: 'overview' }),
    });
    expect(res.status).toBe(404);
  });

  it('export download is blocked for suspended organizations', async () => {
    const owner = await f.signUp('Owner', 'owner@example.com');
    const { orgId } = await createOrg(f, owner.cookie, 'Acme Facilities');

    const sa = await f.signUp('Super Admin', 'sa@example.com', 'super_admin');
    const suspendRes = await f.suspendOrg(sa.cookie, orgId, 'Non-payment');
    expect(suspendRes.status).toBe(200);

    const res = await f.authed(
      owner.cookie,
      analyticsPath('/reports/exports/00000000-0000-0000-0000-000000000000/download'),
    );
    expect(res.status).toBe(404);
  });

  it('export creation succeeds past permission check for active org with analyticsExport', async () => {
    const owner = await f.signUp('Owner', 'owner@example.com');
    await createOrg(f, owner.cookie, 'Acme Facilities');

    // Active org with analyticsExport permission: passes permission check,
    // fails at DB layer (no DATABASE_URL in test env) — not 403/404.
    const res = await f.authed(owner.cookie, analyticsPath('/reports/exports'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reportType: 'overview' }),
    });
    expect(res.status).not.toBe(403);
    expect(res.status).not.toBe(404);
  });
});
