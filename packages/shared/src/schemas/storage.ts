import { z } from 'zod';

/**
 * Attachment transfer contracts (docs/API_DESIGN.md §7, STORAGE_STRATEGY.md).
 * Business attachment endpoints land in Phase 4; Phase 1 ships the schema
 * and the dev-only spike routes that exercise it.
 */
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

/** MIME types accepted for attachments in v1 (never trust browser input alone). */
export const ALLOWED_ATTACHMENT_CONTENT_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
  'text/plain',
] as const;

export const createUploadUrlRequestSchema = z.object({
  fileName: z.string().min(1).max(255),
  contentType: z.enum(ALLOWED_ATTACHMENT_CONTENT_TYPES),
  sizeBytes: z.number().int().positive().max(MAX_ATTACHMENT_BYTES),
});
export type CreateUploadUrlRequest = z.infer<typeof createUploadUrlRequestSchema>;

export const createUploadUrlResponseSchema = z.object({
  key: z.string(),
  uploadUrl: z.string(),
  expiresAt: z.string(),
  adapter: z.enum(['neon-s3', 'memory']),
});
export type CreateUploadUrlResponse = z.infer<typeof createUploadUrlResponseSchema>;

export const objectKeyRequestSchema = z.object({
  key: z.string().min(1).max(512),
});
export type ObjectKeyRequest = z.infer<typeof objectKeyRequestSchema>;

export const objectMetadataResponseSchema = z.object({
  key: z.string(),
  sizeBytes: z.number(),
  contentType: z.string().nullable(),
  etag: z.string().nullable(),
  lastModified: z.string().nullable(),
});
export type ObjectMetadataResponse = z.infer<typeof objectMetadataResponseSchema>;
