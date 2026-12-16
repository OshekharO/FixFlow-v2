import { defineConfig } from '@playwright/test';

/**
 * Viewport evidence run (Phase 1 §5): builds the production bundle and
 * serves it via `vite preview`, then checks for horizontal overflow at
 * 320/375/768/1024/1440/1920px and captures screenshots to test-results/.
 * Requires: npx playwright install chromium (one-time, ~170 MB).
 */
export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  use: {
    baseURL: 'http://localhost:4173',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'npm run build && npm run preview',
    url: 'http://localhost:4173',
    reuseExistingServer: false,
    timeout: 240_000,
  },
});
