import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/index.js';
import { createDrizzleNotificationsStore } from '../src/services/notifications/store.js';
import { createDrizzleIdentityStore } from '../src/services/identity/store.js';
import type { Bindings } from '../src/env.js';
import type { FixFlowDb } from '@fixflow/db';

const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '../../../packages/db/drizzle');

const SUPER_ADMIN_ID = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
const REGULAR_USER_ID = 'dddddddd-1111-4111-8111-dddddddddddd';
const ORG_ID = 'bbbbbbbb-1111-4111-8111-bbbbbbbbbbbb';
const MEMBERSHIP_ID = 'cccccccc-1111-4111-8111-cccccccccccc';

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

async function seedSuperAdmin(db: FixFlowDb) {
  await db.execute(
    `INSERT INTO organizations (id, name, slug, status)
     VALUES ('${ORG_ID}', 'Test Org', 'test-org', 'active')
     ON CONFLICT (id) DO NOTHING`,
  );
  await db.execute(
    `INSERT INTO "user" (id, name, email, email_verified, platform_role)
     VALUES ('${SUPER_ADMIN_ID}', 'Super Admin', 'admin@example.invalid', true, 'super_admin')
     ON CONFLICT (id) DO NOTHING`,
  );
  await db.execute(
    `INSERT INTO organization_memberships (id, organization_id, user_id, role, status)
     VALUES ('${MEMBERSHIP_ID}', '${ORG_ID}', '${SUPER_ADMIN_ID}', 'org_admin', 'active')
     ON CONFLICT (id) DO NOTHING`,
  );
  await db.execute(
    `INSERT INTO "user" (id, name, email, email_verified, platform_role)
     VALUES ('${REGULAR_USER_ID}', 'Regular User', 'user@example.invalid', true, 'user')
     ON CONFLICT (id) DO NOTHING`,
  );
}

const baseEnv: Bindings = {
  APP_ENV: 'development',
  CORS_ORIGINS: 'http://localhost:5173',
};

function makeApp(db: FixFlowDb) {
  const store = createDrizzleNotificationsStore(db);
  const identity = createDrizzleIdentityStore(db as unknown as FixFlowDb);
  return createApp({
    resolveUserId: async () => SUPER_ADMIN_ID,
    getStore: () => identity,
    getNotificationsStore: () => store,
  });
}

describe('Phase 10: Platform jobs & outbox routes (PGlite)', () => {
  it('GET /platform/jobs returns empty list for new database', async () => {
    const db = await makeDb();
    await seedSuperAdmin(db);
    const app = makeApp(db);

    const res = await app.request('/api/v1/platform/jobs', {}, baseEnv);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: { items: unknown[]; total: number };
    };
    expect(body.data.items).toEqual([]);
    expect(body.data.total).toBe(0);
  });

  it('GET /platform/jobs lists created background jobs with filters', async () => {
    const db = await makeDb();
    await seedSuperAdmin(db);
    const store = createDrizzleNotificationsStore(db);
    const app = makeApp(db);

    await store.createBackgroundJob({
      jobType: 'sla_sweep',
      organizationId: ORG_ID,
      payload: { orgId: ORG_ID },
    });
    await store.createBackgroundJob({
      jobType: 'outbox_process',
      organizationId: null,
      payload: {},
    });

    const res = await app.request(
      '/api/v1/platform/jobs?jobType=sla_sweep&status=pending',
      {},
      baseEnv,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: { items: Array<{ jobType: string; status: string }>; total: number };
    };
    expect(body.data.total).toBe(1);
    expect(body.data.items).toHaveLength(1);
    expect(body.data.items[0]!.jobType).toBe('sla_sweep');
    expect(body.data.items[0]!.status).toBe('pending');
  });

  it('GET /platform/jobs supports cursor pagination', async () => {
    const db = await makeDb();
    await seedSuperAdmin(db);
    const store = createDrizzleNotificationsStore(db);
    const app = makeApp(db);

    await store.createBackgroundJob({
      jobType: 'sla_sweep',
      organizationId: ORG_ID,
      payload: { i: 1 },
    });
    await store.createBackgroundJob({
      jobType: 'sla_sweep',
      organizationId: ORG_ID,
      payload: { i: 2 },
    });
    await store.createBackgroundJob({
      jobType: 'sla_sweep',
      organizationId: ORG_ID,
      payload: { i: 3 },
    });

    const first = await app.request('/api/v1/platform/jobs?jobType=sla_sweep&limit=2', {}, baseEnv);
    const firstBody = (await first.json()) as {
      data: { items: Array<{ id: string }>; total: number };
    };
    expect(firstBody.data.items).toHaveLength(2);
    expect(firstBody.data.total).toBe(3);

    const lastId = firstBody.data.items[1]!.id;
    const second = await app.request(
      `/api/v1/platform/jobs?jobType=sla_sweep&cursor=${lastId}`,
      {},
      baseEnv,
    );
    const secondBody = (await second.json()) as {
      data: { items: Array<{ id: string }>; total: number };
    };
    expect(secondBody.data.items).toHaveLength(1);
    expect(secondBody.data.items[0]!.id).not.toBe(lastId);
  });

  it('POST /platform/outbox/process processes and delivers pending events', async () => {
    const db = await makeDb();
    await seedSuperAdmin(db);
    const store = createDrizzleNotificationsStore(db);
    const app = makeApp(db);

    await store.createOutboxEvent({
      organizationId: ORG_ID,
      eventId: 'evt-process-1',
      eventType: 'request.assigned',
      recipientMembershipId: MEMBERSHIP_ID,
      payload: { requestId: 'req-1' },
    });
    await store.createOutboxEvent({
      organizationId: ORG_ID,
      eventId: 'evt-process-2',
      eventType: 'sla.breached',
      recipientMembershipId: MEMBERSHIP_ID,
      payload: {},
    });

    const res = await app.request('/api/v1/platform/outbox/process', { method: 'POST' }, baseEnv);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: { processed: number; delivered: number; failed: number };
    };
    expect(body.data.processed).toBe(2);
    expect(body.data.delivered).toBe(2);
    expect(body.data.failed).toBe(0);

    // Verify both events are now delivered (none left pending).
    const events = await store.claimDueOutboxEvents({
      organizationId: ORG_ID,
      limit: 10,
    });
    expect(events).toHaveLength(0);
  });

  it('GET /platform/jobs rejects non-super-admin (403)', async () => {
    const db = await makeDb();
    await seedSuperAdmin(db);
    const store = createDrizzleNotificationsStore(db);
    const identity = createDrizzleIdentityStore(db as unknown as FixFlowDb);
    const app = createApp({
      resolveUserId: async () => REGULAR_USER_ID,
      getStore: () => identity,
      getNotificationsStore: () => store,
    });

    const res = await app.request('/api/v1/platform/jobs', {}, baseEnv);
    expect(res.status).toBe(403);
  });
});
