import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/index.js';
import { createMemoryAuth } from '../src/services/auth.js';
import { CapturingMailer } from '../src/services/mailer.js';
import { MemoryIdentityStore } from '../src/services/identity/memory-store.js';
import { MemoryRequestsStore } from '../src/services/requests/memory-store.js';
import { MemoryWorkOrdersStore } from '../src/services/work-orders/memory-store.js';
import type { UserProfile } from '../src/services/identity/store.js';
import type { Bindings } from '../src/env.js';

/**
 * Phase 5 work-order API (real Better Auth + memory stores, Phase 4
 * fixture pattern): conversion (exactly one, idempotent retry),
 * row visibility (404 non-disclosure), assignment validation,
 * execution/completion/verification with separation of duties,
 * comments, technician directory, and dashboard counts.
 */

const ORIGIN = 'http://localhost:5173';

interface Fixture {
  store: MemoryIdentityStore;
  requestsStore: MemoryRequestsStore;
  workOrdersStore: MemoryWorkOrdersStore;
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
  const workOrdersStore = new MemoryWorkOrdersStore(requestsStore);
  const auth = await createMemoryAuth({
    env,
    mailer: new CapturingMailer(),
    audit: (entry) => store.appendAudit(entry),
  });
  const app = createApp({
    getStore: () => store,
    getRequestsStore: () => requestsStore,
    getWorkOrdersStore: () => workOrdersStore,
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

  return { store, requestsStore, workOrdersStore, env, req, signUp, authed };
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

type WoBody = {
  data?: {
    id: string;
    number: string;
    title: string;
    description: string;
    status: string;
    version: number;
    assigneeMembershipId: string | null;
    assigneeName: string | null;
    completionSummary: string | null;
    requestId: string;
    requestNumber: string;
  };
  error?: { code: string; message: string };
};

const orgHeader = (orgId: string) => ({ 'x-organization-id': orgId });

async function postJson(
  f: Fixture,
  cookie: string,
  orgId: string,
  path: string,
  body: Record<string, unknown>,
) {
  const res = await f.authed(cookie, path, {
    method: 'POST',
    headers: orgHeader(orgId),
    body: JSON.stringify(body),
  });
  return { res, body: (await res.json()) as WoBody };
}

async function getJson(f: Fixture, cookie: string, orgId: string, path: string) {
  const res = await f.authed(cookie, path, { headers: orgHeader(orgId) });
  return { res, body: (await res.json()) as WoBody };
}

/** Requester creates (v1) -> fm start_review (v2) -> fm approve (v3). */
async function approvedRequest(f: Fixture, w: OrgWorld) {
  const created = await postJson(f, w.requester.cookie, w.orgId, '/api/v1/requests', {
    title: 'Broken heater',
    description: 'Office heater stopped working',
    category: 'hvac',
  });
  const id = created.body.data!.id;
  await postJson(f, w.fm.cookie, w.orgId, `/api/v1/requests/${id}/transitions`, {
    action: 'start_review',
    expectedVersion: 1,
  });
  const approved = await postJson(f, w.fm.cookie, w.orgId, `/api/v1/requests/${id}/transitions`, {
    action: 'approve',
    expectedVersion: 2,
  });
  return { id, version: approved.body.data!.version };
}

async function convert(
  f: Fixture,
  cookie: string,
  w: OrgWorld,
  requestId: string,
  expectedVersion: number,
  extra: Record<string, unknown> = {},
) {
  return postJson(f, cookie, w.orgId, `/api/v1/requests/${requestId}/work-order`, {
    expectedVersion,
    ...extra,
  });
}

async function assignWo(
  f: Fixture,
  cookie: string,
  w: OrgWorld,
  woId: string,
  assigneeMembershipId: string | null,
  expectedVersion: number,
) {
  return postJson(f, cookie, w.orgId, `/api/v1/work-orders/${woId}/assignment`, {
    assigneeMembershipId,
    expectedVersion,
  });
}

async function woTransition(
  f: Fixture,
  cookie: string,
  w: OrgWorld,
  woId: string,
  action: string,
  expectedVersion: number,
  extra: Record<string, unknown> = {},
) {
  return postJson(f, cookie, w.orgId, `/api/v1/work-orders/${woId}/transitions`, {
    action,
    expectedVersion,
    ...extra,
  });
}

describe('Phase 5 work orders API', () => {
  let f: Awaited<ReturnType<typeof makeFixture>>;
  let w: OrgWorld;

  beforeEach(async () => {
    f = await makeFixture();
    w = await makeOrgWorld(f);
  });

  it('rejects anonymous access with 401', async () => {
    const list = await f.req('/api/v1/work-orders', { headers: { Origin: ORIGIN } });
    expect(list.status).toBe(401);
    const technicians = await f.req('/api/v1/technicians', { headers: { Origin: ORIGIN } });
    expect(technicians.status).toBe(401);
  });

  it('converts an approved request exactly once; retry returns the existing work order', async () => {
    const { id } = await approvedRequest(f, w);

    // Stale version -> 409.
    const stale = await convert(f, w.fm.cookie, w, id, 1);
    expect(stale.res.status).toBe(409);
    expect(stale.body.error?.code).toBe('conflict');

    // Requester lacks work_orders.convert -> 403.
    const forbidden = await convert(f, w.requester.cookie, w, id, 3);
    expect(forbidden.res.status).toBe(403);

    const converted = await convert(f, w.fm.cookie, w, id, 3, {
      instructions: 'Replace the igniter and test heat output',
    });
    expect(converted.res.status).toBe(201);
    expect(converted.body.data?.number).toBe('WO-000001');
    expect(converted.body.data?.status).toBe('open');
    expect(converted.body.data?.version).toBe(1);
    expect(converted.body.data?.description).toBe('Replace the igniter and test heat output');
    expect(converted.body.data?.requestNumber).toBe('REQ-000001');

    // Source request now points at the work order.
    const requestView = await getJson(f, w.fm.cookie, w.orgId, `/api/v1/requests/${id}`);
    const requestData = requestView.body as unknown as {
      data?: { status: string; workOrderId: string | null };
    };
    expect(requestData.data?.status).toBe('work_order_created');
    expect(requestData.data?.workOrderId).toBe(converted.body.data!.id);

    // Idempotent retry: 200 with the same work order, still exactly one.
    const retry = await convert(f, w.fm.cookie, w, id, 3);
    expect(retry.res.status).toBe(200);
    expect(retry.body.data?.id).toBe(converted.body.data!.id);
    expect(f.workOrdersStore.workOrders.size).toBe(1);

    // Request audit gained request.converted; work-order activity starts with created.
    const reqActivity = await getJson(f, w.fm.cookie, w.orgId, `/api/v1/requests/${id}/activity`);
    const reqActions = (
      reqActivity.body as unknown as { data: Array<{ action: string }> }
    ).data.map((a) => a.action);
    expect(reqActions).toContain('request.converted');
    const woActivity = await getJson(
      f,
      w.fm.cookie,
      w.orgId,
      `/api/v1/work-orders/${converted.body.data!.id}/activity`,
    );
    const woActions = (woActivity.body as unknown as { data: Array<{ action: string }> }).data.map(
      (a) => a.action,
    );
    expect(woActions).toEqual(['work_order.created']);
  });

  it('concurrent conversions produce exactly one work order (201 + 200)', async () => {
    const { id } = await approvedRequest(f, w);
    const [a, b] = await Promise.all([
      convert(f, w.fm.cookie, w, id, 3),
      convert(f, w.owner.cookie, w, id, 3),
    ]);
    expect([a.res.status, b.res.status].sort()).toEqual([200, 201]);
    expect(a.body.data?.id).toBe(b.body.data?.id);
    expect(f.workOrdersStore.workOrders.size).toBe(1);
  });

  it('refuses conversion from non-approved statuses with 409', async () => {
    const created = await postJson(f, w.requester.cookie, w.orgId, '/api/v1/requests', {
      title: 'Draft-ish ticket',
      description: 'Not reviewed yet',
      category: 'general',
    });
    const res = await convert(f, w.fm.cookie, w, created.body.data!.id, 1);
    expect(res.res.status).toBe(409);
    expect(f.workOrdersStore.workOrders.size).toBe(0);
  });

  it('scopes visibility: assignee/requester/managers only, non-disclosing 404s', async () => {
    const { id } = await approvedRequest(f, w);
    const converted = await convert(f, w.fm.cookie, w, id, 3);
    const woId = converted.body.data!.id;

    // Unassigned technician: empty list, 404 detail.
    const techList = await getJson(f, w.tech.cookie, w.orgId, '/api/v1/work-orders');
    expect((techList.body as unknown as { data: { total: number } }).data.total).toBe(0);
    const techDetail = await getJson(f, w.tech.cookie, w.orgId, `/api/v1/work-orders/${woId}`);
    expect(techDetail.res.status).toBe(404);

    // Source requester sees it.
    const requesterDetail = await getJson(
      f,
      w.requester.cookie,
      w.orgId,
      `/api/v1/work-orders/${woId}`,
    );
    expect(requesterDetail.res.status).toBe(200);

    // Another requester in the same org: 404 without disclosing identifiers.
    const second = await f.signUp('Second Requester', 'second@example.com');
    seedMembership(f, w.orgId, second.userId, 'requester');
    const stranger = await getJson(f, second.cookie, w.orgId, `/api/v1/work-orders/${woId}`);
    expect(stranger.res.status).toBe(404);
    const text = JSON.stringify(stranger.body);
    expect(text).not.toContain('WO-000001');
    expect(text).not.toContain('Broken heater');

    // Cross-tenant selection fails at tenant resolution.
    const cross = await getJson(f, w.outsider.cookie, w.orgId, `/api/v1/work-orders/${woId}`);
    expect(cross.res.status).toBe(404);

    // Malformed id is 404.
    const malformed = await getJson(f, w.fm.cookie, w.orgId, '/api/v1/work-orders/not-a-uuid');
    expect(malformed.res.status).toBe(404);
  });

  it('validates assignment targets, supports unassignment, and locks assignment in progress', async () => {
    const { id } = await approvedRequest(f, w);
    const converted = await convert(f, w.fm.cookie, w, id, 3);
    const woId = converted.body.data!.id;

    const ghost = await assignWo(f, w.fm.cookie, w, woId, crypto.randomUUID(), 1);
    expect(ghost.res.status).toBe(422);

    const wrongRole = await assignWo(f, w.fm.cookie, w, woId, w.requesterMembershipId, 1);
    expect(wrongRole.res.status).toBe(422);

    const suspendedTech = await f.signUp('Sue Suspended', 'suspended@example.com');
    const suspendedId = seedMembership(f, w.orgId, suspendedTech.userId, 'technician', 'suspended');
    const suspended = await assignWo(f, w.fm.cookie, w, woId, suspendedId, 1);
    expect(suspended.res.status).toBe(422);

    const forbidden = await assignWo(f, w.requester.cookie, w, woId, w.techMembershipId, 1);
    expect(forbidden.res.status).toBe(403);

    const assigned = await assignWo(f, w.fm.cookie, w, woId, w.techMembershipId, 1);
    expect(assigned.res.status).toBe(200);
    expect(assigned.body.data?.status).toBe('assigned');
    expect(assigned.body.data?.assigneeMembershipId).toBe(w.techMembershipId);
    expect(assigned.body.data?.version).toBe(2);

    // Stale version -> 409.
    const stale = await assignWo(f, w.fm.cookie, w, woId, null, 1);
    expect(stale.res.status).toBe(409);

    const unassigned = await assignWo(f, w.fm.cookie, w, woId, null, 2);
    expect(unassigned.res.status).toBe(200);
    expect(unassigned.body.data?.status).toBe('open');
    expect(unassigned.body.data?.assigneeMembershipId).toBeNull();

    // Reassign, start work, then assignment is locked (409).
    await assignWo(f, w.fm.cookie, w, woId, w.techMembershipId, 3);
    const started = await woTransition(f, w.tech.cookie, w, woId, 'start_work', 4);
    expect(started.res.status).toBe(200);
    expect(started.body.data?.status).toBe('in_progress');
    const locked = await assignWo(f, w.fm.cookie, w, woId, w.fmMembershipId, 5);
    expect(locked.res.status).toBe(409);
  });

  it('walks execution: start -> hold -> resume -> complete -> reject (reason) -> resubmit -> verify', async () => {
    const { id } = await approvedRequest(f, w);
    const converted = await convert(f, w.fm.cookie, w, id, 3);
    const woId = converted.body.data!.id;
    await assignWo(f, w.fm.cookie, w, woId, w.techMembershipId, 1);
    await woTransition(f, w.tech.cookie, w, woId, 'start_work', 2);

    const held = await woTransition(f, w.tech.cookie, w, woId, 'hold', 3);
    expect(held.body.data?.status).toBe('on_hold');
    const resumed = await woTransition(f, w.tech.cookie, w, woId, 'resume', 4);
    expect(resumed.body.data?.status).toBe('in_progress');

    // Completion from the assignee -> pending verification.
    const completion = await postJson(
      f,
      w.tech.cookie,
      w.orgId,
      `/api/v1/work-orders/${woId}/completion`,
      { summary: 'Replaced igniter; heat restored and tested', expectedVersion: 5 },
    );
    expect(completion.res.status).toBe(200);
    expect(completion.body.data?.status).toBe('completed_pending_verification');
    expect(completion.body.data?.completionSummary).toBe(
      'Replaced igniter; heat restored and tested',
    );

    // Assignee cannot verify their own completion.
    const selfVerify = await woTransition(f, w.tech.cookie, w, woId, 'verify_close', 6);
    expect(selfVerify.res.status).toBe(403);

    // Rejection requires a reason.
    const noReason = await woTransition(f, w.fm.cookie, w, woId, 'reject_verification', 6);
    expect(noReason.res.status).toBe(422);

    const rejected = await woTransition(f, w.fm.cookie, w, woId, 'reject_verification', 6, {
      reason: 'Heat cycles off after two minutes',
    });
    expect(rejected.res.status).toBe(200);
    expect(rejected.body.data?.status).toBe('in_progress');

    // Completion history preserves the rejected submission with its reason.
    const completionsRes = await getJson(
      f,
      w.fm.cookie,
      w.orgId,
      `/api/v1/work-orders/${woId}/completion`,
    );
    const completions = (
      completionsRes.body as unknown as {
        data: Array<{
          summary: string;
          reviewOutcome: string | null;
          rejectionReason: string | null;
        }>;
      }
    ).data;
    expect(completions).toHaveLength(1);
    expect(completions[0]?.reviewOutcome).toBe('rejected');
    expect(completions[0]?.rejectionReason).toBe('Heat cycles off after two minutes');

    // Resubmit appends a new row; manager verifies and closes.
    const resubmitted = await postJson(
      f,
      w.tech.cookie,
      w.orgId,
      `/api/v1/work-orders/${woId}/completion`,
      { summary: 'Fixed short-cycle fault; ran 20 minutes stable', expectedVersion: 7 },
    );
    expect(resubmitted.body.data?.status).toBe('completed_pending_verification');
    const verified = await woTransition(f, w.fm.cookie, w, woId, 'verify_close', 8);
    expect(verified.res.status).toBe(200);
    expect(verified.body.data?.status).toBe('verified_closed');

    // Terminal: no further transitions or assignments.
    const late = await woTransition(f, w.fm.cookie, w, woId, 'cancel', 9);
    expect(late.res.status).toBe(409);
    const lateAssign = await assignWo(f, w.fm.cookie, w, woId, w.techMembershipId, 9);
    expect(lateAssign.res.status).toBe(409);

    // Activity tells the story and never leaks completion summary text.
    const activityRes = await getJson(
      f,
      w.fm.cookie,
      w.orgId,
      `/api/v1/work-orders/${woId}/activity`,
    );
    const actions = (activityRes.body as unknown as { data: Array<{ action: string }> }).data.map(
      (a) => a.action,
    );
    expect(actions).toEqual([
      'work_order.created',
      'work_order.assigned',
      'work_order.status_changed',
      'work_order.status_changed',
      'work_order.status_changed',
      'work_order.completion_submitted',
      'work_order.completion_rejected',
      'work_order.completion_submitted',
      'work_order.completion_verified',
    ]);
    const activityText = JSON.stringify(activityRes.body);
    expect(activityText).not.toContain('Replaced igniter');
    expect(activityText).not.toContain('short-cycle fault');
  });

  it('enforces separation of duties even when the assignee holds verify permission', async () => {
    const { id } = await approvedRequest(f, w);
    const converted = await convert(f, w.fm.cookie, w, id, 3);
    const woId = converted.body.data!.id;

    // Facility managers are assignable and hold work_orders.verify.
    await assignWo(f, w.fm.cookie, w, woId, w.fmMembershipId, 1);
    await woTransition(f, w.fm.cookie, w, woId, 'start_work', 2);
    await postJson(f, w.fm.cookie, w.orgId, `/api/v1/work-orders/${woId}/completion`, {
      summary: 'Manager did the job',
      expectedVersion: 3,
    });

    const selfVerify = await woTransition(f, w.fm.cookie, w, woId, 'verify_close', 4);
    expect(selfVerify.res.status).toBe(403);

    const ownerVerify = await woTransition(f, w.owner.cookie, w, woId, 'verify_close', 4);
    expect(ownerVerify.res.status).toBe(200);
    expect(ownerVerify.body.data?.status).toBe('verified_closed');
  });

  it('guards completion submission by permission and status', async () => {
    const { id } = await approvedRequest(f, w);
    const converted = await convert(f, w.fm.cookie, w, id, 3);
    const woId = converted.body.data!.id;
    await assignWo(f, w.fm.cookie, w, woId, w.techMembershipId, 1);

    // Not yet in progress -> 409 for the assignee.
    const early = await postJson(
      f,
      w.tech.cookie,
      w.orgId,
      `/api/v1/work-orders/${woId}/completion`,
      {
        summary: 'Too soon',
        expectedVersion: 2,
      },
    );
    expect(early.res.status).toBe(409);

    await woTransition(f, w.tech.cookie, w, woId, 'start_work', 2);

    // Requester lacks work_orders.complete -> 403.
    const byRequester = await postJson(
      f,
      w.requester.cookie,
      w.orgId,
      `/api/v1/work-orders/${woId}/completion`,
      { summary: 'Requester should not complete', expectedVersion: 3 },
    );
    expect(byRequester.res.status).toBe(403);
  });

  it('filters internal comments and never audits comment bodies', async () => {
    const { id } = await approvedRequest(f, w);
    const converted = await convert(f, w.fm.cookie, w, id, 3);
    const woId = converted.body.data!.id;
    await assignWo(f, w.fm.cookie, w, woId, w.techMembershipId, 1);

    const publicComment = await postJson(
      f,
      w.tech.cookie,
      w.orgId,
      `/api/v1/work-orders/${woId}/comments`,
      { body: 'Parts arrive Tuesday' },
    );
    expect(publicComment.res.status).toBe(201);

    const techInternal = await postJson(
      f,
      w.tech.cookie,
      w.orgId,
      `/api/v1/work-orders/${woId}/comments`,
      { body: 'internal diagnosis secret', visibility: 'internal' },
    );
    expect(techInternal.res.status).toBe(403);

    const managerInternal = await postJson(
      f,
      w.fm.cookie,
      w.orgId,
      `/api/v1/work-orders/${woId}/comments`,
      { body: 'Vendor prices differ', visibility: 'internal' },
    );
    expect(managerInternal.res.status).toBe(201);

    const asRequester = await getJson(
      f,
      w.requester.cookie,
      w.orgId,
      `/api/v1/work-orders/${woId}/comments`,
    );
    const requesterVis = (
      asRequester.body as unknown as { data: Array<{ visibility: string }> }
    ).data.map((c) => c.visibility);
    expect(requesterVis).toEqual(['public']);

    const asManager = await getJson(
      f,
      w.fm.cookie,
      w.orgId,
      `/api/v1/work-orders/${woId}/comments`,
    );
    const managerVis = (
      asManager.body as unknown as { data: Array<{ visibility: string }> }
    ).data.map((c) => c.visibility);
    expect(managerVis).toEqual(['public', 'internal']);

    const activityRes = await getJson(
      f,
      w.fm.cookie,
      w.orgId,
      `/api/v1/work-orders/${woId}/activity`,
    );
    const activityText = JSON.stringify(activityRes.body);
    expect(activityText).not.toContain('Parts arrive');
    expect(activityText).not.toContain('Vendor prices');
  });

  it('derives the technician directory from memberships with live workload counts', async () => {
    const { id } = await approvedRequest(f, w);
    const converted = await convert(f, w.fm.cookie, w, id, 3);
    const woId = converted.body.data!.id;
    await assignWo(f, w.fm.cookie, w, woId, w.techMembershipId, 1);

    const suspendedTech = await f.signUp('Sue Suspended', 'suspended@example.com');
    const suspendedId = seedMembership(f, w.orgId, suspendedTech.userId, 'technician', 'suspended');

    const res = await getJson(f, w.fm.cookie, w.orgId, '/api/v1/technicians');
    expect(res.res.status).toBe(200);
    const items = (
      res.body as unknown as {
        data: {
          items: Array<{
            membershipId: string;
            name: string | null;
            role: string;
            eligible: boolean;
            activeWorkOrders: number;
          }>;
        };
      }
    ).data.items;
    const tech = items.find((i) => i.membershipId === w.techMembershipId);
    expect(tech?.name).toBe('Tom Tech');
    expect(tech?.eligible).toBe(true);
    expect(tech?.activeWorkOrders).toBe(1);
    const suspended = items.find((i) => i.membershipId === suspendedId);
    expect(suspended?.eligible).toBe(false);
    expect(suspended?.activeWorkOrders).toBe(0);
    // Non-technician roles are not listed.
    expect(items.some((i) => i.membershipId === w.requesterMembershipId)).toBe(false);

    // Technician role lacks technicians.view -> 403.
    const techView = await getJson(f, w.tech.cookie, w.orgId, '/api/v1/technicians');
    expect(techView.res.status).toBe(403);
  });

  it('dashboard work-order counts reflect only visible work orders', async () => {
    const { id } = await approvedRequest(f, w);
    const converted = await convert(f, w.fm.cookie, w, id, 3);
    const woId = converted.body.data!.id;
    await assignWo(f, w.fm.cookie, w, woId, w.techMembershipId, 1);

    const fmOverview = await getJson(f, w.fm.cookie, w.orgId, '/api/v1/dashboard/overview');
    const fmCounts = (
      fmOverview.body as unknown as {
        data: { workOrderCounts: Record<string, number> | null };
      }
    ).data.workOrderCounts;
    expect(fmCounts).toEqual({
      open: 1,
      inProgress: 0,
      onHold: 0,
      pendingVerification: 0,
      unassigned: 0,
      mine: 0,
    });

    const techOverview = await getJson(f, w.tech.cookie, w.orgId, '/api/v1/dashboard/overview');
    const techCounts = (
      techOverview.body as unknown as {
        data: { workOrderCounts: Record<string, number> | null };
      }
    ).data.workOrderCounts;
    expect(techCounts?.open).toBe(1);
    expect(techCounts?.mine).toBe(1);
  });
});
