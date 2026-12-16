/**
 * Live Neon Object Storage spike (Phase 1 §8).
 * Run: npm run storage:live-test (from repo root or apps/api).
 * Requires repo-root .env with AWS_ENDPOINT_URL_S3 / AWS_ACCESS_KEY_ID /
 * AWS_SECRET_ACCESS_KEY / AWS_REGION / STORAGE_BUCKET.
 * Exercises real HTTP against the private bucket and prints PASS/FAIL per
 * step. Exits non-zero on any failure. Objects use dev/spike-live/ keys
 * and are deleted at the end (best-effort on failure paths).
 */
import { existsSync } from 'node:fs';
import { NeonS3Storage } from '../src/services/storage/neon-s3.js';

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

const {
  AWS_ENDPOINT_URL_S3,
  AWS_ACCESS_KEY_ID,
  AWS_SECRET_ACCESS_KEY,
  AWS_REGION,
  STORAGE_BUCKET,
} = process.env;

if (!AWS_ENDPOINT_URL_S3 || !AWS_ACCESS_KEY_ID || !AWS_SECRET_ACCESS_KEY || !STORAGE_BUCKET) {
  console.error(
    'storage:live-test SKIP-FAIL — missing storage env (AWS_ENDPOINT_URL_S3, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, STORAGE_BUCKET)',
  );
  process.exit(2);
}

const storage = new NeonS3Storage({
  endpoint: AWS_ENDPOINT_URL_S3,
  bucket: STORAGE_BUCKET,
  region: AWS_REGION ?? 'us-east-2',
  credentials: { accessKeyId: AWS_ACCESS_KEY_ID, secretAccessKey: AWS_SECRET_ACCESS_KEY },
});

const stamp = crypto.randomUUID();
const keyA = `dev/spike-live/${stamp}-a.txt`;
const keyB = `dev/spike-live/${stamp}-b.txt`;
const bodyA = `fixflow spike ${stamp}`;
let failures = 0;

function check(name: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures += 1;
}

try {
  await storage.upload({ key: keyA, body: bodyA, contentType: 'text/plain' });
  check('signed PUT upload', true, keyA);

  const meta = await storage.getMetadata(keyA);
  check(
    'HEAD metadata matches uploaded object',
    meta !== null && meta.sizeBytes === new TextEncoder().encode(bodyA).byteLength,
    meta ? `size=${meta.sizeBytes}` : 'null',
  );

  const unsigned = await fetch(
    `${AWS_ENDPOINT_URL_S3.replace(/\/$/, '')}/${STORAGE_BUCKET}/${keyA}`,
  );
  check(
    'private bucket rejects unsigned GET',
    unsigned.status === 401 || unsigned.status === 403,
    `HTTP ${unsigned.status}`,
  );

  const getUrl = await storage.createDownloadUrl(keyA, { expiresSec: 300 });
  const fetched = await fetch(getUrl);
  const text = fetched.ok ? await fetched.text() : '';
  check(
    'presigned GET round-trip content matches',
    fetched.ok && text === bodyA,
    `HTTP ${fetched.status}`,
  );

  const putUrl = await storage.createUploadUrl(keyB, {
    expiresSec: 300,
    contentType: 'text/plain',
  });
  const putRes = await fetch(putUrl, {
    method: 'PUT',
    headers: { 'Content-Type': 'text/plain' },
    body: 'second object',
  });
  const metaB = await storage.getMetadata(keyB);
  check(
    'presigned PUT upload visible via HEAD',
    putRes.ok && metaB !== null && metaB.sizeBytes === 13,
    `PUT HTTP ${putRes.status}`,
  );

  await storage.delete(keyA);
  check('DELETE removes object', (await storage.getMetadata(keyA)) === null);

  const expiredUrl = await storage.createDownloadUrl(keyB, { expiresSec: 1 });
  await new Promise((resolve) => setTimeout(resolve, 1500));
  const expiredRes = await fetch(expiredUrl);
  check(
    'expired presigned URL is rejected',
    expiredRes.status === 403,
    `HTTP ${expiredRes.status}`,
  );
} catch (err) {
  failures += 1;
  console.log(`FAIL  unexpected error — ${err instanceof Error ? err.message : String(err)}`);
} finally {
  await storage.delete(keyA).catch(() => undefined);
  await storage.delete(keyB).catch(() => undefined);
}

console.log(
  failures === 0 ? 'storage:live-test ALL PASS' : `storage:live-test ${failures} FAILURE(S)`,
);
process.exit(failures === 0 ? 0 : 1);
