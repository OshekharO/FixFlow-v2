import { defineConfig } from '@playwright/test';

/**
 * Phase 2.1 Gate J integration run: Vite dev server (5173, /api proxy to
 * 8787) + workerd smoke Worker (8787, real Better Auth over memory
 * adapters via apps/api/scripts/auth-smoke). No API interception.
 * Excluded from the default viewport run (playwright.config.ts testMatch).
 * Note: the smoke harness needs no .dev.vars (createMemoryAuth defaults a
 * local secret); copy scripts/auth-smoke/.dev.vars.example only if you
 * want to override it.
 */
export default defineConfig({
  testDir: './e2e',
  testMatch: /integration-.*\.spec\.ts/,
  // The Phase 4 multi-role scenario registers three users end to end.
  timeout: 180_000,
  use: { baseURL: 'http://localhost:5173' },
  webServer: [
    {
      command:
        'npx wrangler dev --config scripts/auth-smoke/wrangler.toml --port 8787 --var BETTER_AUTH_URL:http://localhost:8787',
      cwd: '../api',
      url: 'http://127.0.0.1:8787/api/v1/health',
      timeout: 240_000,
      reuseExistingServer: false,
    },
    {
      command: 'npm run dev -- --port 5173 --strictPort',
      url: 'http://localhost:5173',
      timeout: 240_000,
      reuseExistingServer: false,
    },
  ],
});
