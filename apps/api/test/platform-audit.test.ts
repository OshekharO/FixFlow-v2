import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/index.js';
import { createDrizzleIdentityStore } from '../src/services/identity/store.js';
import type { Bindings } from '../src/env.js';
import type { FixFlowDb } from '@fixflow/db';

const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '../../../packages/db/drizzle');

const SUPER_ADMIN_ID = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
const REGULAR_USER_ID = 'dddddddd-1111-4111-8111-dddddddddddd';
const ORG_ID = 'bbbbbbbb-1111-4111-8111-bbbbbbbbbbbb';
const AUDIT_ID = 'e5e5e5e5-1111-4111-8111-e5e5e5e5e5e5';
const MEMBERS_ORG_ID = 'cccccccc-1111-4111-8111-cccccccccccc';
const MEMBER_MEMBERSHIP_ID = 'eeeeeeee-1111-4111-8111-eeeeeeeeeeee';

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

async function seed(db: FixFlowDb, platformRole: 'super_admin' | 'user') {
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
    `INSERT INTO "user" (id, name, email, email_verified, platform_role)
     VALUES ('${REGULAR_USER_ID}', 'Regular User', 'user@example.invalid', true, 'user')
     ON CONFLICT (id) DO NOTHING`,
  );
  await db.execute(
    `INSERT INTO audit_logs (id, organization_id, actor_user_id, action, entity_type, entity_id, metadata, ip_address)
     VALUES ('${AUDIT_ID}', '${ORG_ID}', '${SUPER_ADMIN_ID}', 'test.audit_event', 'test_entity', 'test-entity-1', '{"source":"test"}', '127.0.0.1')
     ON CONFLICT (id) DO NOTHING`,
  );
  void platformRole;
}

async function seedMembers(db: FixFlowDb) {
  await db.execute(
    `INSERT INTO "user" (id, name, email, email_verified, platform_role)
     VALUES ('${SUPER_ADMIN_ID}', 'Super Admin', 'admin@example.invalid', true, 'super_admin')
     ON CONFLICT (id) DO NOTHING`,
  );
  await db.execute(
    `INSERT INTO "user" (id, name, email, email_verified, platform_role)
     VALUES ('${REGULAR_USER_ID}', 'Regular User', 'user@example.invalid', true, 'user')
     ON CONFLICT (id) DO NOTHING`,
  );
  await db.execute(
    `INSERT INTO organizations (id, name, slug, status)
     VALUES ('${MEMBERS_ORG_ID}', 'Members Org', 'members-org', 'active')
     ON CONFLICT (id) DO NOTHING`,
  );
  await db.execute(
    `INSERT INTO organization_memberships (id, organization_id, user_id, role, status, joined_at)
     VALUES ('${MEMBER_MEMBERSHIP_ID}', '${MEMBERS_ORG_ID}', '${REGULAR_USER_ID}', 'technician', 'active', now())
     ON CONFLICT (id) DO NOTHING`,
  );
}

const baseEnv: Bindings = {
  APP_ENV: 'development',
  CORS_ORIGINS: 'http://localhost:5173',
};

function makeApp(db: FixFlowDb, userId: string) {
  const identity = createDrizzleIdentityStore(db as unknown as FixFlowDb);
  return createApp({
    resolveUserId: async () => userId,
    getStore: () => identity,
  });
}

describe('Phase 10: Platform audit logs route (PGlite)', () => {
  it('GET /platform/audit-logs returns seeded events with pagination', async () => {
    const db = await makeDb();
    await seed(db, 'super_admin');
    const app = makeApp(db, SUPER_ADMIN_ID);

    const res = await app.request('/api/v1/platform/audit-logs?page=1&pageSize=10', {}, baseEnv);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: Array<{ id: string; action: string; metadata: unknown }>;
      meta: { pagination: { totalItems: number; totalPages: number } };
    };
    expect(body.data).toHaveLength(1);
    expect(body.data[0]!.id).toBe(AUDIT_ID);
    expect(body.data[0]!.action).toBe('test.audit_event');
    expect(body.data[0]!.metadata).toEqual({ source: 'test' });
    expect(body.meta.pagination.totalItems).toBe(1);
    expect(body.meta.pagination.totalPages).toBe(1);
  });

  it('platform can list members and deactivate/reactivate them', async () => {
    const db = await makeDb();
    await seedMembers(db);
    const app = makeApp(db, SUPER_ADMIN_ID);

    const listRes = await app.request(
      `/api/v1/platform/organizations/${MEMBERS_ORG_ID}/members`,
      {},
      baseEnv,
    );
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as {
      data: { members: Array<{ id: string; userId: string; status: string }> };
    };
    expect(listBody.data.members).toHaveLength(1);
    expect(listBody.data.members[0]!.id).toBe(MEMBER_MEMBERSHIP_ID);
    expect(listBody.data.members[0]!.userId).toBe(REGULAR_USER_ID);
    expect(listBody.data.members[0]!.status).toBe('active');

    const deactivateRes = await app.request(
      `/api/v1/platform/organizations/${MEMBERS_ORG_ID}/members/${MEMBER_MEMBERSHIP_ID}/deactivate`,
      { method: 'POST' },
      baseEnv,
    );
    expect(deactivateRes.status).toBe(200);
    const deactivateBody = (await deactivateRes.json()) as {
      data: { membership: { status: string } };
    };
    expect(deactivateBody.data.membership.status).toBe('suspended');

    const reactivateRes = await app.request(
      `/api/v1/platform/organizations/${MEMBERS_ORG_ID}/members/${MEMBER_MEMBERSHIP_ID}/reactivate`,
      { method: 'POST' },
      baseEnv,
    );
    expect(reactivateRes.status).toBe(200);
    const reactivateBody = (await reactivateRes.json()) as {
      data: { membership: { status: string } };
    };
    expect(reactivateBody.data.membership.status).toBe('active');
  });

  it('GET /platform/audit-logs rejects non-super-admin users', async () => {
    const db = await makeDb();
    await seed(db, 'user');
    const app = makeApp(db, REGULAR_USER_ID);

    const res = await app.request('/api/v1/platform/audit-logs?page=1&pageSize=10', {}, baseEnv);
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe('forbidden');
  });
});
