import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import { and, desc, eq } from 'drizzle-orm';
import {
  PERMISSIONS,
  WORK_ORDER_ASSIGNABLE_ROLES,
  WORK_ORDER_ASSIGNABLE_STATUSES,
  WORK_ORDER_TRANSITIONS,
  assignWorkOrderRequestSchema,
  canCommentOnWorkOrder,
  canViewWorkOrder,
  checkWorkOrderTransition,
  createWorkOrderCommentRequestSchema,
  createWorkOrderCostEntryRequestSchema,
  isOrgWideWorkOrderViewer,
  isTerminalWorkOrderStatus,
  listWorkOrdersQuerySchema,
  submitWorkOrderCompletionRequestSchema,
  workOrderTransitionRequestSchema,
  type ApiErrorBody,
  type WorkOrderActorContext,
} from '@fixflow/shared';
import { createDb, workOrderCostEntries } from '@fixflow/db';
import type { Context } from 'hono';
import type { AppEnv } from '../env.js';
import type { AppDeps } from '../deps.js';
import { AppError, failureBody, successBody } from '../lib/errors.js';
import { getStore, requireAuth, requirePermission, tenantContext } from '../middleware/auth.js';
import { clientIp } from '../middleware/rate-limit.js';
import {
  workOrderActivityToJson,
  workOrderCommentToJson,
  workOrderCompletionToJson,
  workOrderToJson,
} from '../lib/serialize.js';
import type {
  WorkOrderActor,
  WorkOrderView,
  WorkOrdersStore,
} from '../services/work-orders/store.js';

/**
 * Phase 5 work-order routes (mounted at /api/v1/work-orders) and the
 * technician directory (mounted at /api/v1/technicians). Behind
 * requireAuth -> tenantContext with row-level visibility
 * (docs/WORK_ORDERS.md). Invisible work orders answer 404.
 * Conversion lives in routes/requests.ts (it is a request operation).
 */

const rejectValidation = (
  details: NonNullable<ApiErrorBody['details']>,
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

export function getWorkOrdersStore(deps: AppDeps, c: Context<AppEnv>): WorkOrdersStore {
  const store = deps.getWorkOrdersStore?.(c.env) ?? null;
  if (!store) {
    throw new AppError('database_unavailable', 'Database is not configured', 503);
  }
  return store;
}

function actorContext(c: Context<AppEnv>): WorkOrderActorContext {
  const tenant = c.get('tenant')!;
  return {
    membershipId: tenant.membership?.id ?? null,
    isSuperAdminView: tenant.isSuperAdminView,
    permissions: tenant.permissions,
  };
}

async function resolveActor(c: Context<AppEnv>): Promise<WorkOrderActor> {
  const profile = c.get('user')!;
  const tenant = c.get('tenant')!;
  let name: string | null = null;
  if (tenant.membership) {
    const member = await getStore(c).getMembershipById(
      tenant.organization.id,
      tenant.membership.id,
    );
    name = member?.name ?? null;
  }
  return {
    userId: profile.id,
    membershipId: tenant.membership?.id ?? null,
    name,
    ipAddress: clientIp(c),
  };
}

async function loadVisibleWorkOrder(
  deps: AppDeps,
  c: Context<AppEnv>,
  workOrderId: string,
): Promise<WorkOrderView> {
  const tenant = c.get('tenant')!;
  if (!uuidParam.safeParse(workOrderId).success) {
    throw new AppError('not_found', 'Work order not found', 404);
  }
  const store = getWorkOrdersStore(deps, c);
  const workOrder = await store.getWorkOrder(tenant.organization.id, workOrderId);
  // Non-disclosing: invisible and nonexistent work orders answer identically.
  if (!workOrder || !canViewWorkOrder(workOrder, actorContext(c))) {
    throw new AppError('not_found', 'Work order not found', 404);
  }
  return workOrder;
}

function mutationOrThrow(
  outcome: { result: 'updated'; workOrder: WorkOrderView } | { result: string },
): WorkOrderView {
  if (outcome.result === 'updated') {
    return (outcome as { workOrder: WorkOrderView }).workOrder;
  }
  if (outcome.result === 'not_found') {
    throw new AppError('not_found', 'Work order not found', 404);
  }
  throw new AppError('conflict', 'Work order was changed by someone else. Reload and retry.', 409);
}

export function workOrdersRoutes(deps: AppDeps) {
  const routes = new Hono<AppEnv>();
  routes.use('*', requireAuth(deps), tenantContext(deps));

  routes.get('/', requirePermission(PERMISSIONS.workOrdersView), async (c) => {
    const tenant = c.get('tenant')!;
    const parsed = listWorkOrdersQuerySchema.safeParse(c.req.query());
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
    const store = getWorkOrdersStore(deps, c);
    const actor = actorContext(c);
    const {
      status,
      priority,
      category,
      assigneeMembershipId,
      requesterMembershipId,
      mine,
      scope,
      q,
      limit,
      offset,
    } = parsed.data;
    const { items, total } = await store.listWorkOrders({
      organizationId: tenant.organization.id,
      scope: {
        orgWide: isOrgWideWorkOrderViewer(actor),
        membershipId: actor.membershipId,
      },
      filters: {
        status,
        priority,
        category,
        assigneeMembershipId,
        requesterMembershipId,
        mineMembershipId:
          mine === 'true'
            ? (actor.membershipId ?? '00000000-0000-0000-0000-000000000000')
            : undefined,
        scope,
        q,
      },
      limit,
      offset,
    });
    return c.json(
      successBody({ items: items.map(workOrderToJson), total, limit, offset }, c.get('requestId')),
    );
  });

  routes.get('/:workOrderId', requirePermission(PERMISSIONS.workOrdersView), async (c) => {
    const workOrder = await loadVisibleWorkOrder(deps, c, c.req.param('workOrderId'));
    return c.json(successBody(workOrderToJson(workOrder), c.get('requestId')));
  });

  routes.post(
    '/:workOrderId/assignment',
    requirePermission(PERMISSIONS.workOrdersAssign),
    validate(assignWorkOrderRequestSchema),
    async (c) => {
      const tenant = c.get('tenant')!;
      const body = c.req.valid('json');
      const workOrder = await loadVisibleWorkOrder(deps, c, c.req.param('workOrderId'));
      if (
        isTerminalWorkOrderStatus(workOrder.status) ||
        !(WORK_ORDER_ASSIGNABLE_STATUSES as readonly string[]).includes(workOrder.status)
      ) {
        throw new AppError(
          'conflict',
          'This work order cannot be (re)assigned in its current status',
          409,
        );
      }
      let assigneeName: string | null = null;
      if (body.assigneeMembershipId !== null) {
        const target = await getStore(c).getMembershipById(
          tenant.organization.id,
          body.assigneeMembershipId,
        );
        if (!target) {
          return rejectValidation(
            [
              {
                path: 'assigneeMembershipId',
                message: 'Assignee must be a member of this organization',
              },
            ],
            c.get('requestId'),
            c,
          );
        }
        if (target.status !== 'active') {
          return rejectValidation(
            [{ path: 'assigneeMembershipId', message: 'Assignee membership is not active' }],
            c.get('requestId'),
            c,
          );
        }
        if (!(WORK_ORDER_ASSIGNABLE_ROLES as readonly string[]).includes(target.role)) {
          return rejectValidation(
            [
              {
                path: 'assigneeMembershipId',
                message: 'Assignee must be a technician, facility manager, or organization admin',
              },
            ],
            c.get('requestId'),
            c,
          );
        }
        assigneeName = target.name ?? null;
      }
      const store = getWorkOrdersStore(deps, c);
      const outcome = await store.assignWorkOrder({
        organizationId: tenant.organization.id,
        workOrderId: workOrder.id,
        assigneeMembershipId: body.assigneeMembershipId,
        assigneeName,
        expectedVersion: body.expectedVersion,
        actor: await resolveActor(c),
      });
      const updated = mutationOrThrow(outcome);
      return c.json(successBody(workOrderToJson(updated), c.get('requestId')));
    },
  );

  routes.post(
    '/:workOrderId/transitions',
    validate(workOrderTransitionRequestSchema),
    async (c) => {
      const tenant = c.get('tenant')!;
      const body = c.req.valid('json');
      const workOrder = await loadVisibleWorkOrder(deps, c, c.req.param('workOrderId'));
      const check = checkWorkOrderTransition(workOrder, body.action, actorContext(c));
      if (check === 'forbidden') {
        throw new AppError('forbidden', 'Insufficient permissions for this transition', 403);
      }
      if (check === 'conflict') {
        throw new AppError(
          'conflict',
          `Transition ${body.action} is not available from status ${workOrder.status}`,
          409,
        );
      }
      const def = WORK_ORDER_TRANSITIONS[body.action];
      if (def.reasonRequired && !body.reason?.trim()) {
        return rejectValidation(
          [{ path: 'reason', message: 'A reason is required to reject completion' }],
          c.get('requestId'),
          c,
        );
      }
      const store = getWorkOrdersStore(deps, c);
      const actor = await resolveActor(c);
      const outcome =
        body.action === 'verify_close' || body.action === 'reject_verification'
          ? await store.reviewCompletion({
              organizationId: tenant.organization.id,
              workOrderId: workOrder.id,
              outcome: body.action === 'verify_close' ? 'verified' : 'rejected',
              reason: body.reason,
              expectedVersion: body.expectedVersion,
              actor,
            })
          : await store.applyTransition({
              organizationId: tenant.organization.id,
              workOrderId: workOrder.id,
              action: body.action,
              fromStatus: workOrder.status,
              toStatus: def.to,
              expectedVersion: body.expectedVersion,
              reason: body.reason,
              actor,
            });
      const updated = mutationOrThrow(outcome);
      return c.json(successBody(workOrderToJson(updated), c.get('requestId')));
    },
  );

  routes.post(
    '/:workOrderId/completion',
    validate(submitWorkOrderCompletionRequestSchema),
    async (c) => {
      const tenant = c.get('tenant')!;
      const body = c.req.valid('json');
      const workOrder = await loadVisibleWorkOrder(deps, c, c.req.param('workOrderId'));
      const actorCtx = actorContext(c);
      const isAssignee = actorCtx.membershipId === workOrder.assigneeMembershipId;
      if (
        !tenant.permissions.has(PERMISSIONS.workOrdersComplete) ||
        (!isAssignee && !tenant.permissions.has(PERMISSIONS.workOrdersAssign))
      ) {
        throw new AppError('forbidden', 'Insufficient permissions to submit completion', 403);
      }
      if (workOrder.status !== 'in_progress') {
        throw new AppError(
          'conflict',
          `Completion cannot be submitted from status ${workOrder.status}`,
          409,
        );
      }
      const store = getWorkOrdersStore(deps, c);
      const outcome = await store.submitCompletion({
        organizationId: tenant.organization.id,
        workOrderId: workOrder.id,
        completionId: crypto.randomUUID(),
        summary: body.summary,
        expectedVersion: body.expectedVersion,
        actor: await resolveActor(c),
      });
      const updated = mutationOrThrow(outcome);
      return c.json(successBody(workOrderToJson(updated), c.get('requestId')));
    },
  );

  routes.get(
    '/:workOrderId/completion',
    requirePermission(PERMISSIONS.workOrdersView),
    async (c) => {
      const tenant = c.get('tenant')!;
      const workOrder = await loadVisibleWorkOrder(deps, c, c.req.param('workOrderId'));
      const store = getWorkOrdersStore(deps, c);
      const completions = await store.listCompletions(tenant.organization.id, workOrder.id);
      return c.json(successBody(completions.map(workOrderCompletionToJson), c.get('requestId')));
    },
  );

  routes.get('/:workOrderId/comments', requirePermission(PERMISSIONS.workOrdersView), async (c) => {
    const tenant = c.get('tenant')!;
    const workOrder = await loadVisibleWorkOrder(deps, c, c.req.param('workOrderId'));
    const store = getWorkOrdersStore(deps, c);
    const comments = await store.listComments(tenant.organization.id, workOrder.id, {
      includeInternal: tenant.permissions.has(PERMISSIONS.requestsViewInternalNotes),
      membershipId: tenant.membership?.id ?? null,
    });
    return c.json(successBody(comments.map(workOrderCommentToJson), c.get('requestId')));
  });

  routes.post(
    '/:workOrderId/comments',
    requirePermission(PERMISSIONS.workOrdersView),
    validate(createWorkOrderCommentRequestSchema),
    async (c) => {
      const tenant = c.get('tenant')!;
      const body = c.req.valid('json');
      const workOrder = await loadVisibleWorkOrder(deps, c, c.req.param('workOrderId'));
      if (!canCommentOnWorkOrder(workOrder, actorContext(c))) {
        throw new AppError('forbidden', 'Insufficient permissions to comment', 403);
      }
      if (
        body.visibility === 'internal' &&
        !tenant.permissions.has(PERMISSIONS.requestsViewInternalNotes)
      ) {
        throw new AppError('forbidden', 'Internal notes require staff permission', 403);
      }
      if (!tenant.membership) {
        throw new AppError('forbidden', 'Insufficient permissions', 403);
      }
      const store = getWorkOrdersStore(deps, c);
      const created = await store.createComment({
        id: crypto.randomUUID(),
        organizationId: tenant.organization.id,
        workOrderId: workOrder.id,
        authorMembershipId: tenant.membership.id,
        visibility: body.visibility,
        body: body.body,
        actor: await resolveActor(c),
      });
      return c.json(successBody(workOrderCommentToJson(created), c.get('requestId')), 201);
    },
  );

  routes.get('/:workOrderId/activity', requirePermission(PERMISSIONS.workOrdersView), async (c) => {
    const tenant = c.get('tenant')!;
    const workOrder = await loadVisibleWorkOrder(deps, c, c.req.param('workOrderId'));
    const store = getWorkOrdersStore(deps, c);
    const activity = await store.listActivity(tenant.organization.id, workOrder.id);
    return c.json(successBody(activity.map(workOrderActivityToJson), c.get('requestId')));
  });

  // ---------- Work-order cost entries (Phase 8.1) ----------
  routes.get(
    '/:workOrderId/costs',
    requirePermission(PERMISSIONS.maintenanceCostsView),
    async (c) => {
      const tenant = c.get('tenant')!;
      const workOrderId = c.req.param('workOrderId');

      if (!uuidParam.safeParse(workOrderId).success) {
        throw new AppError('not_found', 'Work order not found', 404);
      }

      // Verify the work order belongs to the caller's organization
      // (non-disclosing: invisible/foreign work orders answer 404).
      const store = getWorkOrdersStore(deps, c);
      const workOrder = await store.getWorkOrder(tenant.organization.id, workOrderId);
      if (!workOrder || !canViewWorkOrder(workOrder, actorContext(c))) {
        throw new AppError('not_found', 'Work order not found', 404);
      }

      const db = createDb(c.env.DATABASE_URL!);
      const entries = await db
        .select()
        .from(workOrderCostEntries)
        .where(
          and(
            eq(workOrderCostEntries.workOrderId, workOrderId),
            eq(workOrderCostEntries.organizationId, tenant.organization.id),
          ),
        )
        .orderBy(desc(workOrderCostEntries.recordedAt));

      return c.json(
        successBody(
          entries.map((e) => ({
            id: e.id,
            organizationId: e.organizationId,
            workOrderId: e.workOrderId,
            category: e.category,
            amount: e.amount,
            currency: e.currency,
            description: e.description,
            recordedByMembershipId: e.recordedByMembershipId,
            recordedAt: e.recordedAt,
            attachmentReference: e.attachmentReference,
            version: e.version,
            createdAt: e.createdAt,
            updatedAt: e.updatedAt,
          })),
          c.get('requestId'),
        ),
      );
    },
  );

  routes.post(
    '/:workOrderId/costs',
    requirePermission(PERMISSIONS.maintenanceCostsManage),
    zValidator('json', createWorkOrderCostEntryRequestSchema),
    async (c) => {
      const tenant = c.get('tenant')!;
      const profile = c.get('user')!;
      const body = c.req.valid('json');
      const workOrderId = c.req.param('workOrderId');

      if (!uuidParam.safeParse(workOrderId).success) {
        throw new AppError('not_found', 'Work order not found', 404);
      }

      // Verify the work order belongs to the caller's organization
      // (non-disclosing: invisible/foreign work orders answer 404).
      const store = getWorkOrdersStore(deps, c);
      const workOrder = await store.getWorkOrder(tenant.organization.id, workOrderId);
      if (!workOrder || !canViewWorkOrder(workOrder, actorContext(c))) {
        throw new AppError('not_found', 'Work order not found', 404);
      }

      if (!tenant.membership) {
        throw new AppError('forbidden', 'Insufficient permissions', 403);
      }

      // Convert integer minor units to fixed 2-decimal string for numeric(12,2).
      // Integer math avoids floating-point rounding on currency.
      const dollars = Math.floor(body.amountCents / 100);
      const cents = body.amountCents % 100;
      const amount = `${dollars}.${cents.toString().padStart(2, '0')}`;

      const db = createDb(c.env.DATABASE_URL!);
      const inserted = await db
        .insert(workOrderCostEntries)
        .values({
          id: crypto.randomUUID(),
          organizationId: tenant.organization.id,
          workOrderId,
          category: body.category,
          amount,
          currency: body.currency,
          description: body.description ?? null,
          recordedByMembershipId: tenant.membership.id,
          attachmentReference: body.attachmentReference ?? null,
          version: 1,
        })
        .returning();

      const created = inserted[0];
      if (!created) {
        throw new AppError('internal_error', 'Failed to record cost entry', 500);
      }

      // Audit log (best effort — never masks a successful cost recording).
      try {
        await getStore(c).appendAudit({
          actorUserId: profile.id,
          organizationId: tenant.organization.id,
          actorMembershipId: tenant.membership.id,
          action: 'work_order.cost_recorded',
          entityType: 'work_order_cost_entry',
          entityId: created.id,
          metadata: {
            workOrderId,
            category: body.category,
            amountCents: body.amountCents,
            currency: body.currency,
          },
          ipAddress: clientIp(c),
        });
      } catch {
        // Swallow: cost entry is already persisted.
      }

      return c.json(
        successBody(
          {
            id: created.id,
            organizationId: created.organizationId,
            workOrderId: created.workOrderId,
            category: created.category,
            amount: created.amount,
            currency: created.currency,
            description: created.description,
            recordedByMembershipId: created.recordedByMembershipId,
            recordedAt: created.recordedAt,
            attachmentReference: created.attachmentReference,
            version: created.version,
            createdAt: created.createdAt,
            updatedAt: created.updatedAt,
          },
          c.get('requestId'),
        ),
        201,
      );
    },
  );

  return routes;
}

/**
 * Technician directory (mounted at /api/v1/technicians): derived from
 * organization memberships with role `technician`, enriched with live
 * assignment counts. No technician identity table exists (ADR-0016).
 */
export function techniciansRoutes(deps: AppDeps) {
  const routes = new Hono<AppEnv>();
  routes.use('*', requireAuth(deps), tenantContext(deps));

  routes.get('/', requirePermission(PERMISSIONS.techniciansView), async (c) => {
    const tenant = c.get('tenant')!;
    const members = await getStore(c).listMembers(tenant.organization.id);
    const store = getWorkOrdersStore(deps, c);
    const workload = await store.listTechnicianWorkload(tenant.organization.id);
    const byMembership = new Map(workload.map((w) => [w.membershipId, w]));
    const items = members
      .filter((m) => m.role === 'technician')
      .map((m) => {
        const counts = byMembership.get(m.id);
        return {
          membershipId: m.id,
          userId: m.userId,
          name: m.name ?? null,
          email: m.email ?? null,
          role: 'technician' as const,
          status: m.status,
          eligible: m.status === 'active',
          activeWorkOrders: counts?.activeWorkOrders ?? 0,
          inProgressWorkOrders: counts?.inProgressWorkOrders ?? 0,
        };
      })
      .sort((a, b) => {
        const byName = (a.name ?? '').localeCompare(b.name ?? '');
        return byName !== 0 ? byName : a.membershipId.localeCompare(b.membershipId);
      });
    return c.json(successBody({ items }, c.get('requestId')));
  });

  return routes;
}
