import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { describe, expect, it } from 'vitest';
import { createDrizzleNotificationsStore } from '../src/services/notifications/store.js';
import type { FixFlowDb } from '@fixflow/db';

const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '../../../packages/db/drizzle');

async function makeDb(): Promise<FixFlowDb> {
  const client = new PGlite();
  const files = readdirSync(drizzleDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  for (const file of files) {
    await client.exec(readFileSync(join(drizzleDir, file), 'utf8'));
  }
  return drizzle(client) as unknown as FixFlowDb;
}

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const MEMBERSHIP_ID = '22222222-1111-4111-8111-222222222222';
const USER_ID = '33333333-1111-4111-8111-333333333333';

async function seedFixture(db: FixFlowDb) {
  await db.execute(
    `INSERT INTO organizations (id, name, slug, status)
     VALUES ('${ORG_ID}', 'Test Org', 'test-org', 'active')
     ON CONFLICT (id) DO NOTHING`,
  );
  await db.execute(
    `INSERT INTO "user" (id, name, email, email_verified)
     VALUES ('${USER_ID}', 'Test User', 'test@example.invalid', true)
     ON CONFLICT (id) DO NOTHING`,
  );
  await db.execute(
    `INSERT INTO organization_memberships (id, organization_id, user_id, role, status)
     VALUES ('${MEMBERSHIP_ID}', '${ORG_ID}', '${USER_ID}', 'org_admin', 'active')
     ON CONFLICT (id) DO NOTHING`,
  );
}

describe('Phase 10: Reliability store (PGlite)', () => {
  it('applies migration 0010 tables', async () => {
    const db = await makeDb();
    const result = await db.execute(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public'
       ORDER BY table_name`,
    );
    const tables = (result as { rows: unknown[] }).rows.map(
      (r) => (r as Record<string, unknown>).table_name,
    );
    expect(tables).toContain('notification_preferences');
    expect(tables).toContain('notification_outbox');
    expect(tables).toContain('background_jobs');
  });

  it('notification preferences: defaults, mandatory forced on, optional toggle', async () => {
    const db = await makeDb();
    await seedFixture(db);
    const store = createDrizzleNotificationsStore(db);

    const prefs = await store.getNotificationPreferences({
      organizationId: ORG_ID,
      membershipId: MEMBERSHIP_ID,
    });
    expect(prefs.length).toBeGreaterThan(0);
    for (const p of prefs) expect(p.enabled).toBe(true);

    const mandatory = prefs.filter((p) =>
      ['auth.security', 'system.maintenance', 'billing.alert'].includes(p.notificationType),
    );
    expect(mandatory.every((p) => p.enabled)).toBe(true);

    const updated = await store.updateNotificationPreferences({
      organizationId: ORG_ID,
      membershipId: MEMBERSHIP_ID,
      preferences: [
        { notificationType: 'request.assigned', enabled: false },
        { notificationType: 'auth.security', enabled: false }, // mandatory: forced on
      ],
    });
    const assigned = updated.find((p) => p.notificationType === 'request.assigned');
    expect(assigned!.enabled).toBe(false);
    const security = updated.find((p) => p.notificationType === 'auth.security');
    expect(security!.enabled).toBe(true);
  });

  it('notification outbox: create, duplicate, claim, resolve', async () => {
    const db = await makeDb();
    await seedFixture(db);
    const store = createDrizzleNotificationsStore(db);

    const first = await store.createOutboxEvent({
      organizationId: ORG_ID,
      eventId: 'evt-pg-1',
      eventType: 'request.assigned',
      recipientMembershipId: MEMBERSHIP_ID,
      payload: { requestId: 'req-1' },
    });
    expect(first.result).toBe('created');

    const dup = await store.createOutboxEvent({
      organizationId: ORG_ID,
      eventId: 'evt-pg-1',
      eventType: 'request.assigned',
      payload: { requestId: 'req-1' },
    });
    expect(dup.result).toBe('duplicate');

    await store.createOutboxEvent({
      organizationId: ORG_ID,
      eventId: 'evt-pg-2',
      eventType: 'sla.breached',
      payload: {},
    });

    const claimed = await store.claimDueOutboxEvents({
      organizationId: ORG_ID,
      limit: 1,
    });
    expect(claimed).toHaveLength(1);
    expect(claimed[0]!.status).toBe('processing');
    expect(claimed[0]!.attemptCount).toBe(1);

    await store.resolveOutboxEvent({
      eventId: claimed[0]!.eventId,
      organizationId: ORG_ID,
      outcome: 'delivered',
    });

    // evt-pg-1 delivered; evt-pg-2 still pending and claimable.
    const again = await store.claimDueOutboxEvents({
      organizationId: ORG_ID,
      limit: 10,
    });
    expect(again).toHaveLength(1);
    expect(again[0]!.eventId).toBe('evt-pg-2');
  });

  it('claimDueOutboxEvents skips suspended organizations even with explicit orgId', async () => {
    const db = await makeDb();
    await db.execute(
      `INSERT INTO organizations (id, name, slug, status)
       VALUES ('aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa', 'Active Org', 'active-org', 'active')
       ON CONFLICT (id) DO NOTHING`,
    );
    await db.execute(
      `INSERT INTO organizations (id, name, slug, status)
       VALUES ('bbbbbbbb-1111-4111-8111-bbbbbbbbbbbb', 'Suspended Org', 'suspended-org', 'suspended')
       ON CONFLICT (id) DO NOTHING`,
    );
    const store = createDrizzleNotificationsStore(db);

    // Separate pending events so each claim scenario has its own unclaimed event.
    await store.createOutboxEvent({
      organizationId: 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa',
      eventId: 'evt-susp-active-1',
      eventType: 'request.assigned',
      recipientMembershipId: null,
      payload: {},
    });
    await store.createOutboxEvent({
      organizationId: 'bbbbbbbb-1111-4111-8111-bbbbbbbbbbbb',
      eventId: 'evt-susp-suspended-1',
      eventType: 'request.assigned',
      recipientMembershipId: null,
      payload: {},
    });

    // Claiming for the suspended org explicitly returns nothing — suspension
    // is enforced even when an explicit organizationId is supplied.
    const suspendedClaimed = await store.claimDueOutboxEvents({
      organizationId: 'bbbbbbbb-1111-4111-8111-bbbbbbbbbbbb',
      limit: 10,
    });
    expect(suspendedClaimed).toHaveLength(0);

    // Claiming for the active org returns its unclaimed event.
    const activeClaimed = await store.claimDueOutboxEvents({
      organizationId: 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa',
      limit: 10,
    });
    expect(activeClaimed).toHaveLength(1);
    expect(activeClaimed[0]!.eventId).toBe('evt-susp-active-1');
  });

  it('background jobs: create, claim, resolve, list with filters', async () => {
    const db = await makeDb();
    await seedFixture(db);
    await db.execute(
      `INSERT INTO organizations (id, name, slug, status)
       VALUES ('44444444-1111-4111-8111-444444444444', 'Other Org', 'other-org', 'active')
       ON CONFLICT (id) DO NOTHING`,
    );
    const store = createDrizzleNotificationsStore(db);

    await store.createBackgroundJob({
      jobType: 'sla_sweep',
      organizationId: ORG_ID,
      payload: {},
    });
    await store.createBackgroundJob({
      jobType: 'outbox_process',
      organizationId: ORG_ID,
      payload: {},
    });
    await store.createBackgroundJob({
      jobType: 'sla_sweep',
      organizationId: '44444444-1111-4111-8111-444444444444',
      payload: {},
    });

    const claimed = await store.claimDueBackgroundJobs({ limit: 10 });
    expect(claimed).toHaveLength(3);

    // Resolve the sla_sweep job for ORG_ID specifically (order among ties is non-deterministic).
    const slaJob = claimed.find((j) => j.jobType === 'sla_sweep' && j.organizationId === ORG_ID);
    expect(slaJob).toBeDefined();
    await store.resolveBackgroundJob({
      jobId: slaJob!.id,
      outcome: 'completed',
    });

    const sla = await store.listBackgroundJobs({
      organizationId: ORG_ID,
      jobType: 'sla_sweep',
      limit: 10,
    });
    expect(sla.items).toHaveLength(1);
    expect(sla.total).toBe(1);
    expect(sla.items[0]!.status).toBe('completed');
  });
});
