import {
  StorageError,
  type AttachmentStorage,
  type DownloadResult,
  type PresignedOptions,
  type StoredObjectMetadata,
  type UploadInput,
} from './types.js';
import {
  encodeObjectKey,
  presignUrl,
  sha256Hex,
  signRequest,
  type SigV4Credentials,
} from './sigv4.js';

export interface NeonS3Config {
  endpoint: string;
  bucket: string;
  region: string;
  credentials: SigV4Credentials;
  /** Injectable for tests; defaults to global fetch (Workers/Node). */
  fetchFn?: typeof fetch;
}

/**
 * Neon Object Storage adapter: S3 subset, path-style addressing, SigV4.
 * Endpoint shape: https://<branch-id>.storage.<cluster>.<region>.aws.neon.tech
 * Object URL: <endpoint>/<bucket>/<key>
 */
export class NeonS3Storage implements AttachmentStorage {
  readonly adapterName = 'neon-s3' as const;
  private readonly config: NeonS3Config;
  private readonly fetchFn: typeof fetch;

  constructor(config: NeonS3Config) {
    this.config = config;
    this.fetchFn = config.fetchFn ?? fetch;
  }

  private objectUrl(key: string): string {
    const endpoint = this.config.endpoint.replace(/\/$/, '');
    return `${endpoint}/${this.config.bucket}/${encodeObjectKey(key)}`;
  }

  private async signedFetch(
    method: string,
    key: string,
    init: { body?: Uint8Array | string; contentType?: string } = {},
  ): Promise<Response> {
    const url = this.objectUrl(key);
    const bodyHash = await sha256Hex(init.body ?? '');
    const headers = await signRequest({
      method,
      url,
      credentials: this.config.credentials,
      region: this.config.region,
      bodyHash,
      ...(init.contentType ? { headers: { 'content-type': init.contentType } } : {}),
    });
    return this.fetchFn(url, {
      method,
      headers,
      ...(init.body !== undefined ? { body: init.body as BodyInit } : {}),
    });
  }

  async upload(input: UploadInput): Promise<void> {
    const res = await this.signedFetch('PUT', input.key, {
      body: input.body,
      contentType: input.contentType,
    });
    if (!res.ok) {
      throw new StorageError(`upload failed for ${input.key}: HTTP ${res.status}`, res.status);
    }
  }

  async download(key: string): Promise<DownloadResult | null> {
    const res = await this.signedFetch('GET', key);
    if (res.status === 404) {
      return null;
    }
    if (!res.ok) {
      throw new StorageError(`download failed for ${key}: HTTP ${res.status}`, res.status);
    }
    return {
      body: new Uint8Array(await res.arrayBuffer()),
      contentType: res.headers.get('content-type'),
      etag: res.headers.get('etag'),
    };
  }

  async delete(key: string): Promise<void> {
    const res = await this.signedFetch('DELETE', key);
    if (!res.ok && res.status !== 404) {
      throw new StorageError(`delete failed for ${key}: HTTP ${res.status}`, res.status);
    }
  }

  async getMetadata(key: string): Promise<StoredObjectMetadata | null> {
    const res = await this.signedFetch('HEAD', key);
    if (res.status === 404) {
      return null;
    }
    if (!res.ok) {
      throw new StorageError(`head failed for ${key}: HTTP ${res.status}`, res.status);
    }
    const sizeHeader = res.headers.get('content-length');
    return {
      key,
      sizeBytes: sizeHeader ? Number(sizeHeader) : 0,
      contentType: res.headers.get('content-type'),
      etag: res.headers.get('etag'),
      lastModified: res.headers.get('last-modified'),
    };
  }

  async createUploadUrl(key: string, opts: PresignedOptions): Promise<string> {
    if (!opts.contentType) {
      throw new StorageError('createUploadUrl requires contentType', 400);
    }
    return presignUrl({
      method: 'PUT',
      url: this.objectUrl(key),
      credentials: this.config.credentials,
      region: this.config.region,
      expiresSec: opts.expiresSec,
      contentType: opts.contentType,
    });
  }

  async createDownloadUrl(key: string, opts: PresignedOptions): Promise<string> {
    return presignUrl({
      method: 'GET',
      url: this.objectUrl(key),
      credentials: this.config.credentials,
      region: this.config.region,
      expiresSec: opts.expiresSec,
      ...(opts.downloadName
        ? {
            extraQuery: {
              'response-content-disposition': `attachment; filename="${opts.downloadName}"`,
            },
          }
        : {}),
    });
  }
}
