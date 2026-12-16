import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import {
  PERMISSIONS,
  createMaintenanceCategoryRequestSchema,
  createPreventiveMaintenanceRequestSchema,
  createSlaPolicyRequestSchema,
  generateOccurrenceRequestSchema,
  listPreventiveMaintenanceQuerySchema,
  updateMaintenanceCategoryRequestSchema,
  updatePreventiveMaintenanceRequestSchema,
  updateSlaPolicyRequestSchema,
  type GenerateOccurrenceResponse,
} from '@fixflow/shared';
import type { Context } from 'hono';
import type { AppEnv } from '../env.js';
import type { AppDeps } from '../deps.js';
import { AppError, failureBody, successBody } from '../lib/errors.js';
import { requireAuth, requirePermission, tenantContext } from '../middleware/auth.js';
import { clientIp } from '../middleware/rate-limit.js';
import {
  preventiveMaintenanceToJson,
  maintenanceCategoryToJson,
  slaPolicyToJson,
} from '../lib/serialize.js';
import type {
  MaintenanceCategoryView,
  PreventiveMaintenanceStore,
  PreventiveMaintenanceView,
  SlaPolicyView,
} from '../services/preventive-maintenance/store.js';

/**
 * Phase 6 preventive maintenance routes (mounted at /api/v1/preventive-maintenance).
 * Behind requireAuth -> tenantContext -> requirePermission(schedulesManage).
 * Generation additionally requires workOrdersCreate.
 * All reads/writes scoped by organization_id (tenant isolation).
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

function getPmStore(deps: AppDeps, c: Context<AppEnv>): PreventiveMaintenanceStore {
  const store = deps.getPreventiveMaintenanceStore?.(c.env) ?? null;
  if (!store) {
    throw new AppError('database_unavailable', 'Database is not configured', 503);
  }
  return store;
}

export function preventiveMaintenanceRoutes(deps: AppDeps) {
  const routes = new Hono<AppEnv>();
  routes.use('*', requireAuth(deps), tenantContext(deps));

  // ---------- Maintenance categories ----------

  routes.get('/categories', requirePermission(PERMISSIONS.schedulesManage), async (c) => {
    const tenant = c.get('tenant')!;
    const store = getPmStore(deps, c);
    const { items, total } = await store.listMaintenanceCategories({
      organizationId: tenant.organization.id,
      limit: 100,
      offset: 0,
    });
    return c.json(
      successBody({ items: items.map(maintenanceCategoryToJson), total }, c.get('requestId')),
    );
  });

  routes.post(
    '/categories',
    requirePermission(PERMISSIONS.schedulesManage),
    validate(createMaintenanceCategoryRequestSchema),
    async (c) => {
      const tenant = c.get('tenant')!;
      const body = c.req.valid('json');
      const store = getPmStore(deps, c);
      const outcome = await store.createMaintenanceCategory({
        organizationId: tenant.organization.id,
        name: body.name,
        description: body.description ?? null,
        defaultPriority: body.defaultPriority ?? null,
        slaPolicyId: body.slaPolicyId ?? null,
        sortOrder: body.sortOrder,
        actor: {
          userId: c.get('user')!.id,
          membershipId: tenant.membership?.id ?? null,
          name: null,
          ipAddress: clientIp(c),
        },
      });
      if (outcome.result === 'not_found') {
        throw new AppError('not_found', 'Maintenance category not found', 404);
      }
      return c.json(
        successBody(maintenanceCategoryToJson(outcome.schedule), c.get('requestId')),
        201,
      );
    },
  );

  routes.patch(
    '/categories/:categoryId',
    requirePermission(PERMISSIONS.schedulesManage),
    validate(updateMaintenanceCategoryRequestSchema),
    async (c) => {
      const tenant = c.get('tenant')!;
      const body = c.req.valid('json');
      const store = getPmStore(deps, c);
      const outcome = await store.updateMaintenanceCategory({
        organizationId: tenant.organization.id,
        categoryId: c.req.param('categoryId'),
        name: body.name,
        description: body.description,
        defaultPriority: body.defaultPriority,
        slaPolicyId: body.slaPolicyId,
        isActive: body.isActive,
        sortOrder: body.sortOrder,
        expectedVersion: body.expectedVersion,
        actor: {
          userId: c.get('user')!.id,
          membershipId: tenant.membership?.id ?? null,
          name: null,
          ipAddress: clientIp(c),
        },
      });
      if (outcome.result === 'not_found') {
        throw new AppError('not_found', 'Maintenance category not found', 404);
      }
      if (outcome.result === 'version_conflict') {
        throw new AppError(
          'conflict',
          'Maintenance category was changed by someone else. Reload and retry.',
          409,
        );
      }
      return c.json(
        successBody(
          maintenanceCategoryToJson(outcome.schedule as MaintenanceCategoryView),
          c.get('requestId'),
        ),
      );
    },
  );

  routes.delete(
    '/categories/:categoryId',
    requirePermission(PERMISSIONS.schedulesManage),
    async (c) => {
      const tenant = c.get('tenant')!;
      const store = getPmStore(deps, c);
      const outcome = await store.deleteMaintenanceCategory(
        tenant.organization.id,
        c.req.param('categoryId'),
      );
      if (outcome.result === 'not_found') {
        throw new AppError('not_found', 'Maintenance category not found', 404);
      }
      if (outcome.result === 'version_conflict') {
        throw new AppError(
          'conflict',
          'Maintenance category is referenced by schedules; deactivate instead.',
          409,
        );
      }
      return c.json(successBody(null, c.get('requestId')));
    },
  );

  // ---------- SLA policies ----------

  routes.get('/sla-policies', requirePermission(PERMISSIONS.schedulesManage), async (c) => {
    const tenant = c.get('tenant')!;
    const store = getPmStore(deps, c);
    const { items, total } = await store.listSlaPolicies({
      organizationId: tenant.organization.id,
      limit: 100,
      offset: 0,
    });
    return c.json(successBody({ items: items.map(slaPolicyToJson), total }, c.get('requestId')));
  });

  routes.post(
    '/sla-policies',
    requirePermission(PERMISSIONS.schedulesManage),
    validate(createSlaPolicyRequestSchema),
    async (c) => {
      const tenant = c.get('tenant')!;
      const body = c.req.valid('json');
      const store = getPmStore(deps, c);
      const outcome = await store.createSlaPolicy({
        organizationId: tenant.organization.id,
        name: body.name,
        priority: body.priority ?? null,
        categoryId: body.categoryId ?? null,
        responseHours: body.responseHours ?? null,
        resolutionHours: body.resolutionHours ?? null,
        escalationHours: body.escalationHours ?? null,
        isActive: body.isActive,
        actor: {
          userId: c.get('user')!.id,
          membershipId: tenant.membership?.id ?? null,
          name: null,
          ipAddress: clientIp(c),
        },
      });
      if (outcome.result === 'not_found') {
        throw new AppError('not_found', 'SLA policy not found', 404);
      }
      return c.json(
        successBody(slaPolicyToJson(outcome.schedule as SlaPolicyView), c.get('requestId')),
        201,
      );
    },
  );

  routes.patch(
    '/sla-policies/:policyId',
    requirePermission(PERMISSIONS.schedulesManage),
    validate(updateSlaPolicyRequestSchema),
    async (c) => {
      const tenant = c.get('tenant')!;
      const body = c.req.valid('json');
      const store = getPmStore(deps, c);
      const outcome = await store.updateSlaPolicy({
        organizationId: tenant.organization.id,
        policyId: c.req.param('policyId'),
        name: body.name,
        priority: body.priority,
        categoryId: body.categoryId,
        responseHours: body.responseHours,
        resolutionHours: body.resolutionHours,
        escalationHours: body.escalationHours,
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
        throw new AppError('not_found', 'SLA policy not found', 404);
      }
      if (outcome.result === 'version_conflict') {
        throw new AppError(
          'conflict',
          'SLA policy was changed by someone else. Reload and retry.',
          409,
        );
      }
      return c.json(
        successBody(slaPolicyToJson(outcome.schedule as SlaPolicyView), c.get('requestId')),
      );
    },
  );

  routes.delete(
    '/sla-policies/:policyId',
    requirePermission(PERMISSIONS.schedulesManage),
    async (c) => {
      const tenant = c.get('tenant')!;
      const store = getPmStore(deps, c);
      const outcome = await store.deleteSlaPolicy(tenant.organization.id, c.req.param('policyId'));
      if (outcome.result === 'not_found') {
        throw new AppError('not_found', 'SLA policy not found', 404);
      }
      if (outcome.result === 'version_conflict') {
        throw new AppError(
          'conflict',
          'SLA policy is referenced by schedules; deactivate instead.',
          409,
        );
      }
      return c.json(successBody(null, c.get('requestId')));
    },
  );

  // ---------- Maintenance schedules ----------

  routes.get('/', requirePermission(PERMISSIONS.schedulesManage), async (c) => {
    const tenant = c.get('tenant')!;
    const parsed = listPreventiveMaintenanceQuerySchema.safeParse(c.req.query());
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
    const store = getPmStore(deps, c);
    const { items, total } = await store.listSchedules({
      organizationId: tenant.organization.id,
      filters: {
        assetId: parsed.data.assetId,
        cadence: parsed.data.cadence,
        isActive: parsed.data.isActive,
        q: parsed.data.q,
      },
      limit: parsed.data.limit,
      offset: parsed.data.offset,
    });
    return c.json(
      successBody(
        {
          items: items.map(preventiveMaintenanceToJson),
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
    requirePermission(PERMISSIONS.schedulesManage),
    validate(createPreventiveMaintenanceRequestSchema),
    async (c) => {
      const tenant = c.get('tenant')!;
      const body = c.req.valid('json');
      const store = getPmStore(deps, c);
      const outcome = await store.createSchedule({
        organizationId: tenant.organization.id,
        assetId: body.assetId,
        name: body.name,
        cadence: body.cadence,
        intervalDays: body.intervalDays ?? null,
        nextDueAt: new Date(body.nextDueAt),
        categoryId: body.categoryId ?? null,
        slaPolicyId: body.slaPolicyId ?? null,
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
      return c.json(
        successBody(
          preventiveMaintenanceToJson(outcome.schedule as PreventiveMaintenanceView),
          c.get('requestId'),
        ),
        201,
      );
    },
  );

  routes.get('/:scheduleId', requirePermission(PERMISSIONS.schedulesManage), async (c) => {
    const tenant = c.get('tenant')!;
    if (!uuidParam.safeParse(c.req.param('scheduleId')).success) {
      throw new AppError('not_found', 'Schedule not found', 404);
    }
    const store = getPmStore(deps, c);
    const schedule = await store.getSchedule(tenant.organization.id, c.req.param('scheduleId'));
    if (!schedule) {
      throw new AppError('not_found', 'Schedule not found', 404);
    }
    return c.json(successBody(preventiveMaintenanceToJson(schedule), c.get('requestId')));
  });

  routes.patch(
    '/:scheduleId',
    requirePermission(PERMISSIONS.schedulesManage),
    validate(updatePreventiveMaintenanceRequestSchema),
    async (c) => {
      const tenant = c.get('tenant')!;
      const body = c.req.valid('json');
      const store = getPmStore(deps, c);
      const outcome = await store.updateSchedule({
        organizationId: tenant.organization.id,
        scheduleId: c.req.param('scheduleId'),
        assetId: body.assetId,
        name: body.name,
        cadence: body.cadence,
        intervalDays: body.intervalDays,
        nextDueAt: body.nextDueAt ? new Date(body.nextDueAt) : undefined,
        categoryId: body.categoryId,
        slaPolicyId: body.slaPolicyId,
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
        throw new AppError('not_found', 'Schedule not found', 404);
      }
      if (outcome.result === 'version_conflict') {
        throw new AppError(
          'conflict',
          'Schedule was changed by someone else. Reload and retry.',
          409,
        );
      }
      return c.json(
        successBody(
          preventiveMaintenanceToJson(outcome.schedule as PreventiveMaintenanceView),
          c.get('requestId'),
        ),
      );
    },
  );

  routes.delete('/:scheduleId', requirePermission(PERMISSIONS.schedulesManage), async (c) => {
    const tenant = c.get('tenant')!;
    if (!uuidParam.safeParse(c.req.param('scheduleId')).success) {
      throw new AppError('not_found', 'Schedule not found', 404);
    }
    const store = getPmStore(deps, c);
    const outcome = await store.deleteSchedule(tenant.organization.id, c.req.param('scheduleId'));
    if (outcome.result === 'not_found') {
      throw new AppError('not_found', 'Schedule not found', 404);
    }
    if (outcome.result === 'version_conflict') {
      throw new AppError(
        'conflict',
        'Schedule has generated occurrences; deactivate instead.',
        409,
      );
    }
    return c.json(successBody(null, c.get('requestId')));
  });

  routes.post(
    '/:scheduleId/generate',
    requirePermission(PERMISSIONS.schedulesManage),
    validate(generateOccurrenceRequestSchema),
    async (c) => {
      const tenant = c.get('tenant')!;
      const body = c.req.valid('json');
      const store = getPmStore(deps, c);
      const outcome = await store.generateOccurrence({
        organizationId: tenant.organization.id,
        scheduleId: c.req.param('scheduleId'),
        expectedVersion: body.expectedVersion,
        workOrderTitle: body.workOrderTitle,
        idempotencyKey: body.idempotencyKey ?? null,
        actor: {
          userId: c.get('user')!.id,
          membershipId: tenant.membership?.id ?? null,
          name: null,
          ipAddress: clientIp(c),
        },
      });
      if (outcome.result === 'not_found') {
        throw new AppError('not_found', 'Schedule not found', 404);
      }
      if (outcome.result === 'not_due') {
        throw new AppError('conflict', 'Schedule is not due for generation yet.', 409);
      }
      if (outcome.result === 'version_conflict') {
        throw new AppError(
          'conflict',
          'Schedule was changed by someone else. Reload and retry.',
          409,
        );
      }
      return c.json(
        successBody(
          {
            workOrderId: outcome.workOrderId,
            workOrderNumber: outcome.workOrderNumber,
            scheduleId: c.req.param('scheduleId'),
            generatedAt: new Date().toISOString(),
          } as GenerateOccurrenceResponse,
          c.get('requestId'),
        ),
        201,
      );
    },
  );

  return routes;
}
