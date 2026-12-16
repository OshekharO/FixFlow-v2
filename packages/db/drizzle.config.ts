import { defineConfig } from 'drizzle-kit';
import { existsSync } from 'node:fs';

// Local dev: pick up repo-root .env when present (never committed).
for (const candidate of ['../../.env', '../../../.env']) {
  if (existsSync(candidate)) {
    try {
      process.loadEnvFile(candidate);
    } catch {
      /* ignore */
    }
    break;
  }
}

const url = process.env.DIRECT_URL ?? process.env.DATABASE_URL;

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/schema/index.ts',
  out: './drizzle',
  dbCredentials: url ? { url } : undefined,
  strict: true,
  verbose: true,
});
