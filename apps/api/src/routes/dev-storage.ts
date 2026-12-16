import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import {
  createUploadUrlRequestSchema,
  objectKeyRequestSchema,
  type ApiErrorBody,
} from '@fixflow/shared';
import type { AppEnv } from '../env.js';
import { AppError, failureBody, successBody } from '../lib/errors.js';
import { createStorageFromEnv, storageAdapterName } from '../services/storage/index.js';
import { encodeObjectKey } from '../services/storage/sigv4.js';

const UPLOAD_URL_TTL_SEC = 600;
const DOWNLOAD_URL_TTL_SEC = 300;

/**
 * Phase 1 storage spike surface (docs/STORAGE_STRATEGY.md).
 * Enabled ONLY when STORAGE_DEV_ROUTES=true and APP_ENV != production.
 * There is no auth yet (Phase 2) — these routes must never ship enabled.
 * Business routes (Phase 4) reuse createStorageFromEnv behind auth checks.
 */
export function devStorageRoutes() {
  const routes = new Hono<AppEnv>();

  routes.use(async (c, next) => {
    if (c.env.APP_ENV === 'production' || c.env.STORAGE_DEV_ROUTES !== 'true') {
      return c.json(failureBody('not_found', 'Route not found', c.get('requestId')), 404);
    }
    await next();
  });

  const rejectValidation = (
    details: NonNullable<ApiErrorBody['details']>,
    requestId: string,
    c: { json: (body: unknown, status: number) => Response },
  ): Response =>
    c.json(failureBody('validation_error', 'Validation failed', requestId, details), 422);

  routes.post(
    '/presign-put',
    zValidator('json', createUploadUrlRequestSchema, (result, c) => {
      if (!result.success) {
        return rejectValidation(
          result.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
          c.get('requestId'),
          c,
        );
      }
    }),
    async (c) => {
      const { fileName, contentType, sizeBytes } = c.req.valid('json');
      void sizeBytes;
      const storage = createStorageFromEnv(c.env);
      const sanitized = fileName.replace(/[^A-Za-z0-9._-]/g, '_');
      const key = `dev/spike/${crypto.randomUUID()}-${sanitized}`;
      const uploadUrl = await storage.createUploadUrl(key, {
        expiresSec: UPLOAD_URL_TTL_SEC,
        contentType,
      });
      return c.json(
        successBody(
          {
            key,
            uploadUrl,
            expiresAt: new Date(Date.now() + UPLOAD_URL_TTL_SEC * 1000).toISOString(),
            adapter: storageAdapterName(storage),
          },
          c.get('requestId'),
        ),
        201,
      );
    },
  );

  routes.post(
    '/presign-get',
    zValidator('json', objectKeyRequestSchema, (result, c) => {
      if (!result.success) {
        return rejectValidation(
          result.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
          c.get('requestId'),
          c,
        );
      }
    }),
    async (c) => {
      const { key } = c.req.valid('json');
      const storage = createStorageFromEnv(c.env);
      const downloadUrl = await storage.createDownloadUrl(key, {
        expiresSec: DOWNLOAD_URL_TTL_SEC,
      });
      return c.json(
        successBody(
          {
            key,
            downloadUrl,
            expiresAt: new Date(Date.now() + DOWNLOAD_URL_TTL_SEC * 1000).toISOString(),
            adapter: storageAdapterName(storage),
            encodedKey: encodeObjectKey(key),
          },
          c.get('requestId'),
        ),
      );
    },
  );

  routes.post(
    '/complete',
    zValidator('json', objectKeyRequestSchema, (result, c) => {
      if (!result.success) {
        return rejectValidation(
          result.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
          c.get('requestId'),
          c,
        );
      }
    }),
    async (c) => {
      const { key } = c.req.valid('json');
      const storage = createStorageFromEnv(c.env);
      let metadata;
      try {
        metadata = await storage.getMetadata(key);
      } catch {
        throw new AppError('storage_unavailable', 'Storage metadata check failed');
      }
      if (!metadata) {
        throw new AppError('not_found', 'Object not found in storage');
      }
      return c.json(successBody(metadata, c.get('requestId')));
    },
  );

  routes.delete(
    '/',
    zValidator('json', objectKeyRequestSchema, (result, c) => {
      if (!result.success) {
        return rejectValidation(
          result.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
          c.get('requestId'),
          c,
        );
      }
    }),
    async (c) => {
      const { key } = c.req.valid('json');
      const storage = createStorageFromEnv(c.env);
      try {
        await storage.delete(key);
      } catch {
        throw new AppError('storage_unavailable', 'Storage delete failed');
      }
      return c.json(successBody({ key, deleted: true }, c.get('requestId')));
    },
  );

  return routes;
}
