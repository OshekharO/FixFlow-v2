import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import {
  PERMISSIONS,
  createAssetCategoryRequestSchema,
  createAssetRequestSchema,
  listAssetsQuerySchema,
  updateAssetRequestSchema,
  type AssetCategoryResponse,
} from '@fixflow/shared';
import type { Context } from 'hono';
import type { AppEnv } from '../env.js';
import type { AppDeps } from '../deps.js';
import { AppError, failureBody, successBody } from '../lib/errors.js';
import { requireAuth, requirePermission, tenantContext } from '../middleware/auth.js';
import { clientIp } from '../middleware/rate-limit.js';
import { assetToJson } from '../lib/serialize.js';
import type { AssetsStore } from '../services/assets/store.js';

/**
 * Phase 6 asset routes (mounted at /api/v1/assets). Behind
 * requireAuth -> tenantContext -> requirePermission(assetsView/assetsManage).
 * All reads/writes are scoped by organization_id (tenant isolation).
 * Invisible assets answer 404.
 */

const rejectValidation = (
  details: Array<{ path: string; message: string }>,
  requestId: string,
  c: { json: (body: unknown, status: number) => Response },
): Response =>
  c.json(failureBody('validation_error', 'Validation failed', requestId, details), 422);

const validate = <T extends z.ZodTypeAny>(schema: T) =>
  zValidator('json', schema, (result, c) => {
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
  });

const uuidParam = z.uuid();

function getAssetsStore(deps: AppDeps, c: Context<AppEnv>): AssetsStore {
  const store = deps.getAssetsStore?.(c.env) ?? null;
  if (!store) {
    throw new AppError('database_unavailable', 'Database is not configured', 503);
  }
  return store;
}

export function assetsRoutes(deps: AppDeps) {
  const routes = new Hono<AppEnv>();
  routes.use('*', requireAuth(deps), tenantContext(deps));

  // ---------- Asset categories ----------

  routes.get('/categories', requirePermission(PERMISSIONS.assetsView), async (c) => {
    const tenant = c.get('tenant')!;
    const store = getAssetsStore(deps, c);
    // Asset categories are exposed through the assets store for now;
    // the pm store shares the same underlying tables.
    const items = (await store.listAssetCategories?.({
      organizationId: tenant.organization.id,
      limit: 100,
      offset: 0,
    })) ?? { items: [], total: 0 };
    return c.json(
      successBody(
        { items: items.items.map(assetCategoryToJson), total: items.total },
        c.get('requestId'),
      ),
    );
  });

  routes.post(
    '/categories',
    requirePermission(PERMISSIONS.assetsManage),
    validate(createAssetCategoryRequestSchema),
    async (c) => {
      const tenant = c.get('tenant')!;
      const body = c.req.valid('json');
      const store = getAssetsStore(deps, c);
      const outcome = await store.createAssetCategory?.({
        organizationId: tenant.organization.id,
        name: body.name,
        description: body.description ?? null,
        isActive: true,
        sortOrder: body.sortOrder,
        actor: {
          userId: c.get('user')!.id,
          membershipId: tenant.membership?.id ?? null,
          name: null,
          ipAddress: clientIp(c),
        },
      });
      if (!outcome || outcome.result === 'not_found') {
        throw new AppError('not_found', 'Asset category not found', 404);
      }
      return c.json(successBody(assetCategoryToJson(outcome.category), c.get('requestId')), 201);
    },
  );

  // ---------- Assets ----------

  routes.get('/', requirePermission(PERMISSIONS.assetsView), async (c) => {
    const tenant = c.get('tenant')!;
    const parsed = listAssetsQuerySchema.safeParse(c.req.query());
    if (!parsed.success) {
      return rejectValidation(
        parsed.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
        c.get('requestId'),
        c,
      );
    }
    const store = getAssetsStore(deps, c);
    const { items, total } = await store.listAssets({
      organizationId: tenant.organization.id,
      filters: {
        status: parsed.data.status,
        categoryId: parsed.data.categoryId,
        locationId: parsed.data.locationId,
        q: parsed.data.q,
      },
      limit: parsed.data.limit,
      offset: parsed.data.offset,
    });
    return c.json(
      successBody(
        {
          items: items.map(assetToJson),
          total,
          limit: parsed.data.limit,
          offset: parsed.data.offset,
        },
        c.get('requestId'),
      ),
    );
  });

  routes.post(
    '/',
    requirePermission(PERMISSIONS.assetsManage),
    validate(createAssetRequestSchema),
    async (c) => {
      const tenant = c.get('tenant')!;
      const body = c.req.valid('json');
      const store = getAssetsStore(deps, c);
      const outcome = await store.createAsset({
        organizationId: tenant.organization.id,
        categoryId: body.categoryId ?? null,
        locationId: body.locationId ?? null,
        name: body.name,
        assetTag: body.assetTag,
        serialNumber: body.serialNumber ?? null,
        manufacturer: body.manufacturer ?? null,
        model: body.model ?? null,
        purchaseDate: body.purchaseDate ? new Date(body.purchaseDate) : null,
        purchaseCost: body.purchaseCost ?? null,
        warrantyExpiresAt: body.warrantyExpiresAt ? new Date(body.warrantyExpiresAt) : null,
        status: body.status,
        notes: body.notes ?? null,
        actor: {
          userId: c.get('user')!.id,
          membershipId: tenant.membership?.id ?? null,
          name: null,
          ipAddress: clientIp(c),
        },
      });
      if (outcome.result === 'not_found') {
        throw new AppError('not_found', 'Category or location not found', 404);
      }
      return c.json(successBody(assetToJson(outcome.asset), c.get('requestId')), 201);
    },
  );

  routes.get('/:assetId', requirePermission(PERMISSIONS.assetsView), async (c) => {
    const tenant = c.get('tenant')!;
    if (!uuidParam.safeParse(c.req.param('assetId')).success) {
      throw new AppError('not_found', 'Asset not found', 404);
    }
    const store = getAssetsStore(deps, c);
    const asset = await store.getAsset(tenant.organization.id, c.req.param('assetId'));
    if (!asset) {
      throw new AppError('not_found', 'Asset not found', 404);
    }
    return c.json(successBody(assetToJson(asset), c.get('requestId')));
  });

  routes.patch(
    '/:assetId',
    requirePermission(PERMISSIONS.assetsManage),
    validate(updateAssetRequestSchema),
    async (c) => {
      const tenant = c.get('tenant')!;
      const body = c.req.valid('json');
      const store = getAssetsStore(deps, c);
      const outcome = await store.updateAsset({
        organizationId: tenant.organization.id,
        assetId: c.req.param('assetId'),
        categoryId: body.categoryId,
        locationId: body.locationId,
        name: body.name,
        assetTag: body.assetTag,
        serialNumber: body.serialNumber,
        manufacturer: body.manufacturer,
        model: body.model,
        purchaseDate: body.purchaseDate ? new Date(body.purchaseDate) : undefined,
        purchaseCost: body.purchaseCost,
        warrantyExpiresAt: body.warrantyExpiresAt ? new Date(body.warrantyExpiresAt) : undefined,
        status: body.status,
        notes: body.notes,
        expectedVersion: body.expectedVersion,
        actor: {
          userId: c.get('user')!.id,
          membershipId: tenant.membership?.id ?? null,
          name: null,
          ipAddress: clientIp(c),
        },
      });
      if (outcome.result === 'not_found') {
        throw new AppError('not_found', 'Asset not found', 404);
      }
      if (outcome.result === 'version_conflict') {
        throw new AppError('conflict', 'Asset was changed by someone else. Reload and retry.', 409);
      }
      return c.json(successBody(assetToJson(outcome.asset), c.get('requestId')));
    },
  );

  routes.delete('/:assetId', requirePermission(PERMISSIONS.assetsManage), async (c) => {
    const tenant = c.get('tenant')!;
    if (!uuidParam.safeParse(c.req.param('assetId')).success) {
      throw new AppError('not_found', 'Asset not found', 404);
    }
    const store = getAssetsStore(deps, c);
    const outcome = await store.deleteAsset(tenant.organization.id, c.req.param('assetId'));
    if (outcome.result === 'not_found') {
      throw new AppError('not_found', 'Asset not found', 404);
    }
    if (outcome.result === 'version_conflict') {
      throw new AppError(
        'conflict',
        'Asset is referenced by work orders or schedules; retire instead of deleting.',
        409,
      );
    }
    return c.json(successBody(null, c.get('requestId')));
  });

  return routes;
}

function assetCategoryToJson(c: {
  id: string;
  organizationId: string;
  name: string;
  description: string | null;
  isActive: boolean;
  sortOrder: number;
  createdAt: Date;
  updatedAt: Date;
}): AssetCategoryResponse {
  return {
    id: c.id,
    organizationId: c.organizationId,
    name: c.name,
    description: c.description,
    isActive: c.isActive,
    sortOrder: c.sortOrder,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
  };
}
