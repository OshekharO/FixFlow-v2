import { createApp } from '../../src/index.js';
import { createMemoryAuth } from '../../src/services/auth.js';
import { CapturingMailer } from '../../src/services/mailer.js';
import { MemoryIdentityStore } from '../../src/services/identity/memory-store.js';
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
        getAuth: async () => auth,
      }),
    );
  }
  return appPromise;
}

export default {
  async fetch(request: Request, env: Bindings, ctx: ExecutionContext) {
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
