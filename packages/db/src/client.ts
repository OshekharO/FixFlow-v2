import { neon } from '@neondatabase/serverless';
import { drizzle, type NeonHttpDatabase } from 'drizzle-orm/neon-http';
import { sql } from 'drizzle-orm';
import * as schema from './schema/index.js';

export type FixFlowDb = NeonHttpDatabase<typeof schema>;

/**
 * Create a request-scoped Drizzle client over Neon's HTTP driver.
 *
 * Driver choice (verified Phase 1, see docs/DECISIONS.md ADR-0011):
 * `drizzle-orm/neon-http` — stateless HTTP queries, ideal for Cloudflare
 * Workers (no persistent connections). Trade-offs documented in
 * STORAGE_STRATEGY/IMPLEMENTATION_STATUS: the HTTP driver does not support
 * interactive multi-statement transactions (`interactive_transactions`
 * are a WebSocket-driver feature). Phase 2 must spike transactions
 * (neon-serverless WebSocket pool vs batch semantics) before relying on
 * them for lifecycle writes; RLS `SET LOCAL` depends on that outcome.
 *
 * The connection string is a server-side secret (Worker secret local /
 * Wrangler secret in production). Never expose it to the browser.
 */
export function createDb(databaseUrl: string): FixFlowDb {
  if (!databaseUrl) {
    throw new Error('createDb: DATABASE_URL is required');
  }
  const sqlClient = neon(databaseUrl);
  return drizzle(sqlClient, { schema });
}

/** Cheap connectivity probe used by GET /ready. Never throws. */
export async function pingDb(db: FixFlowDb, timeoutMs = 2500): Promise<boolean> {
  try {
    await Promise.race([
      db.execute(sql`select 1`),
      new Promise((_, reject) => setTimeout(() => reject(new Error('db ping timeout')), timeoutMs)),
    ]);
    return true;
  } catch {
    return false;
  }
}
