import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { organizations, organizationMemberships, user } from '@fixflow/db';
import type { FixFlowDb } from '@fixflow/db';
import { createDrizzleIdentityStore } from '../src/services/identity/store.js';

/**
 * Real-Postgres integration proof for the ADR-0015 transaction strategy:
 * the production Drizzle store runs against an embedded PostgreSQL
 * (PGlite) with the actual Phase 1+2 migrations applied. This proves
 * single-statement CTE atomicity (rollback on FK failure) and the
 * last-owner guards on the real SQL the Worker will execute.
 * It does NOT prove Neon connectivity (sandbox DNS) — see
 * docs/IMPLEMENTATION_STATUS.md.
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
  return { client, store: createDrizzleIdentityStore(db as unknown as FixFlowDb), db };
}

async function seedUser(db: ReturnType<typeof drizzle>, id: string, email: string) {
  await db.insert(user).values({
    id,
    name: email.split('@')[0]!,
    email,
    emailVerified: true,
  });
}

describe('Drizzle identity store on embedded Postgres (PGlite)', () => {
  it('applies migrations and creates org + owner membership + settings + audit atomically', async () => {
    const { store, db } = await makePg();
    const userId = crypto.randomUUID();
    await seedUser(db as never, userId, 'owner@example.com');

    const created = await store.createOrganizationWithOwner({
      organizationId: crypto.randomUUID(),
      name: 'Acme',
      slug: 'acme',
      userId,
    });
    expect(created.organization.slug).toBe('acme');
    expect(created.membership.role).toBe('org_admin');
    expect(created.membership.status).toBe('active');

    const audit = await store.listAuditLogs(created.organization.id, { limit: 10, offset: 0 });
    expect(audit.rows.map((r) => r.action)).toContain('organization.created');
  });

  it('rolls back the whole statement when the owner membership insert fails (bad user FK)', async () => {
    const { store, db } = await makePg();
    const ghostId = crypto.randomUUID();
    const orgId = crypto.randomUUID();
    await expect(
      store.createOrganizationWithOwner({
        organizationId: orgId,
        name: 'Ghost Org',
        slug: 'ghost-org',
        userId: ghostId,
      }),
    ).rejects.toThrow();

    const orgs = await db.select().from(organizations).where(eq(organizations.id, orgId));
    expect(orgs).toHaveLength(0);
    const memberships = await db
      .select()
      .from(organizationMemberships)
      .where(eq(organizationMemberships.organizationId, orgId));
    expect(memberships).toHaveLength(0);
  });

  it('enforces last-owner protection in SQL', async () => {
    const { store, db } = await makePg();
    const userId = crypto.randomUUID();
    await seedUser(db as never, userId, 'owner@example.com');
    const created = await store.createOrganizationWithOwner({
      organizationId: crypto.randomUUID(),
      name: 'Acme',
      slug: 'acme',
      userId,
    });

    const demote = await store.updateMemberRole({
      organizationId: created.organization.id,
      membershipId: created.membership.id,
      role: 'technician',
      actorUserId: userId,
      actorMembershipId: created.membership.id,
    });
    expect(demote).toBe('last_owner_protected');

    const deactivate = await store.setMembershipStatus({
      organizationId: created.organization.id,
      membershipId: created.membership.id,
      status: 'suspended',
      actorUserId: userId,
      actorMembershipId: created.membership.id,
    });
    expect(deactivate).toBe('last_owner_protected');

    // Role unchanged after rejected mutations.
    const after = await store.getMembershipById(created.organization.id, created.membership.id);
    expect(after?.role).toBe('org_admin');
    expect(after?.status).toBe('active');
  });

  it('duplicate membership is prevented by the unique index', async () => {
    const { store, db } = await makePg();
    const userId = crypto.randomUUID();
    await seedUser(db as never, userId, 'dup@example.com');
    const created = await store.createOrganizationWithOwner({
      organizationId: crypto.randomUUID(),
      name: 'Acme',
      slug: 'acme',
      userId,
    });
    await expect(
      db.insert(organizationMemberships).values({
        organizationId: created.organization.id,
        userId,
        role: 'requester',
        status: 'active',
      }),
    ).rejects.toThrow();
  });
});
