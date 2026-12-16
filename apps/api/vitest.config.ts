import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts', 'src/**/*.test.ts'],
    // PGlite (embedded Postgres) startup under parallel file load
    // legitimately exceeds the 5s default; assertions are unchanged.
    testTimeout: 30000,
  },
});
