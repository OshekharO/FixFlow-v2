import { createApp } from '../../src/index.js';
import { createMemoryAuth } from '../../src/services/auth.js';
import { CapturingMailer } from '../../src/services/mailer.js';
import { MemoryIdentityStore } from '../../src/services/identity/memory-store.js';
import { MemoryRequestsStore } from '../../src/services/requests/memory-store.js';
import { MemoryWorkOrdersStore } from '../../src/services/work-orders/memory-store.js';
import { ORGANIZATION_ROLES } from '@fixflow/shared';
import type { Bindings } from '../../src/env.js';

/**
 * Phase 2.1 Gate A smoke harness — NOT production wiring.
 *
 * Runs the real createApp() + real Better Auth (memory adapter) under the
 * real workerd runtime via `wrangler dev` (see wrangler.toml in this
 * folder) so password-hashing cost and session-cookie behavior can be
 * measured in the Workers runtime instead of inferred from Node tests.
 *
 * The memory identity store is a separate in-memory DB from Better Auth's
 * memory adapter, so after a successful sign-up this harness seeds the
 * store profile from the sign-up response user (in production both read
 * the same `user` table). Everything else is production code path.
 */

const store = new MemoryIdentityStore();
const requestsStore = new MemoryRequestsStore();
const workOrdersStore = new MemoryWorkOrdersStore(requestsStore);
const mailer = new CapturingMailer();

let appPromise: Promise<ReturnType<typeof createApp>> | null = null;

async function getApp(env: Bindings) {
  if (!appPromise) {
    const auth = await createMemoryAuth({
      env,
      mailer,
      audit: (entry) => store.appendAudit(entry),
    });
    appPromise = Promise.resolve(
      createApp({
        getStore: () => store,
        getRequestsStore: () => requestsStore,
        getWorkOrdersStore: () => workOrdersStore,
        getAuth: async () => auth,
      }),
    );
  }
  return appPromise;
}

export default {
  async fetch(request: Request, env: Bindings, ctx: ExecutionContext) {
    const url = new URL(request.url);
    // Harness-only seam (never in production wiring): browser integration
    // tests register second users via real sign-up, then seed their org
    // membership here so multi-role flows run end to end. Guarded by the
    // SMOKE_SEED var, which only the smoke wrangler.toml sets.
    if (
      request.method === 'POST' &&
      url.pathname === '/__smoke/seed-membership' &&
      env.SMOKE_SEED === 'true'
    ) {
      const body = (await request.json().catch(() => null)) as {
        organizationId?: string;
        userId?: string;
        role?: string;
      } | null;
      const role = body?.role;
      if (
        !body?.organizationId ||
        !body?.userId ||
        !role ||
        !(ORGANIZATION_ROLES as readonly string[]).includes(role)
      ) {
        return Response.json(
          { error: 'organizationId, userId, and a valid role are required' },
          { status: 400 },
        );
      }
      if (!store.organizations.has(body.organizationId)) {
        return Response.json({ error: 'organization not found in harness store' }, { status: 404 });
      }
      const now = new Date();
      const membershipId = crypto.randomUUID();
      store.memberships.set(membershipId, {
        id: membershipId,
        organizationId: body.organizationId,
        userId: body.userId,
        role: role as (typeof ORGANIZATION_ROLES)[number],
        status: 'active',
        joinedAt: now,
        createdAt: now,
        updatedAt: now,
      });
      return Response.json({ membershipId }, { status: 201 });
    }
    const app = await getApp(env);
    const res = await app.fetch(request, env, ctx);
    if (
      request.method === 'POST' &&
      request.url.endsWith('/auth/sign-up/email') &&
      res.status < 300
    ) {
      const body: unknown = await res
        .clone()
        .json()
        .catch(() => null);
      const user = (body as { user?: { id?: string; email?: string; name?: string } } | null)?.user;
      if (user?.id && user.email) {
        store.seedUser({
          id: user.id,
          email: user.email,
          name: user.name ?? '',
          emailVerified: false,
          platformRole: 'user',
          deactivatedAt: null,
        });
      }
    }
    return res;
  },
};
