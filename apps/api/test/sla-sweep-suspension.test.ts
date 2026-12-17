import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { describe, expect, it } from 'vitest';
import { slaSweep } from '../src/services/automation/sla-sweep.js';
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

const ACTIVE_ORG = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
const SUSPENDED_ORG = 'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb';
const MEMBERSHIP_ID = 'cccccccc-3333-4333-8333-cccccccccccc';
const MEMBERSHIP_ID_SUSPENDED = 'eeeeeeee-3333-4333-8333-eeeeeeeeeeee';
const USER_ID = 'dddddddd-4444-4444-8444-dddddddddddd';

async function seedFixture(db: FixFlowDb) {
  await db.execute(
    `INSERT INTO organizations (id, name, slug, status)
     VALUES ('${ACTIVE_ORG}', 'Active Org', 'active-org', 'active'),
            ('${SUSPENDED_ORG}', 'Suspended Org', 'suspended-org', 'suspended')
     ON CONFLICT (id) DO NOTHING`,
  );
  await db.execute(
    `INSERT INTO "user" (id, name, email, email_verified)
     VALUES ('${USER_ID}', 'Test User', 'test@example.invalid', true)
     ON CONFLICT (id) DO NOTHING`,
  );
  await db.execute(
    `INSERT INTO organization_memberships (id, organization_id, user_id, role, status)
     VALUES ('${MEMBERSHIP_ID}', '${ACTIVE_ORG}', '${USER_ID}', 'org_admin', 'active'),
            ('${MEMBERSHIP_ID_SUSPENDED}', '${SUSPENDED_ORG}', '${USER_ID}', 'org_admin', 'active')
     ON CONFLICT (id) DO NOTHING`,
  );
}

async function countNotifications(db: FixFlowDb, organizationId: string): Promise<number> {
  const result = await db.execute(
    `SELECT count(*) as n FROM notifications WHERE organization_id = '${organizationId}'`,
  );
  return Number((result as unknown as { rows: [{ n: string }] }).rows[0]!.n);
}

async function getSlaState(
  db: FixFlowDb,
  table: 'maintenance_requests' | 'work_orders',
  id: string,
): Promise<string | null> {
  const result = await db.execute(`SELECT sla_state FROM ${table} WHERE id = '${id}'`);
  const rows = (result as unknown as { rows: [{ sla_state: string | null }] }).rows;
  return rows.length > 0 ? rows[0]!.sla_state : null;
}

describe('Phase 10.3.1: SLA sweep suspension enforcement (Gate E)', () => {
  it('all-orgs sweep excludes suspended organizations', async () => {
    const db = await makeDb();
    await seedFixture(db);

    const now = new Date();
    const pastDue = new Date(now.getTime() - 60 * 60 * 1000).toISOString();

    // Active org: breached maintenance request
    await db.execute(
      `INSERT INTO maintenance_requests (id, organization_id, number, requester_membership_id, category, title, description, status, sla_due_at, sla_state)
       VALUES ('11111111-1111-4111-8111-111111111111', '${ACTIVE_ORG}', 'MR-1001', '${MEMBERSHIP_ID}', 'plumbing', 'Leaky pipe', 'Pipe is leaking', 'submitted', '${pastDue}', 'on_track')`,
    );

    // Suspended org: breached maintenance request (should be skipped)
    await db.execute(
      `INSERT INTO maintenance_requests (id, organization_id, number, requester_membership_id, category, title, description, status, sla_due_at, sla_state)
       VALUES ('22222222-2222-4222-8222-222222222222', '${SUSPENDED_ORG}', 'MR-2001', '${MEMBERSHIP_ID_SUSPENDED}', 'plumbing', 'Leaky pipe', 'Pipe is leaking', 'submitted', '${pastDue}', 'on_track')`,
    );

    const result = await slaSweep('postgresql://localhost/test', {}, db);

    expect(result.breached).toBe(1);
    expect(result.notifications).toBe(1);

    // Active org request should be breached
    expect(
      await getSlaState(db, 'maintenance_requests', '11111111-1111-4111-8111-111111111111'),
    ).toBe('breached');
    // Suspended org request should NOT be touched
    expect(
      await getSlaState(db, 'maintenance_requests', '22222222-2222-4222-8222-222222222222'),
    ).toBe('on_track');

    // No notifications for suspended org
    expect(await countNotifications(db, SUSPENDED_ORG)).toBe(0);
    // Notification exists for active org
    expect(await countNotifications(db, ACTIVE_ORG)).toBeGreaterThan(0);
  });

  it('explicit active orgId sweeps normally', async () => {
    const db = await makeDb();
    await seedFixture(db);

    const now = new Date();
    const pastDue = new Date(now.getTime() - 60 * 60 * 1000).toISOString();

    await db.execute(
      `INSERT INTO maintenance_requests (id, organization_id, number, requester_membership_id, category, title, description, status, sla_due_at, sla_state)
       VALUES ('33333333-3333-4333-8333-333333333333', '${ACTIVE_ORG}', 'MR-1002', '${MEMBERSHIP_ID}', 'electrical', 'Outlet sparking', 'Outlet sparks', 'submitted', '${pastDue}', 'on_track')`,
    );

    const result = await slaSweep(
      'postgresql://localhost/test',
      { organizationId: ACTIVE_ORG },
      db,
    );

    expect(result.breached).toBe(1);
    expect(
      await getSlaState(db, 'maintenance_requests', '33333333-3333-4333-8333-333333333333'),
    ).toBe('breached');
  });

  it('explicit suspended orgId returns zero results', async () => {
    const db = await makeDb();
    await seedFixture(db);

    const now = new Date();
    const pastDue = new Date(now.getTime() - 60 * 60 * 1000).toISOString();

    await db.execute(
      `INSERT INTO maintenance_requests (id, organization_id, number, requester_membership_id, category, title, description, status, sla_due_at, sla_state)
       VALUES ('44444444-4444-4444-8444-444444444444', '${SUSPENDED_ORG}', 'MR-2002', '${MEMBERSHIP_ID_SUSPENDED}', 'hvac', 'AC broken', 'AC not cooling', 'submitted', '${pastDue}', 'on_track')`,
    );

    const result = await slaSweep(
      'postgresql://localhost/test',
      { organizationId: SUSPENDED_ORG },
      db,
    );

    expect(result.breached).toBe(0);
    expect(result.escalated).toBe(0);
    expect(result.warnings).toBe(0);
    expect(result.resolved).toBe(0);
    expect(result.notifications).toBe(0);
    expect(
      await getSlaState(db, 'maintenance_requests', '44444444-4444-4444-8444-444444444444'),
    ).toBe('on_track');
    expect(await countNotifications(db, SUSPENDED_ORG)).toBe(0);
  });

  it('explicit nonexistent orgId returns zero results', async () => {
    const db = await makeDb();
    await seedFixture(db);

    const result = await slaSweep(
      'postgresql://localhost/test',
      { organizationId: '55555555-5555-4555-8555-555555555555' },
      db,
    );

    expect(result.breached).toBe(0);
    expect(result.escalated).toBe(0);
    expect(result.warnings).toBe(0);
    expect(result.resolved).toBe(0);
    expect(result.notifications).toBe(0);
  });

  it('suspension before sweep prevents all mutations', async () => {
    const db = await makeDb();
    await seedFixture(db);

    const now = new Date();
    const pastDue = new Date(now.getTime() - 60 * 60 * 1000).toISOString();

    // Suspended org has a breached request
    await db.execute(
      `INSERT INTO maintenance_requests (id, organization_id, number, requester_membership_id, category, title, description, status, sla_due_at, sla_state)
       VALUES ('66666666-6666-4666-8666-666666666666', '${SUSPENDED_ORG}', 'MR-2003', '${MEMBERSHIP_ID_SUSPENDED}', 'cleaning', 'Floor dirty', 'Floor needs cleaning', 'submitted', '${pastDue}', 'on_track')`,
    );

    // Record state before
    const beforeState = await getSlaState(
      db,
      'maintenance_requests',
      '66666666-6666-4666-8666-666666666666',
    );
    const beforeNotifications = await countNotifications(db, SUSPENDED_ORG);

    const result = await slaSweep(
      'postgresql://localhost/test',
      { organizationId: SUSPENDED_ORG },
      db,
    );

    expect(result).toEqual({
      breached: 0,
      escalated: 0,
      warnings: 0,
      resolved: 0,
      notifications: 0,
    });
    // State unchanged
    expect(
      await getSlaState(db, 'maintenance_requests', '66666666-6666-4666-8666-666666666666'),
    ).toBe(beforeState);
    expect(await countNotifications(db, SUSPENDED_ORG)).toBe(beforeNotifications);
  });

  it('work orders for suspended orgs are skipped in all-orgs sweep', async () => {
    const db = await makeDb();
    await seedFixture(db);

    const now = new Date();
    const pastDue = new Date(now.getTime() - 60 * 60 * 1000).toISOString();

    // Active org: maintenance request + breached work order
    await db.execute(
      `INSERT INTO maintenance_requests (id, organization_id, number, requester_membership_id, category, title, description, status, sla_due_at, sla_state)
       VALUES ('11111111-1111-4111-8111-111111111111', '${ACTIVE_ORG}', 'MR-1001', '${MEMBERSHIP_ID}', 'plumbing', 'Leaky pipe', 'Pipe is leaking', 'submitted', '${pastDue}', 'on_track')`,
    );
    await db.execute(
      `INSERT INTO work_orders (id, organization_id, number, request_id, requester_membership_id, created_by_membership_id, title, description, category, priority, status, sla_due_at, sla_state)
       VALUES ('77777777-7777-4777-8777-777777777777', '${ACTIVE_ORG}', 'WO-1001', '11111111-1111-4111-8111-111111111111', '${MEMBERSHIP_ID}', '${MEMBERSHIP_ID}', 'Fix pipe', 'Pipe repair', 'plumbing', 'medium', 'open', '${pastDue}', 'on_track')`,
    );

    // Suspended org: maintenance request + breached work order (should be skipped)
    await db.execute(
      `INSERT INTO maintenance_requests (id, organization_id, number, requester_membership_id, category, title, description, status, sla_due_at, sla_state)
       VALUES ('22222222-2222-4222-8222-222222222222', '${SUSPENDED_ORG}', 'MR-2001', '${MEMBERSHIP_ID_SUSPENDED}', 'plumbing', 'Leaky pipe', 'Pipe is leaking', 'submitted', '${pastDue}', 'on_track')`,
    );
    await db.execute(
      `INSERT INTO work_orders (id, organization_id, number, request_id, requester_membership_id, created_by_membership_id, title, description, category, priority, status, sla_due_at, sla_state)
       VALUES ('88888888-8888-4888-8888-888888888888', '${SUSPENDED_ORG}', 'WO-2001', '22222222-2222-4222-8222-222222222222', '${MEMBERSHIP_ID_SUSPENDED}', '${MEMBERSHIP_ID_SUSPENDED}', 'Fix AC', 'AC repair', 'plumbing', 'medium', 'open', '${pastDue}', 'on_track')`,
    );

    const result = await slaSweep('postgresql://localhost/test', {}, db);

    expect(result.breached).toBe(2);
    expect(await getSlaState(db, 'work_orders', '77777777-7777-4777-8777-777777777777')).toBe(
      'breached',
    );
    expect(await getSlaState(db, 'work_orders', '88888888-8888-4888-8888-888888888888')).toBe(
      'on_track',
    );
    expect(await countNotifications(db, SUSPENDED_ORG)).toBe(0);
  });
});
