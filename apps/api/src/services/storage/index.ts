import type { Bindings } from '../../env.js';
import { MemoryStorage } from './memory.js';
import { NeonS3Storage } from './neon-s3.js';
import type { AttachmentStorage } from './types.js';

export { NeonS3Storage } from './neon-s3.js';
export { MemoryStorage } from './memory.js';
export * from './types.js';

let memorySingleton: MemoryStorage | null = null;

/** Shared memory instance so dev-spike presign/complete calls see one store. */
export function getMemoryStorage(): MemoryStorage {
  memorySingleton ??= new MemoryStorage();
  return memorySingleton;
}

export type StorageAdapterName = 'neon-s3' | 'memory';

export function storageAdapterName(storage: AttachmentStorage): StorageAdapterName {
  return storage instanceof NeonS3Storage ? 'neon-s3' : 'memory';
}

/**
 * Neon S3 adapter when storage env is fully configured; memory adapter
 * otherwise (local dev/tests). The chosen adapter is always surfaced to
 * callers so a memory fallback can never masquerade as live storage.
 */
export function createStorageFromEnv(env: Bindings): AttachmentStorage {
  if (
    env.AWS_ENDPOINT_URL_S3 &&
    env.AWS_ACCESS_KEY_ID &&
    env.AWS_SECRET_ACCESS_KEY &&
    env.STORAGE_BUCKET
  ) {
    return new NeonS3Storage({
      endpoint: env.AWS_ENDPOINT_URL_S3,
      bucket: env.STORAGE_BUCKET,
      region: env.AWS_REGION ?? 'us-east-2',
      credentials: {
        accessKeyId: env.AWS_ACCESS_KEY_ID,
        secretAccessKey: env.AWS_SECRET_ACCESS_KEY,
      },
    });
  }
  return getMemoryStorage();
}
