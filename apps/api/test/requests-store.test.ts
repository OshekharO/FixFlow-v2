import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { describe, expect, it } from 'vitest';
import { organizationMemberships, user, type FixFlowDb } from '@fixflow/db';
import { createDrizzleIdentityStore } from '../src/services/identity/store.js';
import { createDrizzleRequestsStore, type RequestActor } from '../src/services/requests/store.js';

/**
 * Real-Postgres proof for the Phase 4 Drizzle requests store: migrations
 * 0000-0002 applied on embedded PostgreSQL (PGlite), atomic counter
 * numbering with rollback on FK failure, version-guarded updates and
 * transitions, assignment/audit writes, comment visibility filtering,
 * and scoped dashboard counts. Does NOT prove Neon connectivity
 * (sandbox DNS) — see docs/IMPLEMENTATION_STATUS.md.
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
  return { db, identity, requests };
}

async function seedUser(db: ReturnType<typeof drizzle>, id: string, email: string) {
  await db.insert(user).values({
    id,
    name: email.split('@')[0]!,
    email,
    emailVerified: true,
  });
}

async function seedMember(
  db: ReturnType<typeof drizzle>,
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

function actor(userId: string, membershipId: string | null): RequestActor {
  return { userId, membershipId, name: null, ipAddress: null };
}

describe('Drizzle requests store on embedded Postgres (PGlite)', () => {
  it('allocates per-org REQ numbers atomically and rolls the counter back on FK failure', async () => {
    const { db, identity, requests } = await makePg();
    const ownerId = crypto.randomUUID();
    await seedUser(db as never, ownerId, 'owner@example.com');
    const org = await identity.createOrganizationWithOwner({
      organizationId: crypto.randomUUID(),
      name: 'Acme',
      slug: 'acme',
      userId: ownerId,
    });
    const orgId = org.organization.id;
    const ownerMember = org.membership.id;

    // FK failure (ghost requester) must roll back the counter increment too.
    await expect(
      requests.createRequest({
        id: crypto.randomUUID(),
        organizationId: orgId,
        requesterMembershipId: crypto.randomUUID(),
        requesterName: null,
        title: 'Ghost',
        description: 'should fail',
        category: 'general',
        priority: 'medium',
        actor: actor(ownerId, ownerMember),
      }),
    ).rejects.toThrow();

    const first = await requests.createRequest({
      id: crypto.randomUUID(),
      organizationId: orgId,
      requesterMembershipId: ownerMember,
      requesterName: null,
      title: 'First',
      description: 'first request',
      category: 'plumbing',
      priority: 'high',
      actor: actor(ownerId, ownerMember),
    });
    expect(first.number).toBe('REQ-000001');
    expect(first.status).toBe('submitted');
    expect(first.version).toBe(1);
    expect(first.requesterName).toBe('owner');

    const second = await requests.createRequest({
      id: crypto.randomUUID(),
      organizationId: orgId,
      requesterMembershipId: ownerMember,
      requesterName: null,
      title: 'Second',
      description: 'second request',
      category: 'general',
      priority: 'medium',
      actor: actor(ownerId, ownerMember),
    });
    expect(second.number).toBe('REQ-000002');

    // A second organization has its own counter.
    const owner2Id = crypto.randomUUID();
    await seedUser(db as never, owner2Id, 'owner2@example.com');
    const org2 = await identity.createOrganizationWithOwner({
      organizationId: crypto.randomUUID(),
      name: 'Beta',
      slug: 'beta',
      userId: owner2Id,
    });
    const other = await requests.createRequest({
      id: crypto.randomUUID(),
      organizationId: org2.organization.id,
      requesterMembershipId: org2.membership.id,
      requesterName: null,
      title: 'Other org',
      description: 'independent numbering',
      category: 'general',
      priority: 'low',
      actor: actor(owner2Id, org2.membership.id),
    });
    expect(other.number).toBe('REQ-000001');

    // Cross-tenant reads miss.
    expect(await requests.getRequest(orgId, other.id)).toBeNull();
  });

  it('enforces expectedVersion on update, transition, and assignment; stamps lifecycle fields', async () => {
    const { db, identity, requests } = await makePg();
    const ownerId = crypto.randomUUID();
    await seedUser(db as never, ownerId, 'owner@example.com');
    const org = await identity.createOrganizationWithOwner({
      organizationId: crypto.randomUUID(),
      name: 'Acme',
      slug: 'acme',
      userId: ownerId,
    });
    const orgId = org.organization.id;
    const techUserId = crypto.randomUUID();
    await seedUser(db as never, techUserId, 'tech@example.com');
    const techMember = await seedMember(db as never, orgId, techUserId, 'technician');

    const created = await requests.createRequest({
      id: crypto.randomUUID(),
      organizationId: orgId,
      requesterMembershipId: org.membership.id,
      requesterName: null,
      title: 'Broken door',
      description: 'Door does not latch',
      category: 'building',
      priority: 'medium',
      actor: actor(ownerId, org.membership.id),
    });

    const staleUpdate = await requests.updateRequest({
      organizationId: orgId,
      requestId: created.id,
      expectedVersion: 99,
      patch: { title: 'Nope' },
      changedFields: ['title'],
      actor: actor(ownerId, org.membership.id),
    });
    expect(staleUpdate.result).toBe('version_conflict');

    const edited = await requests.updateRequest({
      organizationId: orgId,
      requestId: created.id,
      expectedVersion: 1,
      patch: { priority: 'critical' },
      changedFields: ['priority'],
      actor: actor(ownerId, org.membership.id),
    });
    expect(edited.result).toBe('updated');
    if (edited.result === 'updated') {
      expect(edited.request.version).toBe(2);
      expect(edited.request.priority).toBe('critical');
    }

    const assigned = await requests.assignRequest({
      organizationId: orgId,
      requestId: created.id,
      assigneeMembershipId: techMember,
      assigneeName: 'tech',
      expectedVersion: 2,
      actor: actor(ownerId, org.membership.id),
    });
    expect(assigned.result).toBe('updated');
    if (assigned.result === 'updated') {
      expect(assigned.request.assigneeMembershipId).toBe(techMember);
      expect(assigned.request.assigneeName).toBe('tech');
      expect(assigned.request.version).toBe(3);
    }

    const started = await requests.applyTransition({
      organizationId: orgId,
      requestId: created.id,
      action: 'start_review',
      fromStatus: 'submitted',
      toStatus: 'under_review',
      expectedVersion: 3,
      actor: actor(ownerId, org.membership.id),
    });
    expect(started.result).toBe('updated');

    const approved = await requests.applyTransition({
      organizationId: orgId,
      requestId: created.id,
      action: 'approve',
      fromStatus: 'under_review',
      toStatus: 'approved',
      expectedVersion: 4,
      actor: actor(ownerId, org.membership.id),
    });
    expect(approved.result).toBe('updated');

    const began = await requests.applyTransition({
      organizationId: orgId,
      requestId: created.id,
      action: 'begin_work',
      fromStatus: 'approved',
      toStatus: 'in_progress',
      expectedVersion: 5,
      actor: actor(techUserId, techMember),
    });
    expect(began.result).toBe('updated');

    const resolved = await requests.applyTransition({
      organizationId: orgId,
      requestId: created.id,
      action: 'resolve',
      fromStatus: 'in_progress',
      toStatus: 'completed_pending_verification',
      expectedVersion: 6,
      actor: actor(techUserId, techMember),
    });
    expect(resolved.result).toBe('updated');
    if (resolved.result === 'updated') {
      expect(resolved.request.completedAt).not.toBeNull();
      expect(resolved.request.verifiedAt).toBeNull();
    }

    const verified = await requests.applyTransition({
      organizationId: orgId,
      requestId: created.id,
      action: 'verify_close',
      fromStatus: 'completed_pending_verification',
      toStatus: 'verified_closed',
      expectedVersion: 7,
      actor: actor(ownerId, org.membership.id),
    });
    expect(verified.result).toBe('updated');
    if (verified.result === 'updated') {
      expect(verified.request.verifiedAt).not.toBeNull();
    }

    const activity = await requests.listActivity(orgId, created.id);
    expect(activity.map((a) => a.action)).toEqual([
      'request.created',
      'request.priority_changed',
      'request.assigned',
      'request.status_changed',
      'request.status_changed',
      'request.status_changed',
      'request.status_changed',
      'request.status_changed',
    ]);
  });

  it('filters internal comments by viewer and counts buckets by scope', async () => {
    const { db, identity, requests } = await makePg();
    const ownerId = crypto.randomUUID();
    await seedUser(db as never, ownerId, 'owner@example.com');
    const org = await identity.createOrganizationWithOwner({
      organizationId: crypto.randomUUID(),
      name: 'Acme',
      slug: 'acme',
      userId: ownerId,
    });
    const orgId = org.organization.id;
    const requesterUserId = crypto.randomUUID();
    await seedUser(db as never, requesterUserId, 'ra@example.com');
    const requesterMember = await seedMember(db as never, orgId, requesterUserId, 'requester');

    const created = await requests.createRequest({
      id: crypto.randomUUID(),
      organizationId: orgId,
      requesterMembershipId: requesterMember,
      requesterName: null,
      title: 'Flickering lights',
      description: 'Corridor lights flicker',
      category: 'electrical',
      priority: 'medium',
      actor: actor(requesterUserId, requesterMember),
    });

    await requests.createComment({
      id: crypto.randomUUID(),
      organizationId: orgId,
      requestId: created.id,
      authorMembershipId: org.membership.id,
      visibility: 'public',
      body: 'We are on it',
      actor: actor(ownerId, org.membership.id),
    });
    await requests.createComment({
      id: crypto.randomUUID(),
      organizationId: orgId,
      requestId: created.id,
      authorMembershipId: org.membership.id,
      visibility: 'internal',
      body: 'Internal diagnosis note',
      actor: actor(ownerId, org.membership.id),
    });

    const asRequester = await requests.listComments(orgId, created.id, {
      includeInternal: false,
      membershipId: requesterMember,
    });
    expect(asRequester.map((c) => c.visibility)).toEqual(['public']);

    const asAuthor = await requests.listComments(orgId, created.id, {
      includeInternal: false,
      membershipId: org.membership.id,
    });
    expect(asAuthor).toHaveLength(2);

    const asManager = await requests.listComments(orgId, created.id, {
      includeInternal: true,
      membershipId: org.membership.id,
    });
    expect(asManager).toHaveLength(2);
    expect(asManager[0]?.authorName).toBe('owner');

    const orgWide = await requests.countRequests(orgId, {
      orgWide: true,
      membershipId: org.membership.id,
    });
    expect(orgWide).toEqual({ open: 1, awaitingReview: 0, inProgress: 0, resolved: 0 });

    const scoped = await requests.countRequests(orgId, {
      orgWide: false,
      membershipId: requesterMember,
    });
    expect(scoped.open).toBe(1);

    const strangerUserId = crypto.randomUUID();
    await seedUser(db as never, strangerUserId, 'stranger@example.com');
    const strangerMember = await seedMember(db as never, orgId, strangerUserId, 'requester');
    const strangerCounts = await requests.countRequests(orgId, {
      orgWide: false,
      membershipId: strangerMember,
    });
    expect(strangerCounts).toEqual({ open: 0, awaitingReview: 0, inProgress: 0, resolved: 0 });

    const list = await requests.listRequests({
      organizationId: orgId,
      scope: { orgWide: false, membershipId: strangerMember },
      filters: {},
      limit: 20,
      offset: 0,
    });
    expect(list.total).toBe(0);
  });
});
