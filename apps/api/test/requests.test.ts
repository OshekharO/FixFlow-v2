import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/index.js';
import { createMemoryAuth } from '../src/services/auth.js';
import { CapturingMailer } from '../src/services/mailer.js';
import { MemoryIdentityStore } from '../src/services/identity/memory-store.js';
import { MemoryRequestsStore } from '../src/services/requests/memory-store.js';
import type { UserProfile } from '../src/services/identity/store.js';
import type { Bindings } from '../src/env.js';

/**
 * Phase 4 requests API security/lifecycle (real Better Auth + memory
 * stores, dashboard-test fixture pattern): tenant + row visibility
 * (404 non-disclosure), lifecycle classification (403 forbidden vs 409
 * conflict), assignment validation, priority gates, internal-comment
 * filtering, terminal immutability, and dashboard counts scoped to
 * visible rows.
 */

const ORIGIN = 'http://localhost:5173';

interface Fixture {
  store: MemoryIdentityStore;
  requestsStore: MemoryRequestsStore;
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
  const requestsStore = new MemoryRequestsStore();
  const auth = await createMemoryAuth({
    env,
    mailer: new CapturingMailer(),
    audit: (entry) => store.appendAudit(entry),
  });
  const app = createApp({
    getStore: () => store,
    getRequestsStore: () => requestsStore,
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

  return { store, requestsStore, env, req, signUp, authed };
}

type Role = 'org_admin' | 'facility_manager' | 'technician' | 'requester';

function seedMembership(
  f: Fixture,
  orgId: string,
  userId: string,
  role: Role,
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

interface OrgWorld {
  orgId: string;
  owner: Awaited<ReturnType<Fixture['signUp']>>;
  ownerMembershipId: string;
  fm: Awaited<ReturnType<Fixture['signUp']>>;
  fmMembershipId: string;
  tech: Awaited<ReturnType<Fixture['signUp']>>;
  techMembershipId: string;
  requester: Awaited<ReturnType<Fixture['signUp']>>;
  requesterMembershipId: string;
  outsider: Awaited<ReturnType<Fixture['signUp']>>;
  outsiderOrgId: string;
}

async function makeOrgWorld(f: Fixture): Promise<OrgWorld> {
  const owner = await f.signUp('Owner', 'owner@example.com');
  const { orgId, membershipId: ownerMembershipId } = await createOrg(f, owner.cookie, 'Acme');
  const fm = await f.signUp('Fran Manager', 'fm@example.com');
  const fmMembershipId = seedMembership(f, orgId, fm.userId, 'facility_manager');
  const tech = await f.signUp('Tom Tech', 'tech@example.com');
  const techMembershipId = seedMembership(f, orgId, tech.userId, 'technician');
  const requester = await f.signUp('Rae Requester', 'requester@example.com');
  const requesterMembershipId = seedMembership(f, orgId, requester.userId, 'requester');
  const outsider = await f.signUp('Olga Outsider', 'outsider@example.com');
  const { orgId: outsiderOrgId } = await createOrg(f, outsider.cookie, 'Other Org');
  return {
    orgId,
    owner,
    ownerMembershipId,
    fm,
    fmMembershipId,
    tech,
    techMembershipId,
    requester,
    requesterMembershipId,
    outsider,
    outsiderOrgId,
  };
}

type RequestBody = {
  data?: {
    id: string;
    number: string;
    title: string;
    status: string;
    priority: string;
    version: number;
    assigneeMembershipId: string | null;
  };
  error?: { code: string; message: string };
};

const orgHeader = (orgId: string) => ({ 'x-organization-id': orgId });

async function createRequest(
  f: Fixture,
  cookie: string,
  orgId: string,
  body: Record<string, unknown>,
) {
  const res = await f.authed(cookie, '/api/v1/requests', {
    method: 'POST',
    headers: orgHeader(orgId),
    body: JSON.stringify(body),
  });
  return { res, body: (await res.json()) as RequestBody };
}

async function transition(
  f: Fixture,
  cookie: string,
  orgId: string,
  requestId: string,
  action: string,
  expectedVersion: number,
) {
  const res = await f.authed(cookie, `/api/v1/requests/${requestId}/transitions`, {
    method: 'POST',
    headers: orgHeader(orgId),
    body: JSON.stringify({ action, expectedVersion }),
  });
  return { res, body: (await res.json()) as RequestBody };
}

async function getRequest(f: Fixture, cookie: string, orgId: string, requestId: string) {
  const res = await f.authed(cookie, `/api/v1/requests/${requestId}`, {
    headers: orgHeader(orgId),
  });
  return { res, body: (await res.json()) as RequestBody };
}

describe('Phase 4 maintenance requests API', () => {
  let f: Awaited<ReturnType<typeof makeFixture>>;
  let w: OrgWorld;

  beforeEach(async () => {
    f = await makeFixture();
    w = await makeOrgWorld(f);
  });

  it('rejects anonymous list and create with 401', async () => {
    const list = await f.req('/api/v1/requests', { headers: { Origin: ORIGIN } });
    expect(list.status).toBe(401);
    const create = await f.req('/api/v1/requests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
      body: JSON.stringify({ title: 'x', description: 'y', category: 'general' }),
    });
    expect(create.status).toBe(401);
  });

  it('requester creates a submitted request; critical priority is manager-gated', async () => {
    const { res, body } = await createRequest(f, w.requester.cookie, w.orgId, {
      title: 'Leaky tap',
      description: 'Kitchen tap drips all night',
      category: 'plumbing',
    });
    expect(res.status).toBe(201);
    expect(body.data?.number).toBe('REQ-000001');
    expect(body.data?.status).toBe('submitted');
    expect(body.data?.priority).toBe('medium');
    expect(body.data?.version).toBe(1);

    const critical = await createRequest(f, w.requester.cookie, w.orgId, {
      title: 'Gas smell',
      description: 'Strong gas smell in basement',
      category: 'safety',
      priority: 'critical',
    });
    expect(critical.res.status).toBe(403);
    expect(critical.body.error?.code).toBe('forbidden');

    const managerCritical = await createRequest(f, w.fm.cookie, w.orgId, {
      title: 'Gas smell',
      description: 'Strong gas smell in basement',
      category: 'safety',
      priority: 'critical',
    });
    expect(managerCritical.res.status).toBe(201);
    expect(managerCritical.body.data?.number).toBe('REQ-000002');
  });

  it('scopes list and detail by row visibility with non-disclosing 404s', async () => {
    const created = await createRequest(f, w.requester.cookie, w.orgId, {
      title: 'Broken lock',
      description: 'Front door lock is jammed',
      category: 'building',
    });
    const id = created.body.data!.id;

    // Technician: not requester/assignee yet -> empty list, 404 detail.
    const techList = await f.authed(w.tech.cookie, '/api/v1/requests', {
      headers: orgHeader(w.orgId),
    });
    const techListBody = (await techList.json()) as { data: { total: number } };
    expect(techListBody.data.total).toBe(0);
    const techDetail = await getRequest(f, w.tech.cookie, w.orgId, id);
    expect(techDetail.res.status).toBe(404);

    // Facility manager sees org-wide.
    const fmDetail = await getRequest(f, w.fm.cookie, w.orgId, id);
    expect(fmDetail.res.status).toBe(200);
    expect(fmDetail.body.data?.title).toBe('Broken lock');

    // Another requester in the same org cannot see it (non-disclosing).
    const second = await f.signUp('Second Requester', 'second@example.com');
    seedMembership(f, w.orgId, second.userId, 'requester');
    const strangerDetail = await getRequest(f, second.cookie, w.orgId, id);
    expect(strangerDetail.res.status).toBe(404);
    const text = JSON.stringify(strangerDetail.body);
    expect(text).not.toContain('REQ-000001');
    expect(text).not.toContain('Broken lock');

    // Cross-tenant: outsider selecting Acme fails at tenant resolution.
    const cross = await getRequest(f, w.outsider.cookie, w.orgId, id);
    expect(cross.res.status).toBe(404);

    // Malformed id is 404, not 400/500.
    const malformed = await getRequest(f, w.fm.cookie, w.orgId, 'not-a-uuid');
    expect(malformed.res.status).toBe(404);
  });

  it('walks the full lifecycle: submit -> review -> assign -> work -> resolve -> verify', async () => {
    const created = await createRequest(f, w.requester.cookie, w.orgId, {
      title: 'No heat',
      description: 'Office heating stopped',
      category: 'hvac',
      priority: 'high',
    });
    const id = created.body.data!.id;

    // Illegal from submitted (authorized actor) -> 409.
    const illegal = await transition(f, w.fm.cookie, w.orgId, id, 'approve', 1);
    expect(illegal.res.status).toBe(409);
    expect(illegal.body.error?.code).toBe('conflict');

    // Unauthorized actor -> 403.
    const unauthorized = await transition(f, w.requester.cookie, w.orgId, id, 'start_review', 1);
    expect(unauthorized.res.status).toBe(403);

    const reviewed = await transition(f, w.fm.cookie, w.orgId, id, 'start_review', 1);
    expect(reviewed.res.status).toBe(200);
    expect(reviewed.body.data?.status).toBe('under_review');
    expect(reviewed.body.data?.version).toBe(2);

    // Stale version -> 409.
    const stale = await transition(f, w.fm.cookie, w.orgId, id, 'approve', 1);
    expect(stale.res.status).toBe(409);

    const approved = await transition(f, w.fm.cookie, w.orgId, id, 'approve', 2);
    expect(approved.body.data?.status).toBe('approved');

    const assignRes = await f.authed(w.fm.cookie, `/api/v1/requests/${id}/assignment`, {
      method: 'POST',
      headers: orgHeader(w.orgId),
      body: JSON.stringify({
        assigneeMembershipId: w.techMembershipId,
        expectedVersion: 3,
      }),
    });
    expect(assignRes.status).toBe(200);
    const assignBody = (await assignRes.json()) as RequestBody;
    expect(assignBody.data?.assigneeMembershipId).toBe(w.techMembershipId);

    // Assigned technician now sees the request and can begin work.
    const techView = await getRequest(f, w.tech.cookie, w.orgId, id);
    expect(techView.res.status).toBe(200);
    const began = await transition(f, w.tech.cookie, w.orgId, id, 'begin_work', 4);
    expect(began.res.status).toBe(200);
    expect(began.body.data?.status).toBe('in_progress');

    // Technician cannot verify (no requests.verify).
    const techVerify = await transition(f, w.tech.cookie, w.orgId, id, 'verify_close', 5);
    expect(techVerify.res.status).toBe(403);

    const resolved = await transition(f, w.tech.cookie, w.orgId, id, 'resolve', 5);
    expect(resolved.body.data?.status).toBe('completed_pending_verification');

    const verified = await transition(f, w.requester.cookie, w.orgId, id, 'verify_close', 6);
    expect(verified.body.data?.status).toBe('verified_closed');

    // Terminal: no edits, no transitions.
    const edit = await f.authed(w.fm.cookie, `/api/v1/requests/${id}`, {
      method: 'PATCH',
      headers: orgHeader(w.orgId),
      body: JSON.stringify({ title: 'Late edit', expectedVersion: 7 }),
    });
    expect(edit.status).toBe(409);
    const lateTransition = await transition(f, w.fm.cookie, w.orgId, id, 'cancel', 7);
    expect(lateTransition.res.status).toBe(409);

    // Activity timeline records the whole story in order.
    const activityRes = await f.authed(w.fm.cookie, `/api/v1/requests/${id}/activity`, {
      headers: orgHeader(w.orgId),
    });
    const activityBody = (await activityRes.json()) as {
      data: Array<{ action: string }>;
    };
    expect(activityBody.data.map((a) => a.action)).toEqual([
      'request.created',
      'request.status_changed',
      'request.status_changed',
      'request.assigned',
      'request.status_changed',
      'request.status_changed',
      'request.status_changed',
    ]);
  });

  it('validates assignment targets and supports unassignment', async () => {
    const created = await createRequest(f, w.requester.cookie, w.orgId, {
      title: 'Paint peeling',
      description: 'Lobby paint is peeling',
      category: 'building',
    });
    const id = created.body.data!.id;

    const ghost = await f.authed(w.fm.cookie, `/api/v1/requests/${id}/assignment`, {
      method: 'POST',
      headers: orgHeader(w.orgId),
      body: JSON.stringify({ assigneeMembershipId: crypto.randomUUID(), expectedVersion: 1 }),
    });
    expect(ghost.status).toBe(422);

    const wrongRole = await f.authed(w.fm.cookie, `/api/v1/requests/${id}/assignment`, {
      method: 'POST',
      headers: orgHeader(w.orgId),
      body: JSON.stringify({
        assigneeMembershipId: w.requesterMembershipId,
        expectedVersion: 1,
      }),
    });
    expect(wrongRole.status).toBe(422);

    // Requester lacks requests.assign entirely.
    const forbidden = await f.authed(w.requester.cookie, `/api/v1/requests/${id}/assignment`, {
      method: 'POST',
      headers: orgHeader(w.orgId),
      body: JSON.stringify({ assigneeMembershipId: w.techMembershipId, expectedVersion: 1 }),
    });
    expect(forbidden.status).toBe(403);

    const assigned = await f.authed(w.fm.cookie, `/api/v1/requests/${id}/assignment`, {
      method: 'POST',
      headers: orgHeader(w.orgId),
      body: JSON.stringify({ assigneeMembershipId: w.techMembershipId, expectedVersion: 1 }),
    });
    expect(assigned.status).toBe(200);

    const unassigned = await f.authed(w.fm.cookie, `/api/v1/requests/${id}/assignment`, {
      method: 'POST',
      headers: orgHeader(w.orgId),
      body: JSON.stringify({ assigneeMembershipId: null, expectedVersion: 2 }),
    });
    const unassignedBody = (await unassigned.json()) as RequestBody;
    expect(unassigned.status).toBe(200);
    expect(unassignedBody.data?.assigneeMembershipId).toBeNull();

    // Technician lost visibility after unassignment.
    const techView = await getRequest(f, w.tech.cookie, w.orgId, id);
    expect(techView.res.status).toBe(404);
  });

  it('gates priority edits and records priority_changed audit', async () => {
    const created = await createRequest(f, w.requester.cookie, w.orgId, {
      title: 'Dripping valve',
      description: 'Valve drips slowly',
      category: 'plumbing',
    });
    const id = created.body.data!.id;

    const toCritical = await f.authed(w.requester.cookie, `/api/v1/requests/${id}`, {
      method: 'PATCH',
      headers: orgHeader(w.orgId),
      body: JSON.stringify({ priority: 'critical', expectedVersion: 1 }),
    });
    expect(toCritical.status).toBe(403);

    const rename = await f.authed(w.requester.cookie, `/api/v1/requests/${id}`, {
      method: 'PATCH',
      headers: orgHeader(w.orgId),
      body: JSON.stringify({ title: 'Dripping valve (updated)', expectedVersion: 1 }),
    });
    expect(rename.status).toBe(200);

    const managerEdit = await f.authed(w.fm.cookie, `/api/v1/requests/${id}`, {
      method: 'PATCH',
      headers: orgHeader(w.orgId),
      body: JSON.stringify({ priority: 'critical', expectedVersion: 2 }),
    });
    expect(managerEdit.status).toBe(200);
    const managerBody = (await managerEdit.json()) as RequestBody;
    expect(managerBody.data?.priority).toBe('critical');

    const activityRes = await f.authed(w.fm.cookie, `/api/v1/requests/${id}/activity`, {
      headers: orgHeader(w.orgId),
    });
    const activityBody = (await activityRes.json()) as { data: Array<{ action: string }> };
    expect(activityBody.data.map((a) => a.action)).toContain('request.priority_changed');
  });

  it('filters internal comments by permission and never audits comment bodies', async () => {
    const created = await createRequest(f, w.requester.cookie, w.orgId, {
      title: 'Intercom broken',
      description: 'Intercom has no sound',
      category: 'electrical',
    });
    const id = created.body.data!.id;

    const publicComment = await f.authed(w.requester.cookie, `/api/v1/requests/${id}/comments`, {
      method: 'POST',
      headers: orgHeader(w.orgId),
      body: JSON.stringify({ body: 'It crackles then goes silent' }),
    });
    expect(publicComment.status).toBe(201);

    const techInternal = await f.authed(w.tech.cookie, `/api/v1/requests/${id}/comments`, {
      method: 'POST',
      headers: orgHeader(w.orgId),
      body: JSON.stringify({ body: 'secret note', visibility: 'internal' }),
    });
    // Technician cannot see the request at all yet -> 404.
    expect(techInternal.status).toBe(404);

    const managerInternal = await f.authed(w.fm.cookie, `/api/v1/requests/${id}/comments`, {
      method: 'POST',
      headers: orgHeader(w.orgId),
      body: JSON.stringify({ body: 'Suspect wiring fault', visibility: 'internal' }),
    });
    expect(managerInternal.status).toBe(201);

    const asRequester = await f.authed(w.requester.cookie, `/api/v1/requests/${id}/comments`, {
      headers: orgHeader(w.orgId),
    });
    const requesterComments = (await asRequester.json()) as {
      data: Array<{ visibility: string; body: string }>;
    };
    expect(requesterComments.data.map((c) => c.visibility)).toEqual(['public']);

    const asManager = await f.authed(w.fm.cookie, `/api/v1/requests/${id}/comments`, {
      headers: orgHeader(w.orgId),
    });
    const managerComments = (await asManager.json()) as {
      data: Array<{ visibility: string }>;
    };
    expect(managerComments.data.map((c) => c.visibility)).toEqual(['public', 'internal']);

    const activityRes = await f.authed(w.fm.cookie, `/api/v1/requests/${id}/activity`, {
      headers: orgHeader(w.orgId),
    });
    const activityText = await activityRes.text();
    expect(activityText).not.toContain('Suspect wiring fault');
    expect(activityText).not.toContain('It crackles');
  });

  it('cancel and reopen follow the matrix for authorized actors', async () => {
    const created = await createRequest(f, w.requester.cookie, w.orgId, {
      title: 'Duplicate ticket',
      description: 'Same leak reported twice',
      category: 'general',
    });
    const id = created.body.data!.id;
    await transition(f, w.fm.cookie, w.orgId, id, 'start_review', 1);
    const rejected = await transition(f, w.fm.cookie, w.orgId, id, 'reject', 2);
    expect(rejected.body.data?.status).toBe('rejected');

    const reopened = await transition(f, w.requester.cookie, w.orgId, id, 'reopen', 3);
    expect(reopened.res.status).toBe(200);
    expect(reopened.body.data?.status).toBe('under_review');

    const cancelled = await transition(f, w.requester.cookie, w.orgId, id, 'cancel', 4);
    expect(cancelled.body.data?.status).toBe('cancelled');
  });

  it('super admin views in an explicit org but cannot mutate requests', async () => {
    const created = await createRequest(f, w.requester.cookie, w.orgId, {
      title: 'Gate stuck',
      description: 'Parking gate sticks halfway',
      category: 'grounds',
    });
    const id = created.body.data!.id;

    const admin = await f.signUp('Platform Admin', 'platform@example.com');
    const profile = f.store.users.get(admin.userId);
    if (profile) profile.platformRole = 'super_admin';

    const view = await getRequest(f, admin.cookie, w.orgId, id);
    expect(view.res.status).toBe(200);

    const mutate = await transition(f, admin.cookie, w.orgId, id, 'start_review', 1);
    expect(mutate.res.status).toBe(403);

    const create = await createRequest(f, admin.cookie, w.orgId, {
      title: 'Platform created',
      description: 'must not happen',
      category: 'general',
    });
    expect(create.res.status).toBe(403);
  });

  it('dashboard counts reflect only visible requests', async () => {
    await createRequest(f, w.requester.cookie, w.orgId, {
      title: 'Mine one',
      description: 'first',
      category: 'general',
    });
    const second = await createRequest(f, w.fm.cookie, w.orgId, {
      title: 'Manager one',
      description: 'second',
      category: 'general',
    });
    await transition(f, w.fm.cookie, w.orgId, second.body.data!.id, 'start_review', 1);

    const fmOverview = await f.authed(w.fm.cookie, '/api/v1/dashboard/overview', {
      headers: orgHeader(w.orgId),
    });
    const fmBody = (await fmOverview.json()) as {
      data: { requestCounts: { open: number; awaitingReview: number } | null };
    };
    expect(fmBody.data.requestCounts).toEqual({
      open: 2,
      awaitingReview: 1,
      inProgress: 0,
      resolved: 0,
    });

    const requesterOverview = await f.authed(w.requester.cookie, '/api/v1/dashboard/overview', {
      headers: orgHeader(w.orgId),
    });
    const requesterBody = (await requesterOverview.json()) as {
      data: { requestCounts: { open: number; awaitingReview: number } | null };
    };
    expect(requesterBody.data.requestCounts).toEqual({
      open: 1,
      awaitingReview: 0,
      inProgress: 0,
      resolved: 0,
    });
  });
});
