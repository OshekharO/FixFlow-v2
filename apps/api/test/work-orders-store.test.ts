import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { describe, expect, it } from 'vitest';
import { organizationMemberships, user, type FixFlowDb } from '@fixflow/db';
import { createDrizzleIdentityStore } from '../src/services/identity/store.js';
import { createDrizzleRequestsStore, type RequestActor } from '../src/services/requests/store.js';
import {
  createDrizzleWorkOrdersStore,
  type WorkOrderActor,
} from '../src/services/work-orders/store.js';

/**
 * Real-Postgres proof for the Phase 5 Drizzle work-orders store:
 * migrations 0000-0003 on embedded PostgreSQL (PGlite), atomic
 * conversion (request transition + WO counter + two audit rows) with
 * rollback on FK failure, exactly-one conversion under concurrency,
 * version-guarded assignment/transitions/completions, comment
 * visibility, scoped counts and technician workload. Does NOT prove
 * Neon connectivity (sandbox DNS) — see docs/IMPLEMENTATION_STATUS.md.
 */

const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '../../../packages/db/drizzle');

async function makePg() {
  const client = new PGlite();
  const files = readdirSync(drizzleDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  for (const file of files) {
    await client.exec(readFileSync(join(drizzleDir, file), 'utf8'));
  }
  const db = drizzle(client);
  const identity = createDrizzleIdentityStore(db as unknown as FixFlowDb);
  const requests = createDrizzleRequestsStore(db as unknown as FixFlowDb);
  const workOrders = createDrizzleWorkOrdersStore(db as unknown as FixFlowDb);
  return { db, identity, requests, workOrders };
}

type Db = ReturnType<typeof drizzle>;

async function seedUser(db: Db, id: string, email: string) {
  await db.insert(user).values({
    id,
    name: email.split('@')[0]!,
    email,
    emailVerified: true,
  });
}

async function seedMember(
  db: Db,
  organizationId: string,
  userId: string,
  role: 'technician' | 'requester',
) {
  const id = crypto.randomUUID();
  await db.insert(organizationMemberships).values({
    id,
    organizationId,
    userId,
    role,
    status: 'active',
  });
  return id;
}

function actor(userId: string, membershipId: string | null): WorkOrderActor {
  return { userId, membershipId, name: null, ipAddress: null };
}

function reqActor(userId: string, membershipId: string | null): RequestActor {
  return { userId, membershipId, name: null, ipAddress: null };
}

async function seedOrg(pg: Awaited<ReturnType<typeof makePg>>, slug: string) {
  const ownerId = crypto.randomUUID();
  await seedUser(pg.db as never, ownerId, `${slug}@example.com`);
  const org = await pg.identity.createOrganizationWithOwner({
    organizationId: crypto.randomUUID(),
    name: slug,
    slug,
    userId: ownerId,
  });
  return { ownerId, orgId: org.organization.id, ownerMember: org.membership.id };
}

/** Creates a request and walks it to approved (version 3). */
async function approvedRequest(
  pg: Awaited<ReturnType<typeof makePg>>,
  orgId: string,
  ownerId: string,
  ownerMember: string,
  title = 'Broken heater',
) {
  const created = await pg.requests.createRequest({
    id: crypto.randomUUID(),
    organizationId: orgId,
    requesterMembershipId: ownerMember,
    requesterName: null,
    title,
    description: 'Heater stopped',
    category: 'hvac',
    priority: 'high',
    actor: reqActor(ownerId, ownerMember),
  });
  await pg.requests.applyTransition({
    organizationId: orgId,
    requestId: created.id,
    action: 'start_review',
    fromStatus: 'submitted',
    toStatus: 'under_review',
    expectedVersion: 1,
    actor: reqActor(ownerId, ownerMember),
  });
  const approved = await pg.requests.applyTransition({
    organizationId: orgId,
    requestId: created.id,
    action: 'approve',
    fromStatus: 'under_review',
    toStatus: 'approved',
    expectedVersion: 2,
    actor: reqActor(ownerId, ownerMember),
  });
  if (approved.result !== 'updated') throw new Error('approve failed');
  return { request: approved.request, version: approved.request.version };
}

function convertArgs(
  orgId: string,
  snapshot: {
    id: string;
    title: string;
    description: string;
    category: never;
    priority: never;
    requesterMembershipId: string;
    number: string;
    version: number;
  },
  actorUserId: string,
  actorMembershipId: string | null,
) {
  return {
    workOrderId: crypto.randomUUID(),
    organizationId: orgId,
    requestId: snapshot.id,
    expectedVersion: snapshot.version,
    requestSnapshot: {
      title: snapshot.title,
      description: snapshot.description,
      category: snapshot.category,
      priority: snapshot.priority,
      requesterMembershipId: snapshot.requesterMembershipId,
      number: snapshot.number,
    },
    actor: actor(actorUserId, actorMembershipId),
  };
}

describe('Drizzle work-orders store on embedded Postgres (PGlite)', () => {
  it('converts atomically: request transition + WO-000001 + both audit rows; retry is already_converted', async () => {
    const pg = await makePg();
    const { ownerId, orgId, ownerMember } = await seedOrg(pg, 'acme');
    const { request } = await approvedRequest(pg, orgId, ownerId, ownerMember);

    // Ineligible: a merely submitted request.
    const draft = await pg.requests.createRequest({
      id: crypto.randomUUID(),
      organizationId: orgId,
      requesterMembershipId: ownerMember,
      requesterName: null,
      title: 'Pending',
      description: 'not approved',
      category: 'general',
      priority: 'low',
      actor: reqActor(ownerId, ownerMember),
    });
    const ineligible = await pg.workOrders.convertRequest(
      convertArgs(orgId, draft as never, ownerId, ownerMember),
    );
    expect(ineligible.result).toBe('ineligible');

    const converted = await pg.workOrders.convertRequest(
      convertArgs(orgId, request as never, ownerId, ownerMember),
    );
    expect(converted.result).toBe('converted');
    if (converted.result !== 'converted') return;
    expect(converted.workOrder.number).toBe('WO-000001');
    expect(converted.workOrder.status).toBe('open');
    expect(converted.workOrder.version).toBe(1);
    expect(converted.workOrder.requestNumber).toBe('REQ-000001');
    expect(converted.workOrder.requesterName).toBe('acme');

    // Request moved to work_order_created and points at the work order.
    const after = await pg.requests.getRequest(orgId, request.id);
    expect(after?.status).toBe('work_order_created');
    expect(after?.workOrderId).toBe(converted.workOrder.id);

    // Retry (even with a stale version) returns the existing work order.
    const retry = await pg.workOrders.convertRequest(
      convertArgs(orgId, request as never, ownerId, ownerMember),
    );
    expect(retry.result).toBe('already_converted');
    if (retry.result === 'already_converted') {
      expect(retry.workOrder.id).toBe(converted.workOrder.id);
    }

    // Both audit rows landed atomically.
    const reqActivity = await pg.requests.listActivity(orgId, request.id);
    expect(reqActivity.map((a) => a.action)).toContain('request.converted');
    const woActivity = await pg.workOrders.listActivity(orgId, converted.workOrder.id);
    expect(woActivity.map((a) => a.action)).toEqual(['work_order.created']);

    // Cross-tenant conversion is not_found.
    const other = await seedOrg(pg, 'beta');
    const cross = await pg.workOrders.convertRequest(
      convertArgs(other.orgId, request as never, ownerId, ownerMember),
    );
    expect(cross.result).toBe('not_found');
  });

  it('rolls back request transition and WO counter on FK failure (ghost creator)', async () => {
    const pg = await makePg();
    const { ownerId, orgId, ownerMember } = await seedOrg(pg, 'acme');
    const { request } = await approvedRequest(pg, orgId, ownerId, ownerMember);

    await expect(
      pg.workOrders.convertRequest(
        convertArgs(orgId, request as never, ownerId, crypto.randomUUID()),
      ),
    ).rejects.toThrow();

    // Request untouched, still approved at version 3.
    const after = await pg.requests.getRequest(orgId, request.id);
    expect(after?.status).toBe('approved');
    expect(after?.version).toBe(3);
    expect(after?.workOrderId).toBeNull();

    // Counter rolled back: the next successful conversion takes WO-000001.
    const converted = await pg.workOrders.convertRequest(
      convertArgs(orgId, request as never, ownerId, ownerMember),
    );
    expect(converted.result).toBe('converted');
    if (converted.result === 'converted') {
      expect(converted.workOrder.number).toBe('WO-000001');
    }
  });

  it('concurrent conversions on real Postgres produce exactly one work order', async () => {
    const pg = await makePg();
    const { ownerId, orgId, ownerMember } = await seedOrg(pg, 'acme');
    const { request } = await approvedRequest(pg, orgId, ownerId, ownerMember);

    const [a, b] = await Promise.all([
      pg.workOrders.convertRequest(convertArgs(orgId, request as never, ownerId, ownerMember)),
      pg.workOrders.convertRequest(convertArgs(orgId, request as never, ownerId, ownerMember)),
    ]);
    const results = [a.result, b.result].sort();
    expect(results).toEqual(['already_converted', 'converted']);
    const list = await pg.workOrders.listWorkOrders({
      organizationId: orgId,
      scope: { orgWide: true, membershipId: ownerMember },
      filters: {},
      limit: 20,
      offset: 0,
    });
    expect(list.total).toBe(1);
  });

  it('enforces versions across assignment, execution, completion, rejection, and verification', async () => {
    const pg = await makePg();
    const { ownerId, orgId, ownerMember } = await seedOrg(pg, 'acme');
    const techUserId = crypto.randomUUID();
    await seedUser(pg.db as never, techUserId, 'tech@example.com');
    const techMember = await seedMember(pg.db as never, orgId, techUserId, 'technician');
    const { request } = await approvedRequest(pg, orgId, ownerId, ownerMember);
    const converted = await pg.workOrders.convertRequest(
      convertArgs(orgId, request as never, ownerId, ownerMember),
    );
    if (converted.result !== 'converted') throw new Error('conversion failed');
    const woId = converted.workOrder.id;

    const staleAssign = await pg.workOrders.assignWorkOrder({
      organizationId: orgId,
      workOrderId: woId,
      assigneeMembershipId: techMember,
      assigneeName: 'tech',
      expectedVersion: 99,
      actor: actor(ownerId, ownerMember),
    });
    expect(staleAssign.result).toBe('version_conflict');

    const assigned = await pg.workOrders.assignWorkOrder({
      organizationId: orgId,
      workOrderId: woId,
      assigneeMembershipId: techMember,
      assigneeName: 'tech',
      expectedVersion: 1,
      actor: actor(ownerId, ownerMember),
    });
    expect(assigned.result).toBe('updated');

    // Completion before start is a conflict at the store level.
    const early = await pg.workOrders.submitCompletion({
      organizationId: orgId,
      workOrderId: woId,
      completionId: crypto.randomUUID(),
      summary: 'too soon',
      expectedVersion: 2,
      actor: actor(techUserId, techMember),
    });
    expect(early.result).toBe('version_conflict');

    const started = await pg.workOrders.applyTransition({
      organizationId: orgId,
      workOrderId: woId,
      action: 'start_work',
      fromStatus: 'assigned',
      toStatus: 'in_progress',
      expectedVersion: 2,
      actor: actor(techUserId, techMember),
    });
    expect(started.result).toBe('updated');
    if (started.result === 'updated') expect(started.workOrder.startedAt).not.toBeNull();

    const completed = await pg.workOrders.submitCompletion({
      organizationId: orgId,
      workOrderId: woId,
      completionId: crypto.randomUUID(),
      summary: 'Heater fixed',
      expectedVersion: 3,
      actor: actor(techUserId, techMember),
    });
    expect(completed.result).toBe('updated');
    if (completed.result === 'updated') {
      expect(completed.workOrder.status).toBe('completed_pending_verification');
      expect(completed.workOrder.completionSummary).toBe('Heater fixed');
    }

    const rejected = await pg.workOrders.reviewCompletion({
      organizationId: orgId,
      workOrderId: woId,
      outcome: 'rejected',
      reason: 'Still cold',
      expectedVersion: 4,
      actor: actor(ownerId, ownerMember),
    });
    expect(rejected.result).toBe('updated');
    if (rejected.result === 'updated') expect(rejected.workOrder.status).toBe('in_progress');

    const completions = await pg.workOrders.listCompletions(orgId, woId);
    expect(completions).toHaveLength(1);
    expect(completions[0]?.reviewOutcome).toBe('rejected');
    expect(completions[0]?.rejectionReason).toBe('Still cold');

    await pg.workOrders.submitCompletion({
      organizationId: orgId,
      workOrderId: woId,
      completionId: crypto.randomUUID(),
      summary: 'Fixed for real',
      expectedVersion: 5,
      actor: actor(techUserId, techMember),
    });
    const verified = await pg.workOrders.reviewCompletion({
      organizationId: orgId,
      workOrderId: woId,
      outcome: 'verified',
      expectedVersion: 6,
      actor: actor(ownerId, ownerMember),
    });
    expect(verified.result).toBe('updated');
    if (verified.result === 'updated') {
      expect(verified.workOrder.status).toBe('verified_closed');
      expect(verified.workOrder.verifiedAt).not.toBeNull();
      expect(verified.workOrder.closedAt).not.toBeNull();
    }

    const all = await pg.workOrders.listCompletions(orgId, woId);
    expect(all).toHaveLength(2);
    expect(all[0]?.reviewOutcome).toBe('verified');
  });

  it('filters comments, counts by scope, and derives technician workload', async () => {
    const pg = await makePg();
    const { ownerId, orgId, ownerMember } = await seedOrg(pg, 'acme');
    const techUserId = crypto.randomUUID();
    await seedUser(pg.db as never, techUserId, 'tech@example.com');
    const techMember = await seedMember(pg.db as never, orgId, techUserId, 'technician');

    const { request } = await approvedRequest(pg, orgId, ownerId, ownerMember);
    const converted = await pg.workOrders.convertRequest(
      convertArgs(orgId, request as never, ownerId, ownerMember),
    );
    if (converted.result !== 'converted') throw new Error('conversion failed');
    const woId = converted.workOrder.id;
    await pg.workOrders.assignWorkOrder({
      organizationId: orgId,
      workOrderId: woId,
      assigneeMembershipId: techMember,
      assigneeName: 'tech',
      expectedVersion: 1,
      actor: actor(ownerId, ownerMember),
    });

    await pg.workOrders.createComment({
      id: crypto.randomUUID(),
      organizationId: orgId,
      workOrderId: woId,
      authorMembershipId: techMember,
      visibility: 'public',
      body: 'On site now',
      actor: actor(techUserId, techMember),
    });
    await pg.workOrders.createComment({
      id: crypto.randomUUID(),
      organizationId: orgId,
      workOrderId: woId,
      authorMembershipId: ownerMember,
      visibility: 'internal',
      body: 'Customer is the owner',
      actor: actor(ownerId, ownerMember),
    });

    const asTech = await pg.workOrders.listComments(orgId, woId, {
      includeInternal: false,
      membershipId: techMember,
    });
    expect(asTech.map((c) => c.visibility)).toEqual(['public']);

    const asManager = await pg.workOrders.listComments(orgId, woId, {
      includeInternal: true,
      membershipId: ownerMember,
    });
    expect(asManager).toHaveLength(2);

    // Audit metadata never carries comment bodies.
    const activity = await pg.workOrders.listActivity(orgId, woId);
    expect(JSON.stringify(activity)).not.toContain('On site now');
    expect(JSON.stringify(activity)).not.toContain('Customer is the owner');

    const orgWide = await pg.workOrders.countWorkOrders(orgId, {
      orgWide: true,
      membershipId: ownerMember,
    });
    expect(orgWide).toEqual({
      open: 1,
      inProgress: 0,
      onHold: 0,
      pendingVerification: 0,
      unassigned: 0,
      mine: 0,
    });

    const techCounts = await pg.workOrders.countWorkOrders(orgId, {
      orgWide: false,
      membershipId: techMember,
    });
    expect(techCounts.mine).toBe(1);
    expect(techCounts.open).toBe(1);

    const workload = await pg.workOrders.listTechnicianWorkload(orgId);
    expect(workload).toEqual([
      { membershipId: techMember, activeWorkOrders: 1, inProgressWorkOrders: 0 },
    ]);

    // Search by WO number and source request number.
    const byNumber = await pg.workOrders.listWorkOrders({
      organizationId: orgId,
      scope: { orgWide: true, membershipId: ownerMember },
      filters: { q: 'WO-000001' },
      limit: 20,
      offset: 0,
    });
    expect(byNumber.total).toBe(1);
    const byMiss = await pg.workOrders.listWorkOrders({
      organizationId: orgId,
      scope: { orgWide: true, membershipId: ownerMember },
      filters: { q: 'WO-999999' },
      limit: 20,
      offset: 0,
    });
    expect(byMiss.total).toBe(0);
  });
});
