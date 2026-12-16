import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import {
  PERMISSIONS,
  createLocationRequestSchema,
  listLocationsQuerySchema,
  updateLocationRequestSchema,
} from '@fixflow/shared';
import type { Context } from 'hono';
import type { AppEnv } from '../env.js';
import type { AppDeps } from '../deps.js';
import { AppError, failureBody, successBody } from '../lib/errors.js';
import { requireAuth, requirePermission, tenantContext } from '../middleware/auth.js';
import { clientIp } from '../middleware/rate-limit.js';
import { locationTreeNodeToJson, locationToJson } from '../lib/serialize.js';
import type { LocationsStore } from '../services/locations/store.js';

/**
 * Phase 6 location routes (mounted at /api/v1/locations). Behind
 * requireAuth -> tenantContext -> requirePermission(locationsManage).
 * All reads/writes are scoped by organization_id (tenant isolation).
 * Invisible locations answer 404.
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

function getLocationsStore(deps: AppDeps, c: Context<AppEnv>): LocationsStore {
  const store = deps.getLocationsStore?.(c.env) ?? null;
  if (!store) {
    throw new AppError('database_unavailable', 'Database is not configured', 503);
  }
  return store;
}

export function locationsRoutes(deps: AppDeps) {
  const routes = new Hono<AppEnv>();
  routes.use('*', requireAuth(deps), tenantContext(deps));

  routes.get('/', requirePermission(PERMISSIONS.locationsManage), async (c) => {
    const tenant = c.get('tenant')!;
    const parsed = listLocationsQuerySchema.safeParse(c.req.query());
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
    const store = getLocationsStore(deps, c);
    const { items, total } = await store.listLocations({
      organizationId: tenant.organization.id,
      filters: {
        type: parsed.data.type,
        isActive: parsed.data.isActive,
        q: parsed.data.q,
      },
      limit: parsed.data.limit,
      offset: parsed.data.offset,
    });
    return c.json(
      successBody(
        {
          items: items.map(locationToJson),
          total,
          limit: parsed.data.limit,
          offset: parsed.data.offset,
        },
        c.get('requestId'),
      ),
    );
  });

  routes.get('/tree', requirePermission(PERMISSIONS.locationsManage), async (c) => {
    const tenant = c.get('tenant')!;
    const store = getLocationsStore(deps, c);
    const roots = await store.getLocationTree(tenant.organization.id);
    return c.json(
      successBody(
        { roots: roots.map(locationTreeNodeToJson), total: roots.length },
        c.get('requestId'),
      ),
    );
  });

  routes.post(
    '/',
    requirePermission(PERMISSIONS.locationsManage),
    validate(createLocationRequestSchema),
    async (c) => {
      const tenant = c.get('tenant')!;
      const body = c.req.valid('json');
      const store = getLocationsStore(deps, c);
      const outcome = await store.createLocation({
        organizationId: tenant.organization.id,
        parentId: body.parentId ?? null,
        type: body.type,
        name: body.name,
        code: body.code ?? null,
        description: body.description ?? null,
        actor: {
          userId: c.get('user')!.id,
          membershipId: tenant.membership?.id ?? null,
          name: null,
          ipAddress: clientIp(c),
        },
      });
      if (outcome.result === 'not_found') {
        throw new AppError('not_found', 'Parent location not found', 404);
      }
      return c.json(successBody(locationToJson(outcome.location), c.get('requestId')), 201);
    },
  );

  routes.get('/:locationId', requirePermission(PERMISSIONS.locationsManage), async (c) => {
    const tenant = c.get('tenant')!;
    if (!uuidParam.safeParse(c.req.param('locationId')).success) {
      throw new AppError('not_found', 'Location not found', 404);
    }
    const store = getLocationsStore(deps, c);
    const location = await store.getLocation(tenant.organization.id, c.req.param('locationId'));
    if (!location) {
      throw new AppError('not_found', 'Location not found', 404);
    }
    return c.json(successBody(locationToJson(location), c.get('requestId')));
  });

  routes.patch(
    '/:locationId',
    requirePermission(PERMISSIONS.locationsManage),
    validate(updateLocationRequestSchema),
    async (c) => {
      const tenant = c.get('tenant')!;
      const body = c.req.valid('json');
      const store = getLocationsStore(deps, c);
      const outcome = await store.updateLocation({
        organizationId: tenant.organization.id,
        locationId: c.req.param('locationId'),
        parentId: body.parentId,
        type: body.type,
        name: body.name,
        code: body.code,
        description: body.description,
        isActive: body.isActive,
        expectedVersion: body.expectedVersion,
        actor: {
          userId: c.get('user')!.id,
          membershipId: tenant.membership?.id ?? null,
          name: null,
          ipAddress: clientIp(c),
        },
      });
      if (outcome.result === 'not_found') {
        throw new AppError('not_found', 'Location not found', 404);
      }
      if (outcome.result === 'version_conflict') {
        throw new AppError(
          'conflict',
          'Location was changed by someone else. Reload and retry.',
          409,
        );
      }
      return c.json(successBody(locationToJson(outcome.location), c.get('requestId')));
    },
  );

  routes.delete('/:locationId', requirePermission(PERMISSIONS.locationsManage), async (c) => {
    const tenant = c.get('tenant')!;
    if (!uuidParam.safeParse(c.req.param('locationId')).success) {
      throw new AppError('not_found', 'Location not found', 404);
    }
    const store = getLocationsStore(deps, c);
    const outcome = await store.deleteLocation(tenant.organization.id, c.req.param('locationId'));
    if (outcome.result === 'not_found') {
      throw new AppError('not_found', 'Location not found', 404);
    }
    if (outcome.result === 'version_conflict') {
      throw new AppError(
        'conflict',
        'Location has children or referenced records; deactivate instead of deleting.',
        409,
      );
    }
    return c.json(successBody(null, c.get('requestId')));
  });

  return routes;
}
