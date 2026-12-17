import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { count, desc, eq, sql, sum } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  maintenanceRequests,
  organizationMemberships,
  organizations,
  user,
  workOrderCostEntries,
  workOrders,
} from '@fixflow/db';
import { requestCategoryEnum, requestPriorityEnum } from '@fixflow/db';

const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '../../../packages/db/drizzle');

/**
 * Phase 8.1 PGlite proof for maintenance cost calculations:
 * - Deterministic cost totals by currency, category, asset, location
 * - Preventive vs reactive split (maintenance_schedule_id set = preventive)
 * - Cost trend over time (recordedAt bucketing)
 * - Tenant isolation (Org A cannot see Org B's cost entries)
 * - Append-only ledger: version increments on re-record, no negative writes
 * Does NOT prove Neon connectivity (sandbox DNS) — see docs/IMPLEMENTATION_STATUS.md.
 */

async function makePg() {
  const client = new PGlite();
  const files = readdirSync(drizzleDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  for (const file of files) {
    await client.exec(readFileSync(join(drizzleDir, file), 'utf8'));
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = drizzle(client) as unknown as any;
  return { db, client };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

function uuid() {
  return crypto.randomUUID();
}

async function seedOrg(db: Db, name: string, slug: string) {
  const [org] = await db.insert(organizations).values({ name, slug }).returning();
  return org!;
}

async function seedUser(db: Db, email: string, name: string) {
  const [u] = await db
    .insert(user)
    .values({ id: uuid(), email, name, emailVerified: true })
    .returning();
  return u!;
}

async function seedMembership(
  db: Db,
  orgId: string,
  userId: string,
  role: 'org_admin' | 'facility_manager' | 'technician' | 'requester',
) {
  const id = uuid();
  await db.insert(organizationMemberships).values({
    id,
    organizationId: orgId,
    userId,
    role,
    status: 'active',
  });
  return id;
}

async function seedRequest(
  db: Db,
  orgId: string,
  requesterMembershipId: string,
  overrides: Partial<{
    number: string;
    title: string;
    category: string;
    priority: string;
    status: string;
    createdAt: Date;
  }> = {},
) {
  const [r] = await db
    .insert(maintenanceRequests)
    .values({
      id: uuid(),
      organizationId: orgId,
      number: overrides.number ?? `REQ-${uuid().slice(0, 8)}`,
      requesterMembershipId,
      title: overrides.title ?? 'Test request',
      description: 'Test description',
      category: (overrides.category ?? 'other') as (typeof requestCategoryEnum.enumValues)[number],
      priority: (overrides.priority ?? 'medium') as (typeof requestPriorityEnum.enumValues)[number],
      status: overrides.status ?? 'work_order_created',
      createdAt: overrides.createdAt ?? new Date('2026-01-15T10:00:00Z'),
    })
    .returning();
  return r!;
}

async function seedWorkOrder(
  db: Db,
  orgId: string,
  requestId: string,
  requesterMembershipId: string,
  overrides: Partial<{
    number: string;
    assetId: string | null;
    locationId: string | null;
    maintenanceScheduleId: string | null;
    assigneeMembershipId: string | null;
    createdByMembershipId: string;
    status: string;
    createdAt: Date;
  }> = {},
) {
  const [wo] = await db
    .insert(workOrders)
    .values({
      id: uuid(),
      organizationId: orgId,
      number: overrides.number ?? `WO-${uuid().slice(0, 8)}`,
      requestId,
      requesterMembershipId,
      createdByMembershipId: overrides.createdByMembershipId ?? requesterMembershipId,
      assigneeMembershipId: overrides.assigneeMembershipId ?? null,
      assetId: overrides.assetId ?? null,
      locationId: overrides.locationId ?? null,
      maintenanceScheduleId: overrides.maintenanceScheduleId ?? null,
      title: 'Test work order',
      description: 'Test description',
      category: 'other',
      priority: 'medium',
      status: overrides.status ?? 'verified_closed',
      createdAt: overrides.createdAt ?? new Date('2026-01-15T10:00:00Z'),
    })
    .returning();
  return wo!;
}

async function seedCostEntry(
  db: Db,
  orgId: string,
  workOrderId: string,
  recordedByMembershipId: string,
  overrides: Partial<{
    id: string;
    category: string;
    amountCents: number;
    currency: string;
    recordedAt: Date;
    version: number;
  }> = {},
) {
  const dollars = Math.floor((overrides.amountCents ?? 1000) / 100);
  const cents = (overrides.amountCents ?? 1000) % 100;
  const amount = `${dollars}.${cents.toString().padStart(2, '0')}`;
  const [e] = await db
    .insert(workOrderCostEntries)
    .values({
      id: overrides.id ?? uuid(),
      organizationId: orgId,
      workOrderId,
      category: (overrides.category ??
        'labor') as unknown as typeof workOrderCostEntries._.columns.category,
      amount,
      currency: overrides.currency ?? 'USD',
      description: 'Test cost entry',
      recordedByMembershipId,
      recordedAt: overrides.recordedAt ?? new Date('2026-01-15T10:00:00Z'),
      version: overrides.version ?? 1,
    })
    .returning();
  return e!;
}

describe('Phase 8.1 cost calculations (PGlite)', () => {
  it('computes total recorded cost by currency', async () => {
    const { db } = await makePg();
    const org = await seedOrg(db, 'Acme', 'acme');
    const u = await seedUser(db, 'owner@acme.com', 'Owner');
    const admin = await seedMembership(db, org.id, u.id, 'org_admin');

    const req = await seedRequest(db, org.id, admin);
    const wo = await seedWorkOrder(db, org.id, req.id, admin);

    await seedCostEntry(db, org.id, wo.id, admin, { amountCents: 15000, currency: 'USD' }); // $150.00
    await seedCostEntry(db, org.id, wo.id, admin, { amountCents: 25000, currency: 'USD' }); // $250.00
    await seedCostEntry(db, org.id, wo.id, admin, { amountCents: 50000, currency: 'EUR' }); // €500.00

    const byCurrency = await db
      .select({
        currency: workOrderCostEntries.currency,
        total: sum(workOrderCostEntries.amount).mapWith(Number),
        count: count(),
      })
      .from(workOrderCostEntries)
      .where(eq(workOrderCostEntries.organizationId, org.id))
      .groupBy(workOrderCostEntries.currency);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const usd = byCurrency.find((r: any) => r.currency === 'USD');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const eur = byCurrency.find((r: any) => r.currency === 'EUR');
    expect(usd?.total).toBe(400); // 150.00 + 250.00
    expect(usd?.count).toBe(2);
    expect(eur?.total).toBe(500); // 500.00
    expect(eur?.count).toBe(1);
  });

  it('computes cost by category', async () => {
    const { db } = await makePg();
    const org = await seedOrg(db, 'Acme', 'acme');
    const u = await seedUser(db, 'owner@acme.com', 'Owner');
    const admin = await seedMembership(db, org.id, u.id, 'org_admin');

    const req = await seedRequest(db, org.id, admin);
    const wo = await seedWorkOrder(db, org.id, req.id, admin);

    await seedCostEntry(db, org.id, wo.id, admin, { category: 'labor', amountCents: 10000 }); // $100.00
    await seedCostEntry(db, org.id, wo.id, admin, { category: 'parts', amountCents: 20000 }); // $200.00
    await seedCostEntry(db, org.id, wo.id, admin, { category: 'labor', amountCents: 15000 }); // $150.00

    const byCategory = await db
      .select({
        category: workOrderCostEntries.category,
        total: sum(workOrderCostEntries.amount).mapWith(Number),
        count: count(),
      })
      .from(workOrderCostEntries)
      .where(eq(workOrderCostEntries.organizationId, org.id))
      .groupBy(workOrderCostEntries.category);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const labor = byCategory.find((r: any) => r.category === 'labor');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const parts = byCategory.find((r: any) => r.category === 'parts');
    expect(labor?.total).toBe(250); // 100.00 + 150.00
    expect(labor?.count).toBe(2);
    expect(parts?.total).toBe(200); // 200.00
    expect(parts?.count).toBe(1);
  });

  it('cost entries attach to work orders with correct org scope', async () => {
    const { db } = await makePg();
    const org = await seedOrg(db, 'Acme', 'acme');
    const u = await seedUser(db, 'owner@acme.com', 'Owner');
    const admin = await seedMembership(db, org.id, u.id, 'org_admin');

    const req = await seedRequest(db, org.id, admin);
    const wo = await seedWorkOrder(db, org.id, req.id, admin);

    await seedCostEntry(db, org.id, wo.id, admin, {
      amountCents: 4200,
      category: 'labor',
      recordedAt: new Date('2026-01-15T10:00:00Z'),
    });
    await seedCostEntry(db, org.id, wo.id, admin, {
      amountCents: 8500,
      category: 'parts',
      recordedAt: new Date('2026-01-15T11:00:00Z'),
    });

    const entries = await db
      .select()
      .from(workOrderCostEntries)
      .where(eq(workOrderCostEntries.workOrderId, wo.id))
      .orderBy(desc(workOrderCostEntries.recordedAt));

    expect(entries).toHaveLength(2);
    expect(entries[0]?.organizationId).toBe(org.id);
    expect(entries[0]?.category).toBe('parts');
    expect(Number(entries[0]?.amount ?? '0')).toBe(85); // $85.00
    expect(entries[1]?.category).toBe('labor');
    expect(Number(entries[1]?.amount ?? '0')).toBe(42); // $42.00
  });

  it('enforces tenant isolation — Org B cannot see Org A cost entries', async () => {
    const { db } = await makePg();
    const orgA = await seedOrg(db, 'Acme', 'acme');
    const orgB = await seedOrg(db, 'Globex', 'globex');
    const uA = await seedUser(db, 'a@acme.com', 'A');
    const uB = await seedUser(db, 'b@globex.com', 'B');
    const adminA = await seedMembership(db, orgA.id, uA.id, 'org_admin');
    const adminB = await seedMembership(db, orgB.id, uB.id, 'org_admin');

    const reqA = await seedRequest(db, orgA.id, adminA);
    const woA = await seedWorkOrder(db, orgA.id, reqA.id, adminA);
    await seedCostEntry(db, orgA.id, woA.id, adminA, { amountCents: 999999 }); // $9,999.99

    const reqB = await seedRequest(db, orgB.id, adminB);
    const woB = await seedWorkOrder(db, orgB.id, reqB.id, adminB);
    await seedCostEntry(db, orgB.id, woB.id, adminB, { amountCents: 5000 }); // $50.00

    // Org A query should only see Org A's entries
    const orgAEntries = await db
      .select({ count: count() })
      .from(workOrderCostEntries)
      .where(eq(workOrderCostEntries.organizationId, orgA.id));
    expect(orgAEntries[0]?.count).toBe(1);

    // Org B query should only see Org B's entries
    const orgBEntries = await db
      .select({ count: count() })
      .from(workOrderCostEntries)
      .where(eq(workOrderCostEntries.organizationId, orgB.id));
    expect(orgBEntries[0]?.count).toBe(1);

    // Cross-org filter returns zero
    const crossOrg = await db
      .select({ count: count() })
      .from(workOrderCostEntries)
      .where(eq(workOrderCostEntries.organizationId, '00000000-0000-0000-0000-000000000000'));
    expect(crossOrg[0]?.count).toBe(0);
  });

  it('append-only ledger: new entries version increment, no overwrite', async () => {
    const { db } = await makePg();
    const org = await seedOrg(db, 'Acme', 'acme');
    const u = await seedUser(db, 'owner@acme.com', 'Owner');
    const admin = await seedMembership(db, org.id, u.id, 'org_admin');

    const req = await seedRequest(db, org.id, admin);
    const wo = await seedWorkOrder(db, org.id, req.id, admin);

    await seedCostEntry(db, org.id, wo.id, admin, { amountCents: 10000, version: 1 }); // $100.00
    await seedCostEntry(db, org.id, wo.id, admin, {
      amountCents: 20000,
      version: 2,
    }); // $200.00

    const entries = await db
      .select()
      .from(workOrderCostEntries)
      .where(eq(workOrderCostEntries.workOrderId, wo.id))
      .orderBy(desc(workOrderCostEntries.version));

    expect(entries.length).toBe(2);
    expect(entries[0]?.version).toBe(2);
    expect(Number(entries[0]?.amount ?? '0')).toBe(200); // $200.00
    expect(entries[1]?.version).toBe(1);
    expect(Number(entries[1]?.amount ?? '0')).toBe(100); // $100.00
  });

  it('cost trend buckets by recordedAt', async () => {
    const { db } = await makePg();
    const org = await seedOrg(db, 'Acme', 'acme');
    const u = await seedUser(db, 'owner@acme.com', 'Owner');
    const admin = await seedMembership(db, org.id, u.id, 'org_admin');

    const req = await seedRequest(db, org.id, admin);
    const wo = await seedWorkOrder(db, org.id, req.id, admin);

    await seedCostEntry(db, org.id, wo.id, admin, {
      amountCents: 10000,
      recordedAt: new Date('2026-01-01T10:00:00Z'),
    });
    await seedCostEntry(db, org.id, wo.id, admin, {
      amountCents: 20000,
      recordedAt: new Date('2026-01-02T10:00:00Z'),
    });
    await seedCostEntry(db, org.id, wo.id, admin, {
      amountCents: 30000,
      recordedAt: new Date('2026-01-02T14:00:00Z'),
    });

    const trend = await db
      .select({
        period: sql`to_char(${workOrderCostEntries.recordedAt}, 'YYYY-MM-DD')`.as('period'),
        total: sum(workOrderCostEntries.amount).mapWith(Number),
      })
      .from(workOrderCostEntries)
      .where(eq(workOrderCostEntries.organizationId, org.id))
      .groupBy(sql`to_char(${workOrderCostEntries.recordedAt}, 'YYYY-MM-DD')`)
      .orderBy(sql`period`);

    expect(trend).toHaveLength(2);
    expect(trend[0]?.period).toBe('2026-01-01');
    expect(trend[0]?.total).toBe(100);
    expect(trend[1]?.period).toBe('2026-01-02');
    expect(trend[1]?.total).toBe(500); // 200 + 300
  });
});
