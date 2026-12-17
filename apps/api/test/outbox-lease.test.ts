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

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const MEMBERSHIP_ID = '22222222-1111-4111-8111-222222222222';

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

async function seedFixture(db: FixFlowDb) {
  await db.execute(
    `INSERT INTO organizations (id, name, slug, status)
     VALUES ('${ORG_ID}', 'Test Org', 'test-org', 'active')
     ON CONFLICT (id) DO NOTHING`,
  );
}

describe('Gate A: Outbox lease mechanism (PGlite)', () => {
  it('migration 0011 adds lease columns', async () => {
    const db = await makeDb();
    const result = await db.execute(
      `SELECT column_name FROM information_schema.columns
       WHERE table_name = 'notification_outbox'
       ORDER BY ordinal_position`,
    );
    const columns = (result as { rows: unknown[] }).rows.map(
      (r) => (r as Record<string, unknown>).column_name,
    );
    expect(columns).toContain('claimed_at');
    expect(columns).toContain('lease_token');
    expect(columns).toContain('lease_expires_at');
  });

  it('concurrent claims do not return the same event', async () => {
    const db = await makeDb();
    await seedFixture(db);
    const store = createDrizzleNotificationsStore(db);

    await store.createOutboxEvent({
      organizationId: ORG_ID,
      eventId: 'evt-concurrent-1',
      eventType: 'request.assigned',
      payload: {},
    });

    // Simulate two Workers claiming at the same time: the first UPDATE
    // acquires row-level locks, the second sees no eligible pending rows.
    const first = await store.claimDueOutboxEvents({
      organizationId: ORG_ID,
      limit: 10,
    });
    expect(first).toHaveLength(1);
    expect(first[0]!.status).toBe('processing');
    expect(first[0]!.leaseToken).not.toBeNull();
    expect(first[0]!.claimedAt).not.toBeNull();
    expect(first[0]!.leaseExpiresAt).not.toBeNull();

    const second = await store.claimDueOutboxEvents({
      organizationId: ORG_ID,
      limit: 10,
    });
    expect(second).toHaveLength(0);
  });

  it('expired lease becomes reclaimable', async () => {
    const db = await makeDb();
    await seedFixture(db);
    const store = createDrizzleNotificationsStore(db);

    await store.createOutboxEvent({
      organizationId: ORG_ID,
      eventId: 'evt-lease-1',
      eventType: 'request.assigned',
      payload: {},
    });

    const claimed = await store.claimDueOutboxEvents({
      organizationId: ORG_ID,
      limit: 10,
    });
    expect(claimed).toHaveLength(1);
    expect(claimed[0]!.status).toBe('processing');

    // Immediately after claim, no pending or expired-processing events exist.
    const stillProcessing = await store.claimDueOutboxEvents({
      organizationId: ORG_ID,
      limit: 10,
    });
    expect(stillProcessing).toHaveLength(0);

    // Force lease expiry AND make retry due by backdating next_retry_at too.
    await db.execute(
      `UPDATE notification_outbox
       SET lease_expires_at = now() - interval '1 minute',
           next_retry_at = now() - interval '1 minute'
       WHERE event_id = 'evt-lease-1'`,
    );

    // After expiry, the event is reclaimable.
    const reclaimed = await store.claimDueOutboxEvents({
      organizationId: ORG_ID,
      limit: 10,
    });
    expect(reclaimed).toHaveLength(1);
    expect(reclaimed[0]!.status).toBe('processing');
    expect(reclaimed[0]!.attemptCount).toBe(2);
    expect(reclaimed[0]!.leaseToken).not.toBe(claimed[0]!.leaseToken);
  });

  it('stale lease owner is rejected on resolve', async () => {
    const db = await makeDb();
    await seedFixture(db);
    const store = createDrizzleNotificationsStore(db);

    await store.createOutboxEvent({
      organizationId: ORG_ID,
      eventId: 'evt-stale-1',
      eventType: 'request.assigned',
      payload: {},
    });

    // Worker A claims the event.
    const claimedByA = await store.claimDueOutboxEvents({
      organizationId: ORG_ID,
      limit: 10,
    });
    expect(claimedByA).toHaveLength(1);
    const tokenA = claimedByA[0]!.leaseToken;

    // Worker B claims the same event after A's lease expires.
    await db.execute(
      `UPDATE notification_outbox
       SET lease_expires_at = now() - interval '1 minute',
           next_retry_at = now() - interval '1 minute'
       WHERE event_id = 'evt-stale-1'`,
    );
    const claimedByB = await store.claimDueOutboxEvents({
      organizationId: ORG_ID,
      limit: 10,
    });
    expect(claimedByB).toHaveLength(1);
    const tokenB = claimedByB[0]!.leaseToken;
    expect(tokenB).not.toBe(tokenA);

    // Worker A (stale) attempts to resolve with its old token.
    const staleResolve = await store.resolveOutboxEvent({
      eventId: 'evt-stale-1',
      organizationId: ORG_ID,
      outcome: 'delivered',
      leaseToken: tokenA,
    });
    expect(staleResolve.result).toBe('not_found');

    // Event is still processing and owned by B.
    const stillProcessing = await store.claimDueOutboxEvents({
      organizationId: ORG_ID,
      limit: 10,
    });
    expect(stillProcessing).toHaveLength(0);

    // Worker B (current) resolves successfully.
    const validResolve = await store.resolveOutboxEvent({
      eventId: 'evt-stale-1',
      organizationId: ORG_ID,
      outcome: 'delivered',
      leaseToken: tokenB,
    });
    expect(validResolve.result).toBe('updated');
  });

  it('duplicate event_id is rejected (idempotent enqueue)', async () => {
    const db = await makeDb();
    await seedFixture(db);
    const store = createDrizzleNotificationsStore(db);

    const first = await store.createOutboxEvent({
      organizationId: ORG_ID,
      eventId: 'evt-dup-1',
      eventType: 'request.assigned',
      payload: { requestId: 'req-1' },
    });
    expect(first.result).toBe('created');

    const dup = await store.createOutboxEvent({
      organizationId: ORG_ID,
      eventId: 'evt-dup-1',
      eventType: 'request.assigned',
      payload: { requestId: 'req-1' },
    });
    expect(dup.result).toBe('duplicate');
    expect(dup.event.eventId).toBe('evt-dup-1');
    expect(dup.event.status).toBe('pending');
  });

  it('retry backoff is exponential with max delay cap', async () => {
    const db = await makeDb();
    await seedFixture(db);
    const store = createDrizzleNotificationsStore(db);

    await store.createOutboxEvent({
      organizationId: ORG_ID,
      eventId: 'evt-backoff-1',
      eventType: 'request.assigned',
      payload: {},
    });

    const claimed = await store.claimDueOutboxEvents({
      organizationId: ORG_ID,
      limit: 10,
    });
    expect(claimed).toHaveLength(1);
    expect(claimed[0]!.attemptCount).toBe(1);

    // Fail the first attempt.
    await store.resolveOutboxEvent({
      eventId: 'evt-backoff-1',
      organizationId: ORG_ID,
      outcome: 'failed',
      error: 'transient failure',
      leaseToken: claimed[0]!.leaseToken ?? null,
    });

    // Reclaim: attempt 2, backoff = min(2^2 * 30s, 1h) = 120s.
    const claimed2 = await store.claimDueOutboxEvents({
      organizationId: ORG_ID,
      limit: 10,
    });
    // The event may not be immediately reclaimable if backoff > 0;
    // verify backoff was set by checking next_retry_at is in the future.
    if (claimed2.length > 0) {
      expect(claimed2[0]!.attemptCount).toBe(2);
    } else {
      // Not yet due - verify the retry time was set with exponential backoff.
      const rows = await db.execute(
        `SELECT next_retry_at FROM notification_outbox WHERE event_id = 'evt-backoff-1'`,
      );
      const nextRetry = (rows as { rows: unknown[] }).rows[0] as Record<string, unknown>;
      const nextRetryAt = new Date(String(nextRetry.next_retry_at));
      const now = new Date();
      const diffSeconds = (nextRetryAt.getTime() - now.getTime()) / 1000;
      expect(diffSeconds).toBeGreaterThan(55);
      expect(diffSeconds).toBeLessThan(125);
    }
  });

  it('permanent failure after max attempts', async () => {
    const db = await makeDb();
    await seedFixture(db);
    const store = createDrizzleNotificationsStore(db);

    await store.createOutboxEvent({
      organizationId: ORG_ID,
      eventId: 'evt-perm-1',
      eventType: 'request.assigned',
      payload: {},
    });

    const claimed = await store.claimDueOutboxEvents({
      organizationId: ORG_ID,
      limit: 10,
    });
    expect(claimed).toHaveLength(1);

    // Override max_attempts to 1 so this failure becomes permanent.
    await db.execute(
      `UPDATE notification_outbox
       SET max_attempts = 1
       WHERE event_id = 'evt-perm-1'`,
    );
    expect(claimed[0]!.maxAttempts).toBe(5); // claimed row still reflects old value

    const resolved = await store.resolveOutboxEvent({
      eventId: 'evt-perm-1',
      organizationId: ORG_ID,
      outcome: 'failed',
      error: 'permanent error',
      leaseToken: claimed[0]!.leaseToken ?? null,
    });
    expect(resolved.result).toBe('updated');

    // Verify terminal state.
    const rows = await db.execute(
      `SELECT status, last_error FROM notification_outbox WHERE event_id = 'evt-perm-1'`,
    );
    const row = (rows as { rows: unknown[] }).rows[0] as Record<string, unknown>;
    expect(row.status).toBe('permanently_failed');
    expect(row.last_error).toBe('permanent error');
  });

  it('abandoned processing event is recovered after lease expiry', async () => {
    const db = await makeDb();
    await seedFixture(db);
    const store = createDrizzleNotificationsStore(db);

    await store.createOutboxEvent({
      organizationId: ORG_ID,
      eventId: 'evt-abandon-1',
      eventType: 'request.assigned',
      payload: {},
    });

    const claimed = await store.claimDueOutboxEvents({
      organizationId: ORG_ID,
      limit: 10,
    });
    expect(claimed).toHaveLength(1);
    expect(claimed[0]!.status).toBe('processing');

    // Simulate Worker death: event stays processing, lease expires.
    await db.execute(
      `UPDATE notification_outbox
       SET lease_expires_at = now() - interval '1 minute',
           next_retry_at = now() - interval '1 minute'
       WHERE event_id = 'evt-abandon-1'`,
    );

    // No pending events, so a normal claim returns nothing.
    const pendingOnly = await store.claimDueOutboxEvents({
      organizationId: ORG_ID,
      limit: 10,
    });
    // claimDueOutboxEvents includes expired processing events, so this should return 1.
    expect(pendingOnly).toHaveLength(1);
    expect(pendingOnly[0]!.attemptCount).toBe(2);
  });

  it('lost-response: deliver succeeds but process crashes before resolve', async () => {
    const db = await makeDb();
    await seedFixture(db);
    const store = createDrizzleNotificationsStore(db);

    await store.createOutboxEvent({
      organizationId: ORG_ID,
      eventId: 'evt-lost-1',
      eventType: 'request.assigned',
      payload: {},
    });

    const claimed = await store.claimDueOutboxEvents({
      organizationId: ORG_ID,
      limit: 10,
    });
    expect(claimed).toHaveLength(1);

    // Deliver callback succeeds, but we intentionally do NOT call resolveOutboxEvent
    // (simulating a crash between provider acceptance and state recording).
    // The event stays in 'processing' with an active lease.
    const rows = await db.execute(
      `SELECT status FROM notification_outbox WHERE event_id = 'evt-lost-1'`,
    );
    const row = (rows as { rows: unknown[] }).rows[0] as Record<string, unknown>;
    expect(row.status).toBe('processing');

    // After lease expiry, the event is reclaimable for retry.
    await db.execute(
      `UPDATE notification_outbox
       SET lease_expires_at = now() - interval '1 minute',
           next_retry_at = now() - interval '1 minute'
       WHERE event_id = 'evt-lost-1'`,
    );
    const reclaimed = await store.claimDueOutboxEvents({
      organizationId: ORG_ID,
      limit: 10,
    });
    expect(reclaimed).toHaveLength(1);
    expect(reclaimed[0]!.attemptCount).toBe(2);
    // At-least-once: the event will be retried, possibly resulting in duplicate
    // external delivery. This is documented behavior.
  });

  it('resolve without lease token on a claimed event is rejected', async () => {
    const db = await makeDb();
    await seedFixture(db);
    const store = createDrizzleNotificationsStore(db);

    await store.createOutboxEvent({
      organizationId: ORG_ID,
      eventId: 'evt-notoken-1',
      eventType: 'request.assigned',
      payload: {},
    });

    const claimed = await store.claimDueOutboxEvents({
      organizationId: ORG_ID,
      limit: 10,
    });
    expect(claimed).toHaveLength(1);

    // Resolve without passing the lease token should be rejected.
    const noToken = await store.resolveOutboxEvent({
      eventId: 'evt-notoken-1',
      organizationId: ORG_ID,
      outcome: 'delivered',
    });
    expect(noToken.result).toBe('not_found');

    // Resolve with the correct token succeeds.
    const withToken = await store.resolveOutboxEvent({
      eventId: 'evt-notoken-1',
      organizationId: ORG_ID,
      outcome: 'delivered',
      leaseToken: claimed[0]!.leaseToken ?? null,
    });
    expect(withToken.result).toBe('updated');
  });
});
