import {
  type AttachmentStorage,
  type DownloadResult,
  type PresignedOptions,
  type StoredObjectMetadata,
  type UploadInput,
} from './types.js';
import { sha256Hex } from './sigv4.js';

interface MemoryEntry {
  body: Uint8Array;
  contentType: string;
  etag: string;
  updatedAt: Date;
}

/**
 * In-memory adapter for local dev without Neon credentials and for tests.
 * Presigned URLs are inert placeholders (https://memory.invalid/...) —
 * the adapter name is surfaced in API responses so this is never mistaken
 * for live storage. Bytes are reachable via upload/download/getMetadata.
 */
export class MemoryStorage implements AttachmentStorage {
  readonly adapterName = 'memory' as const;
  private readonly objects = new Map<string, MemoryEntry>();

  async upload(input: UploadInput): Promise<void> {
    const bytes =
      typeof input.body === 'string' ? new TextEncoder().encode(input.body) : input.body;
    this.objects.set(input.key, {
      body: new Uint8Array(bytes),
      contentType: input.contentType,
      etag: `"${await sha256Hex(bytes)}"`,
      updatedAt: new Date(),
    });
  }

  async download(key: string): Promise<DownloadResult | null> {
    const entry = this.objects.get(key);
    if (!entry) {
      return null;
    }
    return {
      body: new Uint8Array(entry.body),
      contentType: entry.contentType,
      etag: entry.etag,
    };
  }

  async delete(key: string): Promise<void> {
    this.objects.delete(key);
  }

  async getMetadata(key: string): Promise<StoredObjectMetadata | null> {
    const entry = this.objects.get(key);
    if (!entry) {
      return null;
    }
    return {
      key,
      sizeBytes: entry.body.byteLength,
      contentType: entry.contentType,
      etag: entry.etag,
      lastModified: entry.updatedAt.toISOString(),
    };
  }

  async createUploadUrl(key: string, opts: PresignedOptions): Promise<string> {
    return `https://memory.invalid/upload/${encodeURIComponent(key)}?expires=${opts.expiresSec}`;
  }

  async createDownloadUrl(key: string, opts: PresignedOptions): Promise<string> {
    return `https://memory.invalid/download/${encodeURIComponent(key)}?expires=${opts.expiresSec}`;
  }
}
