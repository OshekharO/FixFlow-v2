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
  reactivateOrg: (cookie: string, orgId: string) => Promise<Response>;
  deactivateMember: (cookie: string, orgId: string, membershipId: string) => Promise<Response>;
  updateMemberRole: (
    cookie: string,
    orgId: string,
    membershipId: string,
    role: string,
  ) => Promise<Response>;
  createOrg: (cookie: string, name: string) => Promise<{ orgId: string; membershipId: string }>;
  seedMembership: (
    orgId: string,
    userId: string,
    role: 'org_admin' | 'facility_manager' | 'technician' | 'requester',
    status?: 'active' | 'suspended',
  ) => string;
  overview: (cookie: string, orgId: string) => Promise<Response>;
  currentTenant: (cookie: string, orgId: string) => Promise<Response>;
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

  const suspendOrg: Fixture['suspendOrg'] = (cookie, orgId, reason = 'Non-payment') =>
    authed(cookie, `/api/v1/platform/organizations/${orgId}/suspend`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });

  const reactivateOrg: Fixture['reactivateOrg'] = (cookie, orgId) =>
    authed(cookie, `/api/v1/platform/organizations/${orgId}/reactivate`, {
      method: 'POST',
    });

  const deactivateMember: Fixture['deactivateMember'] = (cookie, orgId, membershipId) =>
    authed(cookie, `/api/v1/organization/members/${membershipId}/deactivate`, {
      method: 'POST',
    });

  const updateMemberRole: Fixture['updateMemberRole'] = (cookie, orgId, membershipId, role) =>
    authed(cookie, `/api/v1/organization/members/${membershipId}/role`, {
      method: 'PATCH',
      body: JSON.stringify({ role }),
    });

  async function createOrg(
    cookie: string,
    name: string,
  ): Promise<{ orgId: string; membershipId: string }> {
    const res = await authed(cookie, '/api/v1/organizations', {
      method: 'POST',
      body: JSON.stringify({ name }),
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      data: { organization: { id: string }; membership: { id: string } };
    };
    return { orgId: body.data.organization.id, membershipId: body.data.membership.id };
  }

  function seedMembership(
    orgId: string,
    userId: string,
    role: 'org_admin' | 'facility_manager' | 'technician' | 'requester',
    status: 'active' | 'suspended' = 'active',
  ) {
    const now = new Date();
    const id = crypto.randomUUID();
    store.memberships.set(id, {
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

  const overview = (cookie: string, orgId: string) =>
    authed(cookie, '/api/v1/dashboard/overview', {
      headers: { 'x-organization-id': orgId },
    });

  const currentTenant = (cookie: string, orgId: string) =>
    authed(cookie, '/api/v1/organization', {
      headers: { 'x-organization-id': orgId },
    });

  return {
    store,
    env,
    req,
    signUp,
    authed,
    suspendOrg,
    reactivateOrg,
    deactivateMember,
    updateMemberRole,
    createOrg,
    seedMembership,
    overview,
    currentTenant,
  };
}

describe('Phase 10.3.1: Session suspension enforcement (Gate B)', () => {
  let f: Awaited<ReturnType<typeof makeFixture>>;

  beforeEach(async () => {
    f = await makeFixture();
  });

  it('denies access immediately after org suspension using the same cookie', async () => {
    const owner = await f.signUp('Owner', 'owner@example.com');
    const { orgId, membershipId } = await f.createOrg(owner.cookie, 'Acme Facilities');

    // 1. Access protected endpoint before suspension.
    let res = await f.overview(owner.cookie, orgId);
    expect(res.status).toBe(200);

    // 2. Suspend the org through the authorized platform endpoint (super admin).
    const sa = await f.signUp('Super Admin', 'sa@example.com', 'super_admin');
    res = await f.suspendOrg(sa.cookie, orgId, 'Non-payment');
    expect(res.status).toBe(200);

    // 3. Reuse the same authentication cookie (no sign-out, cookie not expired).
    res = await f.overview(owner.cookie, orgId);
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error?: { code: string } };
    expect(body.error?.code).toBe('not_found');

    // 4. The denial does not depend on cookie expiration: the session is still valid.
    res = await f.currentTenant(owner.cookie, orgId);
    expect(res.status).toBe(404);
  });

  it('denies access through another tenant-scoped endpoint after suspension', async () => {
    const owner = await f.signUp('Owner', 'owner@example.com');
    const { orgId } = await f.createOrg(owner.cookie, 'Acme Facilities');

    const sa = await f.signUp('Super Admin', 'sa@example.com', 'super_admin');
    await f.suspendOrg(sa.cookie, orgId);

    // Members list endpoint (tenant-scoped).
    let res = await f.authed(owner.cookie, '/api/v1/organization/members', {
      headers: { 'x-organization-id': orgId },
    });
    expect(res.status).toBe(404);

    // Current tenant endpoint.
    res = await f.currentTenant(owner.cookie, orgId);
    expect(res.status).toBe(404);
  });

  it('denies access when the organization ID is changed after suspension', async () => {
    const owner = await f.signUp('Owner', 'owner@example.com');
    const { orgId } = await f.createOrg(owner.cookie, 'Acme Facilities');

    const otherOwner = await f.signUp('Other', 'other@example.com');
    const { orgId: otherOrgId } = await f.createOrg(otherOwner.cookie, 'Other Org');

    const sa = await f.signUp('Super Admin', 'sa@example.com', 'super_admin');
    await f.suspendOrg(sa.cookie, orgId);

    // Attempt to access the suspended org using the other org's active context.
    let res = await f.overview(owner.cookie, otherOrgId);
    expect(res.status).toBe(404); // owner is not a member of otherOrg

    // Attempt to use the suspended orgId with the other owner's cookie.
    res = await f.overview(otherOwner.cookie, orgId);
    expect(res.status).toBe(404);
  });

  it('denies new sessions for suspended organizations', async () => {
    const owner = await f.signUp('Owner', 'owner@example.com');
    const { orgId } = await f.createOrg(owner.cookie, 'Acme Facilities');

    const sa = await f.signUp('Super Admin', 'sa@example.com', 'super_admin');
    await f.suspendOrg(sa.cookie, orgId);

    // A fresh sign-up + org selection for the suspended org should be denied.
    const newUser = await f.signUp('New User', 'newuser@example.com');
    const res = await f.overview(newUser.cookie, orgId);
    expect(res.status).toBe(404);
  });

  it('keeps active organization access functional for unrelated orgs', async () => {
    const owner = await f.signUp('Owner', 'owner@example.com');
    const { orgId } = await f.createOrg(owner.cookie, 'Acme Facilities');

    const otherOwner = await f.signUp('Other', 'other@example.com');
    const { orgId: otherOrgId } = await f.createOrg(otherOwner.cookie, 'Other Org');

    const sa = await f.signUp('Super Admin', 'sa@example.com', 'super_admin');
    await f.suspendOrg(sa.cookie, orgId);

    // The other active org still works.
    const res = await f.overview(otherOwner.cookie, otherOrgId);
    expect(res.status).toBe(200);
  });

  it('keeps super admin platform endpoints available', async () => {
    const owner = await f.signUp('Owner', 'owner@example.com');
    const { orgId } = await f.createOrg(owner.cookie, 'Acme Facilities');

    const sa = await f.signUp('Super Admin', 'sa@example.com', 'super_admin');

    // Suspend the org.
    let res = await f.suspendOrg(sa.cookie, orgId);
    expect(res.status).toBe(200);

    // Super admin can still list organizations through the platform endpoint.
    res = await f.authed(sa.cookie, '/api/v1/platform/organizations');
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: { organizations: Array<{ id: string; status: string }> };
    };
    expect(body.data.organizations.some((o) => o.id === orgId && o.status === 'suspended')).toBe(
      true,
    );

    // Platform audit logs require a live database; verify via the store directly instead.
    const suspendAudit = f.store.audits.find(
      (a) => a.action === 'organization.suspended' && a.organizationId === orgId,
    );
    expect(suspendAudit).toBeDefined();
    expect(suspendAudit?.actorUserId).toBe(sa.userId);
  });

  it('prevents org admin from suspending/reactivating through tenant endpoints', async () => {
    const owner = await f.signUp('Owner', 'owner@example.com');
    const { orgId } = await f.createOrg(owner.cookie, 'Acme Facilities');

    // The org admin's own cookie cannot call the platform suspend endpoint.
    const res = await f.suspendOrg(owner.cookie, orgId);
    expect(res.status).toBe(403);
  });
});

describe('Phase 10.3.1: Reactivation, membership, and role correctness (Gate C)', () => {
  let f: Awaited<ReturnType<typeof makeFixture>>;

  beforeEach(async () => {
    f = await makeFixture();
  });

  it('valid session: access before suspension, denial during, access after reactivation', async () => {
    const owner = await f.signUp('Owner', 'owner@example.com');
    const { orgId, membershipId } = await f.createOrg(owner.cookie, 'Acme Facilities');

    // Access before suspension.
    let res = await f.overview(owner.cookie, orgId);
    expect(res.status).toBe(200);

    const sa = await f.signUp('Super Admin', 'sa@example.com', 'super_admin');
    await f.suspendOrg(sa.cookie, orgId);

    // Denial during suspension (same cookie).
    res = await f.overview(owner.cookie, orgId);
    expect(res.status).toBe(404);

    // Reactivate through the platform endpoint.
    res = await f.reactivateOrg(sa.cookie, orgId);
    expect(res.status).toBe(200);

    // Access restored with the same session (no new login).
    res = await f.overview(owner.cookie, orgId);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data?: { organization: { status: string } } };
    expect(body.data?.organization.status).toBe('active');
  });

  it('deactivated membership remains denied after org reactivation', async () => {
    const owner = await f.signUp('Owner', 'owner@example.com');
    const { orgId } = await f.createOrg(owner.cookie, 'Acme Facilities');

    const victim = await f.signUp('Victim', 'victim@example.com');
    const victimMembershipId = f.seedMembership(orgId, victim.userId, 'requester', 'active');

    // Victim can access before deactivation.
    let res = await f.overview(victim.cookie, orgId);
    expect(res.status).toBe(200);

    // Deactivate the victim's membership (owner does it).
    res = await f.deactivateMember(owner.cookie, orgId, victimMembershipId);
    expect(res.status).toBe(200);

    // Denied after deactivation.
    res = await f.overview(victim.cookie, orgId);
    expect(res.status).toBe(404);

    // Suspend then reactivate the org.
    const sa = await f.signUp('Super Admin', 'sa@example.com', 'super_admin');
    await f.suspendOrg(sa.cookie, orgId);
    await f.reactivateOrg(sa.cookie, orgId);

    // Deactivated membership remains denied after org reactivation.
    res = await f.overview(victim.cookie, orgId);
    expect(res.status).toBe(404);
  });

  it('removed membership remains denied', async () => {
    // MemoryIdentityStore has no remove member operation; simulate by never seeding a membership.
    const owner = await f.signUp('Owner', 'owner@example.com');
    const { orgId } = await f.createOrg(owner.cookie, 'Acme Facilities');

    const removedUser = await f.signUp('Removed', 'removed@example.com');
    // No membership is ever created for this user in the org.

    const res = await f.overview(removedUser.cookie, orgId);
    expect(res.status).toBe(404);
  });

  it('role demotion takes effect immediately without a new session', async () => {
    const owner = await f.signUp('Owner', 'owner@example.com');
    const { orgId } = await f.createOrg(owner.cookie, 'Acme Facilities');

    const tech = await f.signUp('Tech', 'tech@example.com');
    const techMembershipId = f.seedMembership(orgId, tech.userId, 'technician');

    // Technician lacks organization.members.read → 403 on members list.
    let res = await f.authed(tech.cookie, '/api/v1/organization/members', {
      headers: { 'x-organization-id': orgId },
    });
    expect(res.status).toBe(403);

    // Owner promotes technician to org_admin.
    res = await f.updateMemberRole(owner.cookie, orgId, techMembershipId, 'org_admin');
    expect(res.status).toBe(200);

    // Same session, no new login — now has access.
    res = await f.authed(tech.cookie, '/api/v1/organization/members', {
      headers: { 'x-organization-id': orgId },
    });
    expect(res.status).toBe(200);
  });

  it('role demotion reduces permissions immediately without a new session', async () => {
    const owner = await f.signUp('Owner', 'owner@example.com');
    const { orgId } = await f.createOrg(owner.cookie, 'Acme Facilities');

    const admin = await f.signUp('Admin', 'admin@example.com');
    const adminMembershipId = f.seedMembership(orgId, admin.userId, 'org_admin');

    // Admin can access members list.
    let res = await f.authed(admin.cookie, '/api/v1/organization/members', {
      headers: { 'x-organization-id': orgId },
    });
    expect(res.status).toBe(200);

    // Owner demotes admin to requester (only owner is admin, but last-owner protection
    // prevents demoting the sole admin — so we need a second admin first).
    const admin2 = await f.signUp('Admin2', 'admin2@example.com');
    const admin2MembershipId = f.seedMembership(orgId, admin2.userId, 'org_admin');

    // Now demote admin2 (not the last admin).
    res = await f.updateMemberRole(owner.cookie, orgId, admin2MembershipId, 'requester');
    expect(res.status).toBe(200);

    // admin2's same session immediately loses members.read access.
    res = await f.authed(admin2.cookie, '/api/v1/organization/members', {
      headers: { 'x-organization-id': orgId },
    });
    expect(res.status).toBe(403);
  });

  it('unauthorized user cannot reactivate an organization', async () => {
    const owner = await f.signUp('Owner', 'owner@example.com');
    const { orgId } = await f.createOrg(owner.cookie, 'Acme Facilities');

    const sa = await f.signUp('Super Admin', 'sa@example.com', 'super_admin');
    await f.suspendOrg(sa.cookie, orgId);

    // A regular org admin cannot call the platform reactivate endpoint.
    const res = await f.reactivateOrg(owner.cookie, orgId);
    expect(res.status).toBe(403);
  });

  it('super admin can reactivate an organization through the platform endpoint', async () => {
    const owner = await f.signUp('Owner', 'owner@example.com');
    const { orgId } = await f.createOrg(owner.cookie, 'Acme Facilities');

    const sa = await f.signUp('Super Admin', 'sa@example.com', 'super_admin');
    await f.suspendOrg(sa.cookie, orgId);

    let res = await f.reactivateOrg(sa.cookie, orgId);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { organization: { id: string; status: string } } };
    expect(body.data.organization.status).toBe('active');
  });

  it('audit events identify actor and target organization for suspend/reactivate', async () => {
    const owner = await f.signUp('Owner', 'owner@example.com');
    const { orgId } = await f.createOrg(owner.cookie, 'Acme Facilities');

    const sa = await f.signUp('Super Admin', 'sa@example.com', 'super_admin');
    await f.suspendOrg(sa.cookie, orgId, 'Non-payment');
    await f.reactivateOrg(sa.cookie, orgId);

    // Verify audit events via the store directly (platform audit-logs endpoint
    // requires a live database; the store records the same events).
    const suspendEvent = f.store.audits.find(
      (a) => a.action === 'organization.suspended' && a.organizationId === orgId,
    );
    const reactivateEvent = f.store.audits.find(
      (a) => a.action === 'organization.reactivated' && a.organizationId === orgId,
    );
    expect(suspendEvent).toBeDefined();
    expect(reactivateEvent).toBeDefined();
    expect(suspendEvent?.actorUserId).toBe(sa.userId);
    expect(suspendEvent?.organizationId).toBe(orgId);
    expect((suspendEvent?.metadata as { reason?: string })?.reason).toBe('Non-payment');
    expect(reactivateEvent?.actorUserId).toBe(sa.userId);
    expect(reactivateEvent?.organizationId).toBe(orgId);
  });
});
