/**
 * Local CLI database connectivity check: `npm run db:ping` (in packages/db).
 * Loads the repo-root .env if present (local dev only). Prints no secrets.
 */
import { existsSync } from 'node:fs';
import { createDb, pingDb } from './client.js';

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
if (!url) {
  console.error('db:ping FAIL — neither DIRECT_URL nor DATABASE_URL is set');
  process.exit(2);
}

const ok = await pingDb(createDb(url), 5000);
console.log(ok ? 'db:ping OK — database reachable' : 'db:ping FAIL — database unreachable');
process.exit(ok ? 0 : 1);
