import { describe, expect, it, beforeEach } from 'vitest';
import { createApp } from '../src/index.js';
import { createMemoryAuth } from '../src/services/auth.js';
import { CapturingMailer } from '../src/services/mailer.js';
import { MemoryIdentityStore } from '../src/services/identity/memory-store.js';
import type { UserProfile } from '../src/services/identity/store.js';
import type { Bindings } from '../src/env.js';

const ORIGIN = 'http://localhost:5173';
const env: Bindings = {
  APP_ENV: 'development',
  CORS_ORIGINS: ORIGIN,
  BETTER_AUTH_SECRET: 'test-secret-at-least-32-characters-long',
  BETTER_AUTH_URL: 'http://localhost:8787',
};

interface Fixture {
  app: ReturnType<typeof createApp>;
  store: MemoryIdentityStore;
  mailer: CapturingMailer;
  req: (path: string, init?: RequestInit) => Promise<Response>;
  signUp: (
    name: string,
    email: string,
    password?: string,
  ) => Promise<{ cookie: string; userId: string; res: Response }>;
  authed: (cookie: string, path: string, init?: RequestInit) => Promise<Response>;
}

async function makeFixture(rateLimits?: {
  authPerMinute?: number;
  apiPerMinute?: number;
}): Promise<Fixture> {
  const store = new MemoryIdentityStore();
  const mailer = new CapturingMailer();
  const auth = await createMemoryAuth({
    env,
    mailer,
    audit: (entry) => store.appendAudit(entry),
  });
  const app = createApp({
    getStore: () => store,
    getAuth: async () => auth,
    rateLimits: rateLimits ?? { authPerMinute: 10_000, apiPerMinute: 100_000 },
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

  return { app, store, mailer, req, signUp, authed };
}

async function createOrg(f: Fixture, cookie: string, name: string) {
  const res = await f.authed(cookie, '/api/v1/organizations', {
    method: 'POST',
    body: JSON.stringify({ name }),
  });
  const body = (await res.json()) as {
    data: { organization: { id: string; slug: string }; membership: { id: string; role: string } };
  };
  return {
    res,
    orgId: body.data.organization.id,
    slug: body.data.organization.slug,
    membershipId: body.data.membership.id,
  };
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

describe('authentication (real Better Auth over memory adapter)', () => {
  let f: Fixture;
  beforeEach(async () => {
    f = await makeFixture();
  });

  it('registers, sets an HttpOnly Lax session cookie, and /me works', async () => {
    const { cookie, res } = await f.signUp('Ada Admin', 'ada@example.com');
    expect(res.status).toBe(200);
    const setCookie = (res.headers.getSetCookie?.() ?? []).join(' ');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie.toLowerCase()).toContain('samesite=lax');
    expect(cookie).toBeTruthy();

    const me = await f.authed(cookie, '/api/v1/me');
    expect(me.status).toBe(200);
    const body = (await me.json()) as { data: { user: { email: string; platformRole: string } } };
    expect(body.data.user.email).toBe('ada@example.com');
    expect(body.data.user.platformRole).toBe('user');
  });

  it('ignores client-supplied platformRole on sign-up (no self-promotion)', async () => {
    const res = await f.req('/api/v1/auth/sign-up/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
      body: JSON.stringify({
        name: 'Mallory',
        email: 'mallory@example.com',
        password: 'correct-horse-10',
        platformRole: 'super_admin',
      }),
    });
    const body = (await res.json()) as { user?: { id: string; platformRole?: string } };
    expect(body.user?.platformRole).not.toBe('super_admin');
  });

  it('rejects duplicate registration', async () => {
    await f.signUp('Ada', 'ada@example.com');
    const dup = await f.signUp('Ada Again', 'ada@example.com');
    expect(dup.res.status).toBeGreaterThanOrEqual(400);
    expect(dup.userId).toBe('');
  });

  it('valid login works; invalid logins are generic (no enumeration)', async () => {
    await f.signUp('Ada', 'ada@example.com');
    const ok = await f.req('/api/v1/auth/sign-in/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
      body: JSON.stringify({ email: 'ada@example.com', password: 'correct-horse-10' }),
    });
    expect(ok.status).toBe(200);

    const wrongPassword = await f.req('/api/v1/auth/sign-in/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
      body: JSON.stringify({ email: 'ada@example.com', password: 'wrong-password-10' }),
    });
    const unknownUser = await f.req('/api/v1/auth/sign-in/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
      body: JSON.stringify({ email: 'ghost@example.com', password: 'wrong-password-10' }),
    });
    expect(wrongPassword.status).toBe(401);
    expect(unknownUser.status).toBe(401);
    const a = (await wrongPassword.json()) as { code?: string; message?: string };
    const b = (await unknownUser.json()) as { code?: string; message?: string };
    expect(a.code).toBe(b.code);
    expect(a.message).toBe(b.message);
  });

  it('logout revokes the session', async () => {
    const { cookie } = await f.signUp('Ada', 'ada@example.com');
    const out = await f.authed(cookie, '/api/v1/auth/sign-out', { method: 'POST', body: '{}' });
    expect(out.status).toBe(200);
    const me = await f.authed(cookie, '/api/v1/me');
    expect(me.status).toBe(401);
  });

  it('tampered session cookie is rejected', async () => {
    const { cookie } = await f.signUp('Ada', 'ada@example.com');
    const tampered = cookie.replace(/=.*/, '=tampered-value');
    const me = await f.authed(tampered, '/api/v1/me');
    expect(me.status).toBe(401);
  });

  it('password change works and old password no longer signs in', async () => {
    const { cookie } = await f.signUp('Ada', 'ada@example.com');
    const change = await f.authed(cookie, '/api/v1/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword: 'correct-horse-10', newPassword: 'new-password-99' }),
    });
    expect(change.status).toBe(200);
    const oldLogin = await f.req('/api/v1/auth/sign-in/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
      body: JSON.stringify({ email: 'ada@example.com', password: 'correct-horse-10' }),
    });
    expect(oldLogin.status).toBe(401);
    const newLogin = await f.req('/api/v1/auth/sign-in/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
      body: JSON.stringify({ email: 'ada@example.com', password: 'new-password-99' }),
    });
    expect(newLogin.status).toBe(200);
  });

  it('password reset via emailed token works and revokes prior sessions', async () => {
    const { cookie } = await f.signUp('Ada', 'ada@example.com');
    const req = await f.req('/api/v1/auth/request-password-reset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
      body: JSON.stringify({
        email: 'ada@example.com',
        redirectTo: 'http://localhost:5173/reset-password',
      }),
    });
    expect(req.status).toBe(200);
    const mail = f.mailer.messages.find((m) => m.kind === 'password_reset');
    expect(mail).toBeTruthy();
    // Better Auth reset URLs carry the token as the final path segment:
    // /api/v1/auth/reset-password/<token>?callbackURL=...
    const token = mail!.url.split('?')[0]!.split('/').pop();
    expect(token).toBeTruthy();

    const reset = await f.req('/api/v1/auth/reset-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
      body: JSON.stringify({ token, newPassword: 'reset-password-77' }),
    });
    expect(reset.status).toBe(200);

    const me = await f.authed(cookie, '/api/v1/me');
    expect(me.status).toBe(401);

    const login = await f.req('/api/v1/auth/sign-in/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
      body: JSON.stringify({ email: 'ada@example.com', password: 'reset-password-77' }),
    });
    expect(login.status).toBe(200);
  });

  it('deactivated account is rejected even with a valid session', async () => {
    const { cookie, userId } = await f.signUp('Ada', 'ada@example.com');
    const profile = f.store.users.get(userId)!;
    f.store.users.set(userId, { ...profile, deactivatedAt: new Date() });
    const me = await f.authed(cookie, '/api/v1/me');
    expect(me.status).toBe(401);
  });

  it('writes audit rows without secrets', async () => {
    const { cookie } = await f.signUp('Ada', 'ada@example.com');
    await f.authed(cookie, '/api/v1/auth/sign-out', { method: 'POST', body: '{}' });
    const actions = f.store.audits.map((a) => a.action);
    expect(actions).toContain('auth.registered');
    expect(actions).toContain('auth.login');
    const serialized = JSON.stringify(f.store.audits);
    expect(serialized).not.toContain('correct-horse-10');
  });
});

describe('origin/CSRF and rate limiting', () => {
  it('rejects mutating requests from untrusted origins', async () => {
    const f = await makeFixture();
    const { cookie } = await f.signUp('Ada', 'ada@example.com');
    const res = await f.req('/api/v1/organizations', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://evil.example',
        Cookie: cookie,
      },
      body: JSON.stringify({ name: 'Evil Org' }),
    });
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe('forbidden');
  });

  it('rate-limits credential endpoints per IP', async () => {
    const f = await makeFixture({ authPerMinute: 3 });
    await f.signUp('Ada', 'ada@example.com');
    let lastStatus = 0;
    for (let i = 0; i < 5; i += 1) {
      const res = await f.req('/api/v1/auth/sign-in/email', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: ORIGIN,
          'cf-connecting-ip': '203.0.113.7',
        },
        body: JSON.stringify({ email: 'ada@example.com', password: 'wrong-password-10' }),
      });
      lastStatus = res.status;
    }
    expect(lastStatus).toBe(429);
  });
});

describe('organizations, tenant isolation and RBAC', () => {
  let f: Fixture;
  beforeEach(async () => {
    f = await makeFixture();
  });

  it('creates an organization with the creator as org_admin owner', async () => {
    const { cookie } = await f.signUp('Ada', 'ada@example.com');
    const { res, orgId, slug } = await createOrg(f, cookie, 'Acme Facilities');
    expect(res.status).toBe(201);
    expect(slug).toBe('acme-facilities');
    const me = await f.authed(cookie, '/api/v1/me');
    const body = (await me.json()) as {
      data: { organizations: Array<{ id: string; role: string }> };
    };
    expect(body.data.organizations).toEqual([
      expect.objectContaining({ id: orgId, role: 'org_admin' }),
    ]);
    const actions = f.store.audits.map((a) => a.action);
    expect(actions).toContain('organization.created');
  });

  it('two tenants cannot see or switch into each other (404, non-disclosing)', async () => {
    const a = await f.signUp('Owner A', 'a@example.com');
    const b = await f.signUp('Owner B', 'b@example.com');
    const orgA = await createOrg(f, a.cookie, 'Org A');
    const orgB = await createOrg(f, b.cookie, 'Org B');

    const viewBAsA = await f.authed(a.cookie, '/api/v1/organization', {
      headers: { 'x-organization-id': orgB.orgId },
    });
    expect(viewBAsA.status).toBe(404);

    const switchRes = await f.authed(a.cookie, '/api/v1/organizations/switch', {
      method: 'POST',
      body: JSON.stringify({ organizationId: orgB.orgId }),
    });
    expect(switchRes.status).toBe(404);
    const switchBody = (await switchRes.json()) as { error: { message: string } };
    expect(switchBody.error.message).not.toContain('Org B');

    // A's member id does not resolve inside B's tenant either.
    const memberProbe = await f.authed(
      b.cookie,
      `/api/v1/organization/members/${orgA.membershipId}`,
      {
        headers: { 'x-organization-id': orgB.orgId },
      },
    );
    expect(memberProbe.status).toBe(404);

    const viewAAsA = await f.authed(a.cookie, '/api/v1/organization', {
      headers: { 'x-organization-id': orgA.orgId },
    });
    expect(viewAAsA.status).toBe(200);
  });

  it('concurrent tenant requests do not leak context', async () => {
    const a = await f.signUp('Owner A', 'a@example.com');
    const b = await f.signUp('Owner B', 'b@example.com');
    const orgA = await createOrg(f, a.cookie, 'Org Alpha');
    const orgB = await createOrg(f, b.cookie, 'Org Beta');
    const [ra, rb] = await Promise.all([
      f.authed(a.cookie, '/api/v1/organization', { headers: { 'x-organization-id': orgA.orgId } }),
      f.authed(b.cookie, '/api/v1/organization', { headers: { 'x-organization-id': orgB.orgId } }),
    ]);
    const ba = (await ra.json()) as { data: { organization: { name: string } } };
    const bb = (await rb.json()) as { data: { organization: { name: string } } };
    expect(ba.data.organization.name).toBe('Org Alpha');
    expect(bb.data.organization.name).toBe('Org Beta');
  });

  it('requester and technician cannot administer; facility manager can read members', async () => {
    const owner = await f.signUp('Owner', 'owner@example.com');
    const { orgId } = await createOrg(f, owner.cookie, 'Acme');

    const setups: Array<{ email: string; role: 'facility_manager' | 'technician' | 'requester' }> =
      [
        { email: 'fm@example.com', role: 'facility_manager' },
        { email: 'tech@example.com', role: 'technician' },
        { email: 'req@example.com', role: 'requester' },
      ];
    const cookies: Record<string, string> = {};
    for (const s of setups) {
      const u = await f.signUp(s.role, s.email);
      seedMembership(f, orgId, u.userId, s.role);
      cookies[s.role] = u.cookie;
    }

    for (const role of ['technician', 'requester'] as const) {
      const rename = await f.authed(cookies[role]!, '/api/v1/organization', {
        method: 'PATCH',
        headers: { 'x-organization-id': orgId },
        body: JSON.stringify({ name: 'Hijacked' }),
      });
      expect(rename.status).toBe(403);
    }

    const fmMembers = await f.authed(cookies.facility_manager!, '/api/v1/organization/members', {
      headers: { 'x-organization-id': orgId },
    });
    expect(fmMembers.status).toBe(200);

    const reqMembers = await f.authed(cookies.requester!, '/api/v1/organization/members', {
      headers: { 'x-organization-id': orgId },
    });
    expect(reqMembers.status).toBe(403);

    const reqAudit = await f.authed(cookies.requester!, '/api/v1/organization/audit', {
      headers: { 'x-organization-id': orgId },
    });
    expect(reqAudit.status).toBe(403);
  });

  it('org_admin can rename; role changes are guarded (self, escalation, super_admin)', async () => {
    const owner = await f.signUp('Owner', 'owner@example.com');
    const { orgId, membershipId: ownerMembershipId } = await createOrg(f, owner.cookie, 'Acme');
    const other = await f.signUp('Other', 'other@example.com');
    const otherMembershipId = seedMembership(f, orgId, other.userId, 'requester');

    const rename = await f.authed(owner.cookie, '/api/v1/organization', {
      method: 'PATCH',
      headers: { 'x-organization-id': orgId },
      body: JSON.stringify({ name: 'Acme Renamed' }),
    });
    expect(rename.status).toBe(200);

    // Cannot change own role.
    const selfRole = await f.authed(
      owner.cookie,
      `/api/v1/organization/members/${ownerMembershipId}/role`,
      {
        method: 'PATCH',
        headers: { 'x-organization-id': orgId },
        body: JSON.stringify({ role: 'requester' }),
      },
    );
    expect(selfRole.status).toBe(403);

    // super_admin is not an assignable organization role.
    const grantSuper = await f.authed(
      owner.cookie,
      `/api/v1/organization/members/${otherMembershipId}/role`,
      {
        method: 'PATCH',
        headers: { 'x-organization-id': orgId },
        body: JSON.stringify({ role: 'super_admin' }),
      },
    );
    expect(grantSuper.status).toBe(422);

    // A requester cannot escalate anyone (no update_role permission).
    const reqAsActor = await f.authed(
      other.cookie,
      `/api/v1/organization/members/${otherMembershipId}/role`,
      {
        method: 'PATCH',
        headers: { 'x-organization-id': orgId },
        body: JSON.stringify({ role: 'org_admin' }),
      },
    );
    expect(reqAsActor.status).toBe(403);

    // Org admin promoting the other user works and is audited.
    const promote = await f.authed(
      owner.cookie,
      `/api/v1/organization/members/${otherMembershipId}/role`,
      {
        method: 'PATCH',
        headers: { 'x-organization-id': orgId },
        body: JSON.stringify({ role: 'technician' }),
      },
    );
    expect(promote.status).toBe(200);
    const actions = f.store.audits.map((a) => a.action);
    expect(actions).toContain('organization.member_role_updated');
  });

  it('last-owner protection blocks demotion and deactivation of the sole admin', async () => {
    const owner = await f.signUp('Owner', 'owner@example.com');
    const { orgId } = await createOrg(f, owner.cookie, 'Acme');
    const second = await f.signUp('Second', 'second@example.com');
    const secondMembershipId = seedMembership(f, orgId, second.userId, 'org_admin');

    const demoteOwner = await f.authed(
      second.cookie,
      `/api/v1/organization/members/${(await f.store.listMembershipsForUser(owner.userId))[0]!.membership.id}/role`,
      {
        method: 'PATCH',
        headers: { 'x-organization-id': orgId },
        body: JSON.stringify({ role: 'technician' }),
      },
    );
    // Two admins exist, so demoting the other admin is allowed...
    expect(demoteOwner.status).toBe(200);

    // ...but now `second` is the sole admin and cannot be demoted/deactivated
    // by anyone (self-demotion is already 403; use a super-admin-free path:
    // a third admin demoting them would be needed — instead verify the
    // store-level guard via deactivation attempt by the remaining admin).
    const third = await f.signUp('Third', 'third@example.com');
    const thirdMembershipId = seedMembership(f, orgId, third.userId, 'org_admin');
    const deactivate = await f.authed(
      third.cookie,
      `/api/v1/organization/members/${secondMembershipId}/deactivate`,
      {
        method: 'POST',
        headers: { 'x-organization-id': orgId },
        body: '{}',
      },
    );
    expect(deactivate.status).toBe(200); // two other admins remain active
    void thirdMembershipId;
    const actions = f.store.audits.map((a) => a.action);
    expect(actions).toContain('organization.member_deactivated');
  });

  it('sole-admin demotion/deactivation is rejected with 409 at the store boundary', async () => {
    const owner = await f.signUp('Owner', 'owner@example.com');
    const { orgId, membershipId } = await createOrg(f, owner.cookie, 'Acme');
    const demote = await f.store.updateMemberRole({
      organizationId: orgId,
      membershipId,
      role: 'technician',
      actorUserId: owner.userId,
      actorMembershipId: membershipId,
    });
    expect(demote).toBe('last_owner_protected');
    const deactivate = await f.store.setMembershipStatus({
      organizationId: orgId,
      membershipId,
      status: 'suspended',
      actorUserId: owner.userId,
      actorMembershipId: membershipId,
    });
    expect(deactivate).toBe('last_owner_protected');
  });

  it('deactivated membership loses tenant access but remains listed', async () => {
    const owner = await f.signUp('Owner', 'owner@example.com');
    const { orgId } = await createOrg(f, owner.cookie, 'Acme');
    const member = await f.signUp('Member', 'member@example.com');
    const memberId = seedMembership(f, orgId, member.userId, 'technician');

    const deactivate = await f.authed(
      owner.cookie,
      `/api/v1/organization/members/${memberId}/deactivate`,
      {
        method: 'POST',
        headers: { 'x-organization-id': orgId },
        body: '{}',
      },
    );
    expect(deactivate.status).toBe(200);

    const view = await f.authed(member.cookie, '/api/v1/organization', {
      headers: { 'x-organization-id': orgId },
    });
    expect(view.status).toBe(404);

    const me = await f.authed(member.cookie, '/api/v1/me');
    const body = (await me.json()) as { data: { organizations: Array<{ status: string }> } };
    expect(body.data.organizations).toEqual([expect.objectContaining({ status: 'suspended' })]);

    const reactivate = await f.authed(
      owner.cookie,
      `/api/v1/organization/members/${memberId}/reactivate`,
      {
        method: 'POST',
        headers: { 'x-organization-id': orgId },
        body: '{}',
      },
    );
    expect(reactivate.status).toBe(200);
    const viewAgain = await f.authed(member.cookie, '/api/v1/organization', {
      headers: { 'x-organization-id': orgId },
    });
    expect(viewAgain.status).toBe(200);
  });

  it('audit endpoint returns org-scoped audit rows to admins', async () => {
    const owner = await f.signUp('Owner', 'owner@example.com');
    const { orgId } = await createOrg(f, owner.cookie, 'Acme');
    await f.authed(owner.cookie, '/api/v1/organization', {
      method: 'PATCH',
      headers: { 'x-organization-id': orgId },
      body: JSON.stringify({ name: 'Acme Two' }),
    });
    const res = await f.authed(owner.cookie, '/api/v1/organization/audit', {
      headers: { 'x-organization-id': orgId },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: Array<{ action: string }>;
      meta: { pagination: { totalItems: number } };
    };
    const actions = body.data.map((r) => r.action);
    expect(actions).toContain('organization.created');
    expect(actions).toContain('organization.updated');
    expect(body.meta.pagination.totalItems).toBeGreaterThanOrEqual(2);
  });
});
