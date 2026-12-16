/**
 * Provider-independent attachment storage port (docs/STORAGE_STRATEGY.md).
 * Business code depends only on this interface. `upload`/`download` are
 * server-side byte transfers (tests, scripts); browser flows use
 * presigned URLs so bytes never proxy through the Worker.
 */
export interface StoredObjectMetadata {
  key: string;
  sizeBytes: number;
  contentType: string | null;
  etag: string | null;
  lastModified: string | null;
}

export interface UploadInput {
  key: string;
  body: Uint8Array | string;
  contentType: string;
}

export interface DownloadResult {
  body: Uint8Array;
  contentType: string | null;
  etag: string | null;
}

export interface PresignedOptions {
  expiresSec: number;
  contentType?: string;
  downloadName?: string;
}

export interface AttachmentStorage {
  upload(input: UploadInput): Promise<void>;
  download(key: string): Promise<DownloadResult | null>;
  delete(key: string): Promise<void>;
  getMetadata(key: string): Promise<StoredObjectMetadata | null>;
  createUploadUrl(key: string, opts: PresignedOptions): Promise<string>;
  createDownloadUrl(key: string, opts: PresignedOptions): Promise<string>;
}

export class StorageError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'StorageError';
    this.status = status;
  }
}
