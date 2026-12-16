import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/index.js';
import { createMemoryAuth } from '../src/services/auth.js';
import { CapturingMailer } from '../src/services/mailer.js';
import { MemoryIdentityStore } from '../src/services/identity/memory-store.js';
import type { UserProfile } from '../src/services/identity/store.js';
import type { Bindings } from '../src/env.js';

/**
 * Phase 3 dashboard security (real Better Auth + memory identity store,
 * same fixture pattern as identity/security-phase21 tests):
 * authentication, server-side tenant resolution, cross-tenant
 * non-disclosure, per-slice permission gates (member count / recent
 * activity are `null` — never zeroed — without permission), suspended
 * membership rejection, and explicit Super Admin platform view.
 */

const ORIGIN = 'http://localhost:5173';

interface Fixture {
  store: MemoryIdentityStore;
  env: Bindings;
  req: (path: string, init?: RequestInit) => Promise<Response>;
  signUp: (
    name: string,
    email: string,
  ) => Promise<{ cookie: string; userId: string; res: Response }>;
  authed: (cookie: string, path: string, init?: RequestInit) => Promise<Response>;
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

  return { store, env, req, signUp, authed };
}

type OverviewBody = {
  data?: {
    organization: { id: string; name: string };
    membership: { role: string } | null;
    superAdminView: boolean;
    memberCount: number | null;
    recentActivity: Array<{ organizationId: string | null; action: string }> | null;
  };
  error?: { code: string };
};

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

const overview = (f: Fixture, cookie: string, orgId?: string) =>
  f.authed(cookie, '/api/v1/dashboard/overview', {
    headers: orgId ? { 'x-organization-id': orgId } : {},
  });

describe('Phase 3 dashboard overview', () => {
  let f: Awaited<ReturnType<typeof makeFixture>>;

  beforeEach(async () => {
    f = await makeFixture();
  });

  it('rejects anonymous requests with 401', async () => {
    const res = await f.req('/api/v1/dashboard/overview', {
      headers: { Origin: ORIGIN },
    });
    expect(res.status).toBe(401);
    const body = (await res.json()) as OverviewBody;
    expect(body.error?.code).toBe('unauthenticated');
    expect(body.data).toBeUndefined();
  });

  it('org admin receives org summary, real member count, and own-org activity', async () => {
    const owner = await f.signUp('Owner', 'owner@example.com');
    const { orgId } = await createOrg(f, owner.cookie, 'Acme Facilities');

    const res = await overview(f, owner.cookie, orgId);
    expect(res.status).toBe(200);
    const body = (await res.json()) as OverviewBody;
    expect(body.data?.organization).toMatchObject({ id: orgId, name: 'Acme Facilities' });
    expect(body.data?.membership?.role).toBe('org_admin');
    expect(body.data?.superAdminView).toBe(false);
    expect(body.data?.memberCount).toBe(1);
    expect(Array.isArray(body.data?.recentActivity)).toBe(true);
    for (const row of body.data?.recentActivity ?? []) {
      expect(row.organizationId).toBe(orgId);
    }
    expect(body.data?.recentActivity?.length).toBeGreaterThan(0);
  });

  it('facility manager sees the real member count but no audit activity slice', async () => {
    const owner = await f.signUp('Owner', 'owner@example.com');
    const { orgId } = await createOrg(f, owner.cookie, 'Acme Facilities');
    const fm = await f.signUp('Fran Manager', 'fm@example.com');
    seedMembership(f, orgId, fm.userId, 'facility_manager');

    const res = await overview(f, fm.cookie, orgId);
    expect(res.status).toBe(200);
    const body = (await res.json()) as OverviewBody;
    expect(body.data?.organization.id).toBe(orgId);
    expect(body.data?.membership?.role).toBe('facility_manager');
    // Owner + facility manager are the genuine persisted memberships.
    expect(body.data?.memberCount).toBe(2);
    // facility_manager lacks organization.audit.view: slice is null, not [].
    expect(body.data?.recentActivity).toBeNull();
  });

  it('technician and requester get neither member count nor activity (null, not zero)', async () => {
    const owner = await f.signUp('Owner', 'owner@example.com');
    const { orgId } = await createOrg(f, owner.cookie, 'Acme Facilities');
    const tech = await f.signUp('Tom Tech', 'tech@example.com');
    seedMembership(f, orgId, tech.userId, 'technician');
    const requester = await f.signUp('Rae Requester', 'requester@example.com');
    seedMembership(f, orgId, requester.userId, 'requester');

    for (const [cookie, role] of [
      [tech.cookie, 'technician'],
      [requester.cookie, 'requester'],
    ] as const) {
      const res = await overview(f, cookie, orgId);
      expect(res.status).toBe(200);
      const body = (await res.json()) as OverviewBody;
      expect(body.data?.membership?.role).toBe(role);
      expect(body.data?.memberCount).toBeNull();
      expect(body.data?.recentActivity).toBeNull();
    }
  });

  it('cannot read another organization: spoofed header is a non-disclosing 404', async () => {
    const ownerA = await f.signUp('Owner A', 'a@example.com');
    const { orgId: orgA } = await createOrg(f, ownerA.cookie, 'Alpha Org');
    const ownerB = await f.signUp('Owner B', 'b@example.com');
    const { orgId: orgB } = await createOrg(f, ownerB.cookie, 'Beta Org');

    const res = await overview(f, ownerB.cookie, orgA);
    expect(res.status).toBe(404);
    const text = await res.text();
    const body = JSON.parse(text) as OverviewBody;
    expect(body.error?.code).toBe('not_found');
    // No existence oracle: the foreign org id/name never appear in errors.
    expect(text).not.toContain(orgA);
    expect(text).not.toContain('Alpha Org');
    expect(body.data).toBeUndefined();

    // Own organization still resolves and scopes activity to it.
    const own = await overview(f, ownerB.cookie, orgB);
    expect(own.status).toBe(200);
    const ownBody = (await own.json()) as OverviewBody;
    expect(ownBody.data?.organization.id).toBe(orgB);
    for (const row of ownBody.data?.recentActivity ?? []) {
      expect(row.organizationId).toBe(orgB);
    }
  });

  it('rejects malformed organization headers as 404', async () => {
    const owner = await f.signUp('Owner', 'owner@example.com');
    await createOrg(f, owner.cookie, 'Acme Facilities');
    const res = await overview(f, owner.cookie, 'not-a-uuid');
    expect(res.status).toBe(404);
  });

  it('requires explicit organization selection with multiple memberships (no silent pick)', async () => {
    const user = await f.signUp('Multi', 'multi@example.com');
    const { orgId: first } = await createOrg(f, user.cookie, 'First Org');
    const { orgId: second } = await createOrg(f, user.cookie, 'Second Org');

    const noHeader = await overview(f, user.cookie);
    expect(noHeader.status).not.toBe(200);

    const res = await overview(f, user.cookie, second);
    expect(res.status).toBe(200);
    const body = (await res.json()) as OverviewBody;
    expect(body.data?.organization.id).toBe(second);
    expect(body.data?.organization.id).not.toBe(first);
  });

  it('suspended membership receives the same non-disclosing 404', async () => {
    const owner = await f.signUp('Owner', 'owner@example.com');
    const { orgId } = await createOrg(f, owner.cookie, 'Acme Facilities');
    const suspended = await f.signUp('Sue Suspended', 'sue@example.com');
    seedMembership(f, orgId, suspended.userId, 'requester', 'suspended');

    const res = await overview(f, suspended.cookie, orgId);
    expect(res.status).toBe(404);
    const body = (await res.json()) as OverviewBody;
    expect(body.error?.code).toBe('not_found');
  });

  it('super admin platform view is explicit and requires organization selection', async () => {
    const owner = await f.signUp('Owner', 'owner@example.com');
    const { orgId } = await createOrg(f, owner.cookie, 'Acme Facilities');
    const admin = await f.signUp('Platform Admin', 'platform@example.com');
    const profile = f.store.users.get(admin.userId);
    if (profile) profile.platformRole = 'super_admin';

    const noHeader = await overview(f, admin.cookie);
    expect(noHeader.status).toBe(400);

    const res = await overview(f, admin.cookie, orgId);
    expect(res.status).toBe(200);
    const body = (await res.json()) as OverviewBody;
    expect(body.data?.superAdminView).toBe(true);
    expect(body.data?.membership).toBeNull();
    expect(body.data?.organization.id).toBe(orgId);
    // Super-admin org permissions include members.read + audit.view.
    expect(body.data?.memberCount).toBe(1);
    for (const row of body.data?.recentActivity ?? []) {
      expect(row.organizationId).toBe(orgId);
    }
  });
});
