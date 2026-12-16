import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import {
  PERMISSIONS,
  REQUEST_ASSIGNABLE_ROLES,
  REQUEST_TRANSITIONS,
  assignMaintenanceRequestRequestSchema,
  canViewRequest,
  canViewWorkOrder,
  checkTransition,
  convertRequestToWorkOrderRequestSchema,
  createMaintenanceRequestRequestSchema,
  createRequestCommentRequestSchema,
  isOrgWideRequestViewer,
  isTerminalRequestStatus,
  listMaintenanceRequestsQuerySchema,
  requestTransitionRequestSchema,
  updateMaintenanceRequestRequestSchema,
  type ApiErrorBody,
  type RequestActorContext,
} from '@fixflow/shared';
import type { Context } from 'hono';
import type { AppEnv } from '../env.js';
import type { AppDeps } from '../deps.js';
import { AppError, failureBody, successBody } from '../lib/errors.js';
import { getStore, requireAuth, requirePermission, tenantContext } from '../middleware/auth.js';
import { clientIp } from '../middleware/rate-limit.js';
import {
  maintenanceRequestToJson,
  requestActivityToJson,
  requestCommentToJson,
  workOrderToJson,
} from '../lib/serialize.js';
import { getWorkOrdersStore } from './work-orders.js';
import {
  createAutomationEngine,
  type EngineEvaluateResult,
} from '../services/automation/engine.js';
import type { NotificationsStore } from '../services/notifications/store.js';
import type {
  MaintenanceRequestView,
  RequestActor,
  RequestsStore,
} from '../services/requests/store.js';

/**
 * Phase 4 maintenance-request routes (mounted at /api/v1/requests).
 * Behind requireAuth -> tenantContext: the tenant is resolved server-side
 * and every read/write is additionally scoped by row visibility
 * (docs/MAINTENANCE_REQUESTS.md). Invisible requests answer 404.
 * Transitions follow the shared lifecycle matrix; the backend loads the
 * persisted row, classifies forbidden (403) vs conflict (409), and applies
 * the change atomically with expectedVersion.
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

function getRequestsStore(deps: AppDeps, c: Context<AppEnv>): RequestsStore {
  const store = deps.getRequestsStore?.(c.env) ?? null;
  if (!store) {
    throw new AppError('database_unavailable', 'Database is not configured', 503);
  }
  return store;
}

function getAutomationEngine(deps: AppDeps, c: Context<AppEnv>) {
  const engine = deps.getAutomationEngine?.(c.env) ?? null;
  if (!engine) {
    throw new AppError('database_unavailable', 'Database is not configured', 503);
  }
  return engine;
}

function actorContext(c: Context<AppEnv>): RequestActorContext {
  const tenant = c.get('tenant')!;
  return {
    membershipId: tenant.membership?.id ?? null,
    isSuperAdminView: tenant.isSuperAdminView,
    permissions: tenant.permissions,
  };
}

async function resolveActor(c: Context<AppEnv>): Promise<RequestActor> {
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

async function loadVisibleRequest(
  deps: AppDeps,
  c: Context<AppEnv>,
  requestId: string,
): Promise<MaintenanceRequestView> {
  const tenant = c.get('tenant')!;
  if (!uuidParam.safeParse(requestId).success) {
    throw new AppError('not_found', 'Request not found', 404);
  }
  const store = getRequestsStore(deps, c);
  const request = await store.getRequest(tenant.organization.id, requestId);
  // Non-disclosing: invisible and nonexistent requests answer identically.
  if (!request || !canViewRequest(request, actorContext(c))) {
    throw new AppError('not_found', 'Request not found', 404);
  }
  return request;
}

function mutationOrThrow(
  outcome: { result: 'updated'; request: MaintenanceRequestView } | { result: string },
): MaintenanceRequestView {
  if (outcome.result === 'updated') return (outcome as { request: MaintenanceRequestView }).request;
  if (outcome.result === 'not_found') throw new AppError('not_found', 'Request not found', 404);
  throw new AppError('conflict', 'Request was changed by someone else. Reload and retry.', 409);
}

/**
 * Phase 7: persist notify + escalate actions produced by matched automation
 * rules as in-app notifications. recipientRole resolves to every active
 * membership holding that role; a notify action without a recipientRole
 * defaults to the requester. Escalate actions notify every member of the
 * target role (facility_manager / org_admin). Technician suggestions are
 * surfaced server-side only (no auto-assign); they are not persisted here.
 */
async function persistRuleActions(
  deps: AppDeps,
  c: Context<AppEnv>,
  tenant: { organization: { id: string }; membership: { id: string } | null },
  request: MaintenanceRequestView,
  actor: {
    userId: string;
    membershipId: string | null;
    name: string | null;
    ipAddress?: string | null;
  },
  evalResult: EngineEvaluateResult,
): Promise<void> {
  const notificationsStore = deps.getNotificationsStore?.(c.env);
  const identityStore = deps.getStore?.(c.env);
  if (!notificationsStore || !identityStore) return;

  const members = await identityStore.listMembers(tenant.organization.id);
  const byRole = new Map<string, Array<{ id: string }>>();
  for (const m of members) {
    if (m.status !== 'active') continue;
    const bucket = byRole.get(m.role) ?? [];
    bucket.push({ id: m.id });
    byRole.set(m.role, bucket);
  }
  const recipientsForRole = (role: string | undefined): Array<{ id: string }> =>
    role ? (byRole.get(role) ?? []) : [];

  const baseActor = {
    userId: actor.userId,
    membershipId: actor.membershipId ?? null,
    name: actor.name ?? null,
    ipAddress: actor.ipAddress ?? null,
  };

  const requesterId = request.requesterMembershipId;

  for (const action of evalResult.notifyActions) {
    const recipients =
      recipientsForRole(action.recipientRole).length > 0
        ? recipientsForRole(action.recipientRole)
        : requesterId
          ? [{ id: requesterId }]
          : [];
    for (const recipient of recipients) {
      await notificationsStore.createNotification({
        organizationId: tenant.organization.id,
        recipientMembershipId: recipient.id,
        type: action.type,
        title: action.title,
        body: action.body ?? null,
        entityType: 'maintenance_request',
        entityId: request.id,
        actor: baseActor,
      });
    }
  }

  for (const action of evalResult.escalateActions) {
    const recipients = recipientsForRole(action.toRole);
    for (const recipient of recipients) {
      await notificationsStore.createNotification({
        organizationId: tenant.organization.id,
        recipientMembershipId: recipient.id,
        type: 'sla.escalated',
        title: `Escalation to ${action.toRole}`,
        body:
          action.reason ??
          `Request ${request.number ?? request.id} was escalated to ${action.toRole}.`,
        entityType: 'maintenance_request',
        entityId: request.id,
        actor: baseActor,
      });
    }
  }
}

export function requestsRoutes(deps: AppDeps) {
  const routes = new Hono<AppEnv>();
  routes.use('*', requireAuth(deps), tenantContext(deps));

  routes.get('/', requirePermission(PERMISSIONS.requestsView), async (c) => {
    const tenant = c.get('tenant')!;
    const parsed = listMaintenanceRequestsQuerySchema.safeParse(c.req.query());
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
    const store = getRequestsStore(deps, c);
    const actor = actorContext(c);
    const { status, priority, category, q, limit, offset } = parsed.data;
    const { items, total } = await store.listRequests({
      organizationId: tenant.organization.id,
      scope: {
        orgWide: isOrgWideRequestViewer(actor),
        membershipId: actor.membershipId,
      },
      filters: { status, priority, category, q },
      limit,
      offset,
    });
    return c.json(
      successBody(
        { items: items.map(maintenanceRequestToJson), total, limit, offset },
        c.get('requestId'),
      ),
    );
  });

  routes.post(
    '/',
    requirePermission(PERMISSIONS.requestsCreate),
    validate(createMaintenanceRequestRequestSchema),
    async (c) => {
      const tenant = c.get('tenant')!;
      const body = c.req.valid('json');
      if (!tenant.membership) {
        throw new AppError('forbidden', 'Insufficient permissions', 403);
      }
      if (
        body.priority === 'critical' &&
        !tenant.permissions.has(PERMISSIONS.requestsChangePriority)
      ) {
        throw new AppError(
          'forbidden',
          'Setting critical priority requires the change-priority permission',
          403,
        );
      }
      const store = getRequestsStore(deps, c);
      const actor = await resolveActor(c);
      const created = await store.createRequest({
        id: crypto.randomUUID(),
        organizationId: tenant.organization.id,
        requesterMembershipId: tenant.membership.id,
        requesterName: actor.name,
        title: body.title,
        description: body.description,
        category: body.category,
        priority: body.priority,
        actor,
      });

      // Phase 7: evaluate automation rules after request creation (optional;
      // skipped when the engine is not wired, e.g. in tests with memory stores).
      const subject = {
        id: created.id,
        organizationId: created.organizationId,
        requesterMembershipId: created.requesterMembershipId,
        assigneeMembershipId: created.assigneeMembershipId ?? null,
        category: created.category,
        priority: created.priority,
        prioritySource: null,
        status: created.status,
        source: null,
        slaPolicyId: null,
        slaDueAt: null,
        slaState: 'on_track',
        firstResponseAt: null,
        requestedDueAt: null,
        createdAt: created.createdAt.toISOString(),
        updatedAt: created.updatedAt.toISOString(),
      };
      let evalResult: EngineEvaluateResult | null = null;
      try {
        const engine = getAutomationEngine(deps, c);
        evalResult = await engine.evaluateRequestRules({
          organizationId: tenant.organization.id,
          subject,
          trigger: 'request_created',
        });
      } catch {
        // Engine not available — continue without automation.
      }

      // Apply triage changes (set_category / set_priority) if any rule matched.
      if (evalResult) {
        const triaged = evalResult.triageApplied as {
          readonly category: string;
          readonly priority: string;
        };
        const subj = subject as { category: string; priority: string };
        if (triaged.category !== subj.category || triaged.priority !== subj.priority) {
          const updated = await store.updateRequest({
            organizationId: tenant.organization.id,
            requestId: created.id,
            patch: {
              category: triaged.category as never,
              priority: triaged.priority as never,
            },
            expectedVersion: created.version,
            changedFields: ['category', 'priority'],
            actor,
          });
          // Return the updated view if triage changed something.
          if (updated.result === 'updated') {
            await persistRuleActions(deps, c, tenant, updated.request, actor, evalResult);
            return c.json(
              successBody(maintenanceRequestToJson(updated.request), c.get('requestId')),
              201,
            );
          }
          if (updated.result === 'version_conflict') {
            throw new AppError(
              'conflict',
              'Request was changed by someone else during automation. Reload and retry.',
              409,
            );
          }
        } else {
          await persistRuleActions(deps, c, tenant, created, actor, evalResult);
        }
      }

      return c.json(successBody(maintenanceRequestToJson(created), c.get('requestId')), 201);
    },
  );

  routes.get('/:requestId', requirePermission(PERMISSIONS.requestsView), async (c) => {
    const request = await loadVisibleRequest(deps, c, c.req.param('requestId'));
    return c.json(successBody(maintenanceRequestToJson(request), c.get('requestId')));
  });

  routes.patch(
    '/:requestId',
    requirePermission(PERMISSIONS.requestsUpdate),
    validate(updateMaintenanceRequestRequestSchema),
    async (c) => {
      const tenant = c.get('tenant')!;
      const body = c.req.valid('json');
      const request = await loadVisibleRequest(deps, c, c.req.param('requestId'));
      if (isTerminalRequestStatus(request.status)) {
        throw new AppError('conflict', 'This request is closed and cannot be edited', 409);
      }
      if (
        body.priority !== undefined &&
        body.priority === 'critical' &&
        body.priority !== request.priority &&
        !tenant.permissions.has(PERMISSIONS.requestsChangePriority)
      ) {
        throw new AppError(
          'forbidden',
          'Setting critical priority requires the change-priority permission',
          403,
        );
      }
      const changedFields = (['title', 'description', 'category', 'priority'] as const).filter(
        (field) => body[field] !== undefined,
      );
      const store = getRequestsStore(deps, c);
      const outcome = await store.updateRequest({
        organizationId: tenant.organization.id,
        requestId: request.id,
        expectedVersion: body.expectedVersion,
        patch: {
          title: body.title,
          description: body.description,
          category: body.category,
          priority: body.priority,
        },
        changedFields,
        actor: await resolveActor(c),
      });
      const updated = mutationOrThrow(outcome);
      return c.json(successBody(maintenanceRequestToJson(updated), c.get('requestId')));
    },
  );

  routes.post('/:requestId/transitions', validate(requestTransitionRequestSchema), async (c) => {
    const tenant = c.get('tenant')!;
    const body = c.req.valid('json');
    const request = await loadVisibleRequest(deps, c, c.req.param('requestId'));
    const check = checkTransition(request, body.action, actorContext(c));
    if (check === 'forbidden') {
      throw new AppError('forbidden', 'Insufficient permissions for this transition', 403);
    }
    if (check === 'conflict') {
      throw new AppError(
        'conflict',
        `Transition ${body.action} is not available from status ${request.status}`,
        409,
      );
    }
    const def = REQUEST_TRANSITIONS[body.action];
    const store = getRequestsStore(deps, c);
    const outcome = await store.applyTransition({
      organizationId: tenant.organization.id,
      requestId: request.id,
      action: body.action,
      fromStatus: request.status,
      toStatus: def.to,
      expectedVersion: body.expectedVersion,
      reason: body.reason,
      actor: await resolveActor(c),
    });
    const updated = mutationOrThrow(outcome);
    return c.json(successBody(maintenanceRequestToJson(updated), c.get('requestId')));
  });

  routes.post(
    '/:requestId/assignment',
    requirePermission(PERMISSIONS.requestsAssign),
    validate(assignMaintenanceRequestRequestSchema),
    async (c) => {
      const tenant = c.get('tenant')!;
      const body = c.req.valid('json');
      const request = await loadVisibleRequest(deps, c, c.req.param('requestId'));
      if (isTerminalRequestStatus(request.status)) {
        throw new AppError('conflict', 'This request is closed and cannot be reassigned', 409);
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
        if (!(REQUEST_ASSIGNABLE_ROLES as readonly string[]).includes(target.role)) {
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
      const store = getRequestsStore(deps, c);
      const outcome = await store.assignRequest({
        organizationId: tenant.organization.id,
        requestId: request.id,
        assigneeMembershipId: body.assigneeMembershipId,
        assigneeName,
        expectedVersion: body.expectedVersion,
        actor: await resolveActor(c),
      });
      const updated = mutationOrThrow(outcome);
      return c.json(successBody(maintenanceRequestToJson(updated), c.get('requestId')));
    },
  );

  routes.get('/:requestId/comments', requirePermission(PERMISSIONS.requestsView), async (c) => {
    const tenant = c.get('tenant')!;
    const request = await loadVisibleRequest(deps, c, c.req.param('requestId'));
    const store = getRequestsStore(deps, c);
    const comments = await store.listComments(tenant.organization.id, request.id, {
      includeInternal: tenant.permissions.has(PERMISSIONS.requestsViewInternalNotes),
      membershipId: tenant.membership?.id ?? null,
    });
    return c.json(successBody(comments.map(requestCommentToJson), c.get('requestId')));
  });

  routes.post(
    '/:requestId/comments',
    requirePermission(PERMISSIONS.requestsComment),
    validate(createRequestCommentRequestSchema),
    async (c) => {
      const tenant = c.get('tenant')!;
      const body = c.req.valid('json');
      const request = await loadVisibleRequest(deps, c, c.req.param('requestId'));
      if (
        body.visibility === 'internal' &&
        !tenant.permissions.has(PERMISSIONS.requestsViewInternalNotes)
      ) {
        throw new AppError('forbidden', 'Internal notes require staff permission', 403);
      }
      if (!tenant.membership) {
        throw new AppError('forbidden', 'Insufficient permissions', 403);
      }
      const store = getRequestsStore(deps, c);
      const created = await store.createComment({
        id: crypto.randomUUID(),
        organizationId: tenant.organization.id,
        requestId: request.id,
        authorMembershipId: tenant.membership.id,
        visibility: body.visibility,
        body: body.body,
        actor: await resolveActor(c),
      });
      return c.json(successBody(requestCommentToJson(created), c.get('requestId')), 201);
    },
  );

  routes.get('/:requestId/activity', requirePermission(PERMISSIONS.requestsView), async (c) => {
    const tenant = c.get('tenant')!;
    const request = await loadVisibleRequest(deps, c, c.req.param('requestId'));
    const store = getRequestsStore(deps, c);
    const activity = await store.listActivity(tenant.organization.id, request.id);
    return c.json(successBody(activity.map(requestActivityToJson), c.get('requestId')));
  });

  // Phase 5 conversion (docs/WORK_ORDERS.md): approved -> work_order_created
  // with exactly one work order. Idempotent retry returns the existing
  // work order (200); a concurrent loser receives the winner's (200).
  routes.post(
    '/:requestId/work-order',
    validate(convertRequestToWorkOrderRequestSchema),
    async (c) => {
      const tenant = c.get('tenant')!;
      const body = c.req.valid('json');
      const request = await loadVisibleRequest(deps, c, c.req.param('requestId'));
      if (!tenant.permissions.has(PERMISSIONS.workOrdersConvert) || !tenant.membership) {
        throw new AppError('forbidden', 'Insufficient permissions to create a work order', 403);
      }
      const workOrdersStore = getWorkOrdersStore(deps, c);
      if (request.status === 'work_order_created') {
        const existing = await workOrdersStore.getWorkOrderByRequestId(
          tenant.organization.id,
          request.id,
        );
        if (existing && canViewWorkOrder(existing, actorContext(c))) {
          return c.json(successBody(workOrderToJson(existing), c.get('requestId')));
        }
        throw new AppError('not_found', 'Request not found', 404);
      }
      if (request.status !== 'approved') {
        throw new AppError(
          'conflict',
          `Request in status ${request.status} cannot be converted to a work order`,
          409,
        );
      }
      const outcome = await workOrdersStore.convertRequest({
        workOrderId: crypto.randomUUID(),
        organizationId: tenant.organization.id,
        requestId: request.id,
        expectedVersion: body.expectedVersion,
        instructions: body.instructions,
        dueDateIso: body.dueDate,
        requestSnapshot: {
          title: request.title,
          description: request.description,
          category: request.category,
          priority: request.priority,
          requesterMembershipId: request.requesterMembershipId,
          number: request.number,
        },
        actor: await resolveActor(c),
      });
      if (outcome.result === 'converted') {
        return c.json(successBody(workOrderToJson(outcome.workOrder), c.get('requestId')), 201);
      }
      if (outcome.result === 'already_converted') {
        if (canViewWorkOrder(outcome.workOrder, actorContext(c))) {
          return c.json(successBody(workOrderToJson(outcome.workOrder), c.get('requestId')));
        }
        throw new AppError('not_found', 'Request not found', 404);
      }
      if (outcome.result === 'not_found') {
        throw new AppError('not_found', 'Request not found', 404);
      }
      if (outcome.result === 'version_conflict') {
        throw new AppError(
          'conflict',
          'Request was changed by someone else. Reload and retry.',
          409,
        );
      }
      throw new AppError(
        'conflict',
        `Request in status ${request.status} cannot be converted to a work order`,
        409,
      );
    },
  );

  return routes;
}
