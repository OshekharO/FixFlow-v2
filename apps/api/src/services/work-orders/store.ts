import { and, count, desc, eq, ilike, inArray, isNull, or } from 'drizzle-orm';
import { sql } from 'drizzle-orm';
import type { FixFlowDb } from '@fixflow/db';
import {
  auditLogs,
  maintenanceRequests,
  organizationMemberships,
  user,
  workOrderComments,
  workOrderCompletions,
  workOrders,
} from '@fixflow/db';
import type {
  CommentVisibility,
  Priority,
  RequestCategory,
  WorkOrderStatus,
  WorkOrderTransitionAction,
} from '@fixflow/shared';

/**
 * Work-order persistence port (Phase 5, docs/WORK_ORDERS.md). Every
 * mutation is a SINGLE SQL statement (conversion with counter +
 * request transition + two audit rows; versioned transitions;
 * assignment; completion submit/review with completions-table writes)
 * so statement atomicity holds on the neon-http driver (ADR-0015),
 * mirroring services/requests/store.ts. Activity reads come from
 * audit_logs with entity_type='work_order' (ADR-0018).
 */

export interface WorkOrderView {
  id: string;
  organizationId: string;
  number: string;
  requestId: string;
  requestNumber: string;
  title: string;
  description: string;
  category: RequestCategory;
  priority: Priority;
  status: WorkOrderStatus;
  version: number;
  assigneeMembershipId: string | null;
  assigneeName: string | null;
  requesterMembershipId: string;
  requesterName: string | null;
  createdByMembershipId: string;
  createdByName: string | null;
  dueDate: Date | null;
  startedAt: Date | null;
  completionSubmittedAt: Date | null;
  completionSummary: string | null;
  verifiedAt: Date | null;
  closedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface WorkOrderCompletionView {
  id: string;
  organizationId: string;
  workOrderId: string;
  submittedByMembershipId: string;
  submittedByName: string | null;
  summary: string;
  submittedAt: Date;
  reviewedByMembershipId: string | null;
  reviewedAt: Date | null;
  reviewOutcome: 'verified' | 'rejected' | null;
  rejectionReason: string | null;
}

export interface WorkOrderCommentView {
  id: string;
  organizationId: string;
  workOrderId: string;
  authorMembershipId: string;
  authorName: string | null;
  visibility: CommentVisibility;
  body: string;
  createdAt: Date;
}

export interface WorkOrderActivityView {
  id: string;
  action: string;
  actorMembershipId: string | null;
  actorName: string | null;
  metadata: Record<string, unknown>;
  createdAt: Date;
}

export interface WorkOrderViewScope {
  orgWide: boolean;
  membershipId: string | null;
}

export interface WorkOrderListFilters {
  status?: WorkOrderStatus | undefined;
  priority?: Priority | undefined;
  category?: RequestCategory | undefined;
  assigneeMembershipId?: string | undefined;
  requesterMembershipId?: string | undefined;
  mineMembershipId?: string | undefined;
  scope?: 'unassigned' | 'pending_verification' | undefined;
  q?: string | undefined;
}

export interface WorkOrderCounts {
  open: number;
  inProgress: number;
  onHold: number;
  pendingVerification: number;
  unassigned: number;
  mine: number;
}

export interface WorkOrderActor {
  userId: string;
  membershipId: string | null;
  name: string | null;
  ipAddress?: string | null;
}

export type WorkOrderMutationResult =
  | { result: 'updated'; workOrder: WorkOrderView }
  | { result: 'not_found' }
  | { result: 'version_conflict' };

export type ConvertRequestResult =
  | { result: 'converted'; workOrder: WorkOrderView }
  | { result: 'already_converted'; workOrder: WorkOrderView }
  | { result: 'not_found' }
  | { result: 'version_conflict' }
  | { result: 'ineligible' };

export interface TechnicianWorkload {
  membershipId: string;
  activeWorkOrders: number;
  inProgressWorkOrders: number;
}

const ACTIVE_ASSIGNEE_STATUSES: WorkOrderStatus[] = ['assigned', 'in_progress', 'on_hold'];

export interface WorkOrdersStore {
  convertRequest(args: {
    workOrderId: string;
    organizationId: string;
    requestId: string;
    expectedVersion: number;
    instructions?: string | undefined;
    dueDateIso?: string | undefined;
    requestSnapshot: {
      title: string;
      description: string;
      category: RequestCategory;
      priority: Priority;
      requesterMembershipId: string;
      number: string;
    };
    actor: WorkOrderActor;
  }): Promise<ConvertRequestResult>;
  getWorkOrder(organizationId: string, workOrderId: string): Promise<WorkOrderView | null>;
  getWorkOrderByRequestId(organizationId: string, requestId: string): Promise<WorkOrderView | null>;
  listWorkOrders(args: {
    organizationId: string;
    scope: WorkOrderViewScope;
    filters: WorkOrderListFilters;
    limit: number;
    offset: number;
  }): Promise<{ items: WorkOrderView[]; total: number }>;
  applyTransition(args: {
    organizationId: string;
    workOrderId: string;
    action: WorkOrderTransitionAction;
    fromStatus: WorkOrderStatus;
    toStatus: WorkOrderStatus;
    expectedVersion: number;
    reason?: string | undefined;
    actor: WorkOrderActor;
  }): Promise<WorkOrderMutationResult>;
  assignWorkOrder(args: {
    organizationId: string;
    workOrderId: string;
    assigneeMembershipId: string | null;
    assigneeName: string | null;
    expectedVersion: number;
    actor: WorkOrderActor;
  }): Promise<WorkOrderMutationResult>;
  submitCompletion(args: {
    organizationId: string;
    workOrderId: string;
    completionId: string;
    summary: string;
    expectedVersion: number;
    actor: WorkOrderActor;
  }): Promise<WorkOrderMutationResult>;
  reviewCompletion(args: {
    organizationId: string;
    workOrderId: string;
    outcome: 'verified' | 'rejected';
    reason?: string | undefined;
    expectedVersion: number;
    actor: WorkOrderActor;
  }): Promise<WorkOrderMutationResult>;
  listCompletions(organizationId: string, workOrderId: string): Promise<WorkOrderCompletionView[]>;
  createComment(args: {
    id: string;
    organizationId: string;
    workOrderId: string;
    authorMembershipId: string;
    visibility: CommentVisibility;
    body: string;
    actor: WorkOrderActor;
  }): Promise<WorkOrderCommentView>;
  listComments(
    organizationId: string,
    workOrderId: string,
    viewer: { includeInternal: boolean; membershipId: string | null },
  ): Promise<WorkOrderCommentView[]>;
  listActivity(organizationId: string, workOrderId: string): Promise<WorkOrderActivityView[]>;
  countWorkOrders(organizationId: string, scope: WorkOrderViewScope): Promise<WorkOrderCounts>;
  listTechnicianWorkload(organizationId: string): Promise<TechnicianWorkload[]>;
}

function rowsOf(result: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(result)) return result as Array<Record<string, unknown>>;
  const rows = (result as { rows?: unknown })?.rows;
  return Array.isArray(rows) ? (rows as Array<Record<string, unknown>>) : [];
}

function toDate(value: unknown): Date | null {
  if (value === null || value === undefined) return null;
  return value instanceof Date ? value : new Date(String(value));
}

function nullableString(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}

/** Map a snake_case CTE result row (work_orders.* + joined aliases). */
function workOrderViewFromRow(row: Record<string, unknown>): WorkOrderView {
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    number: String(row.number),
    requestId: String(row.request_id),
    requestNumber: String(row.request_number),
    title: String(row.title),
    description: String(row.description),
    category: String(row.category) as RequestCategory,
    priority: String(row.priority) as Priority,
    status: String(row.status) as WorkOrderStatus,
    version: Number(row.version),
    assigneeMembershipId: nullableString(row.assignee_membership_id),
    assigneeName: nullableString(row.assignee_name),
    requesterMembershipId: String(row.requester_membership_id),
    requesterName: nullableString(row.requester_name),
    createdByMembershipId: String(row.created_by_membership_id),
    createdByName: nullableString(row.creator_name),
    dueDate: toDate(row.due_date),
    startedAt: toDate(row.started_at),
    completionSubmittedAt: toDate(row.completion_submitted_at),
    completionSummary: nullableString(row.completion_summary),
    verifiedAt: toDate(row.verified_at),
    closedAt: toDate(row.closed_at),
    createdAt: toDate(row.created_at) ?? new Date(),
    updatedAt: toDate(row.updated_at) ?? new Date(),
  };
}

function finalSelect(alias: string): string {
  return `
    SELECT wo.id, wo.organization_id, wo.number, wo.request_id,
           wo.title, wo.description, wo.category, wo.priority, wo.status,
           wo.version, wo.assignee_membership_id, wo.requester_membership_id,
           wo.created_by_membership_id, wo.due_date, wo.started_at,
           wo.completion_submitted_at, wo.verified_at, wo.closed_at,
           wo.created_at, wo.updated_at,
           req.number AS request_number,
           requester_user.name AS requester_name,
           assignee_user.name AS assignee_name,
           creator_user.name AS creator_name,
           latest.summary AS completion_summary
    FROM ${alias} wo
    LEFT JOIN maintenance_requests req ON req.id = wo.request_id
    LEFT JOIN organization_memberships requester_m
      ON requester_m.id = wo.requester_membership_id
    LEFT JOIN "user" requester_user ON requester_user.id = requester_m.user_id
    LEFT JOIN organization_memberships assignee_m
      ON assignee_m.id = wo.assignee_membership_id
    LEFT JOIN "user" assignee_user ON assignee_user.id = assignee_m.user_id
    LEFT JOIN organization_memberships creator_m
      ON creator_m.id = wo.created_by_membership_id
    LEFT JOIN "user" creator_user ON creator_user.id = creator_m.user_id
    LEFT JOIN LATERAL (
      SELECT c.summary FROM work_order_completions c
      WHERE c.work_order_id = wo.id
      ORDER BY c.submitted_at DESC, c.id DESC LIMIT 1
    ) latest ON true
  `;
}

export function createDrizzleWorkOrdersStore(db: FixFlowDb): WorkOrdersStore {
  async function exists(organizationId: string, workOrderId: string): Promise<boolean> {
    const [row] = await db
      .select({ id: workOrders.id })
      .from(workOrders)
      .where(and(eq(workOrders.organizationId, organizationId), eq(workOrders.id, workOrderId)))
      .limit(1);
    return Boolean(row);
  }

  /** Latest completion summary per work order id (second pass for lists). */
  async function latestSummaries(workOrderIds: string[]): Promise<Map<string, string | null>> {
    const summaries = new Map<string, string | null>();
    if (workOrderIds.length === 0) return summaries;
    const rows = await db
      .select({
        workOrderId: workOrderCompletions.workOrderId,
        summary: workOrderCompletions.summary,
      })
      .from(workOrderCompletions)
      .where(inArray(workOrderCompletions.workOrderId, workOrderIds))
      .orderBy(desc(workOrderCompletions.submittedAt), desc(workOrderCompletions.id));
    for (const row of rows) {
      if (!summaries.has(row.workOrderId)) summaries.set(row.workOrderId, row.summary);
    }
    return summaries;
  }

  /** Assignee display names by membership id (second pass for lists). */
  async function assigneeNames(membershipIds: string[]): Promise<Map<string, string | null>> {
    const names = new Map<string, string | null>();
    if (membershipIds.length === 0) return names;
    const rows = await db
      .select({ membershipId: organizationMemberships.id, name: user.name })
      .from(organizationMemberships)
      .leftJoin(user, eq(organizationMemberships.userId, user.id))
      .where(inArray(organizationMemberships.id, membershipIds));
    for (const row of rows) names.set(row.membershipId, row.name ?? null);
    return names;
  }

  async function getOne(organizationId: string, workOrderId: string) {
    const rows = await db
      .select({
        workOrder: workOrders,
        requestNumber: maintenanceRequests.number,
        requesterName: user.name,
        creatorName: sql<string | null>`creator_user.name`,
      })
      .from(workOrders)
      .leftJoin(maintenanceRequests, eq(workOrders.requestId, maintenanceRequests.id))
      .leftJoin(
        organizationMemberships,
        eq(workOrders.requesterMembershipId, organizationMemberships.id),
      )
      .leftJoin(user, eq(organizationMemberships.userId, user.id))
      .leftJoin(
        sql`organization_memberships creator_m`,
        sql`creator_m.id = ${workOrders.createdByMembershipId}`,
      )
      .leftJoin(sql`"user" creator_user`, sql`creator_user.id = creator_m.user_id`)
      .where(and(eq(workOrders.organizationId, organizationId), eq(workOrders.id, workOrderId)))
      .limit(1);
    const row = rows[0];
    if (!row) return null;
    const wo = row.workOrder;
    const [assigneeNameMap, summaryMap] = await Promise.all([
      wo.assigneeMembershipId
        ? assigneeNames([wo.assigneeMembershipId])
        : Promise.resolve(new Map<string, string | null>()),
      latestSummaries([wo.id]),
    ]);
    return {
      ...wo,
      category: wo.category as RequestCategory,
      priority: wo.priority as Priority,
      status: wo.status as WorkOrderStatus,
      requestNumber: row.requestNumber ?? '',
      requesterName: row.requesterName ?? null,
      createdByName: row.creatorName ?? null,
      assigneeName: wo.assigneeMembershipId
        ? (assigneeNameMap.get(wo.assigneeMembershipId) ?? null)
        : null,
      completionSummary: summaryMap.get(wo.id) ?? null,
    } satisfies WorkOrderView;
  }

  function mutationFromRows(
    rows: Array<Record<string, unknown>>,
    organizationId: string,
    workOrderId: string,
  ): Promise<WorkOrderMutationResult> {
    const first = rows[0];
    if (!first) {
      return exists(organizationId, workOrderId).then((found) =>
        found ? { result: 'version_conflict' as const } : { result: 'not_found' as const },
      );
    }
    return Promise.resolve({
      result: 'updated' as const,
      workOrder: workOrderViewFromRow(first),
    });
  }

  return {
    async convertRequest(args) {
      const rows = rowsOf(
        await db.execute(sql`
          WITH upd AS (
            UPDATE maintenance_requests r
            SET status = 'work_order_created'::request_status,
                version = r.version + 1,
                updated_at = now()
            WHERE r.id = ${args.requestId}
              AND r.organization_id = ${args.organizationId}
              AND r.status = 'approved'::request_status
              AND r.version = ${args.expectedVersion}
            RETURNING r.*
          ),
          allocated AS (
            INSERT INTO organization_work_order_counters
              (organization_id, next_sequence, updated_at)
            SELECT ${args.organizationId}, 1, now() FROM upd
            ON CONFLICT (organization_id)
            DO UPDATE SET next_sequence = organization_work_order_counters.next_sequence + 1,
                          updated_at = now()
            RETURNING next_sequence
          ),
          created AS (
            INSERT INTO work_orders
              (id, organization_id, number, request_id, requester_membership_id,
               created_by_membership_id, title, description, category, priority,
               status, version, due_date, created_at, updated_at)
            SELECT ${args.workOrderId}, ${args.organizationId},
                   'WO-' || lpad(allocated.next_sequence::text, 6, '0'),
                   upd.id, upd.requester_membership_id, ${args.actor.membershipId},
                   upd.title, COALESCE(${args.instructions ?? null}, upd.description),
                   upd.category, upd.priority, 'open'::work_order_status, 1,
                   ${args.dueDateIso ?? null}::timestamptz, now(), now()
            FROM upd, allocated
            RETURNING *
          ),
          audit_request AS (
            INSERT INTO audit_logs
              (id, organization_id, actor_user_id, actor_membership_id, action,
               entity_type, entity_id, metadata, ip_address, created_at)
            SELECT gen_random_uuid(), ${args.organizationId}, ${args.actor.userId},
                   ${args.actor.membershipId}, 'request.converted',
                   'maintenance_request', upd.id::text,
                   jsonb_build_object('workOrderId', created.id::text,
                                      'workOrderNumber', created.number,
                                      'fromStatus', 'approved',
                                      'toStatus', 'work_order_created'),
                   ${args.actor.ipAddress ?? null}, now()
            FROM created, upd
            RETURNING id
          ),
          audit_work_order AS (
            INSERT INTO audit_logs
              (id, organization_id, actor_user_id, actor_membership_id, action,
               entity_type, entity_id, metadata, ip_address, created_at)
            SELECT gen_random_uuid(), ${args.organizationId}, ${args.actor.userId},
                   ${args.actor.membershipId}, 'work_order.created',
                   'work_order', created.id::text,
                   jsonb_build_object('requestId', upd.id::text,
                                      'requestNumber', upd.number),
                   ${args.actor.ipAddress ?? null}, now()
            FROM created, upd
            RETURNING id
          )
          ${sql.raw(finalSelect('created'))}
        `),
      );
      const first = rows[0];
      if (first) {
        return { result: 'converted', workOrder: workOrderViewFromRow(first) };
      }
      const byRequest = await getOneByRequest(args.organizationId, args.requestId);
      if (byRequest) return { result: 'already_converted', workOrder: byRequest };
      const [requestRow] = await db
        .select({ status: maintenanceRequests.status })
        .from(maintenanceRequests)
        .where(
          and(
            eq(maintenanceRequests.organizationId, args.organizationId),
            eq(maintenanceRequests.id, args.requestId),
          ),
        )
        .limit(1);
      if (!requestRow) return { result: 'not_found' };
      return requestRow.status === 'approved'
        ? { result: 'version_conflict' }
        : { result: 'ineligible' };
    },

    async getWorkOrder(organizationId, workOrderId) {
      return getOne(organizationId, workOrderId);
    },

    async getWorkOrderByRequestId(organizationId, requestId) {
      return getOneByRequest(organizationId, requestId);
    },

    async listWorkOrders(args) {
      const conditions = [eq(workOrders.organizationId, args.organizationId)];
      if (!args.scope.orgWide) {
        if (!args.scope.membershipId) return { items: [], total: 0 };
        const mid = args.scope.membershipId;
        conditions.push(
          or(eq(workOrders.requesterMembershipId, mid), eq(workOrders.assigneeMembershipId, mid))!,
        );
      }
      const {
        status,
        priority,
        category,
        assigneeMembershipId,
        requesterMembershipId,
        mineMembershipId,
        scope,
        q,
      } = args.filters;
      if (status) conditions.push(eq(workOrders.status, status));
      if (priority) conditions.push(eq(workOrders.priority, priority));
      if (category) conditions.push(eq(workOrders.category, category));
      if (assigneeMembershipId) {
        conditions.push(eq(workOrders.assigneeMembershipId, assigneeMembershipId));
      }
      if (requesterMembershipId) {
        conditions.push(eq(workOrders.requesterMembershipId, requesterMembershipId));
      }
      if (mineMembershipId) conditions.push(eq(workOrders.assigneeMembershipId, mineMembershipId));
      if (scope === 'unassigned') {
        conditions.push(isNull(workOrders.assigneeMembershipId));
        conditions.push(inArray(workOrders.status, ['open', 'assigned', 'in_progress', 'on_hold']));
      }
      if (scope === 'pending_verification') {
        conditions.push(eq(workOrders.status, 'completed_pending_verification'));
      }
      if (q) {
        const pattern = `%${q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
        conditions.push(
          or(
            ilike(workOrders.title, pattern),
            ilike(workOrders.number, pattern),
            ilike(maintenanceRequests.number, pattern),
          )!,
        );
      }
      const where = and(...conditions);
      // The q condition references maintenance_requests.number; the count
      // query needs the same 1:1 join as the page query (request_id is an FK).
      const [totalRow] = await db
        .select({ value: count() })
        .from(workOrders)
        .leftJoin(maintenanceRequests, eq(workOrders.requestId, maintenanceRequests.id))
        .where(where);
      const rows = await db
        .select({
          workOrder: workOrders,
          requestNumber: maintenanceRequests.number,
          requesterName: user.name,
          creatorName: sql<string | null>`creator_user.name`,
        })
        .from(workOrders)
        .leftJoin(maintenanceRequests, eq(workOrders.requestId, maintenanceRequests.id))
        .leftJoin(
          organizationMemberships,
          eq(workOrders.requesterMembershipId, organizationMemberships.id),
        )
        .leftJoin(user, eq(organizationMemberships.userId, user.id))
        .leftJoin(
          sql`organization_memberships creator_m`,
          sql`creator_m.id = ${workOrders.createdByMembershipId}`,
        )
        .leftJoin(sql`"user" creator_user`, sql`creator_user.id = creator_m.user_id`)
        .where(where)
        .orderBy(desc(workOrders.createdAt), desc(workOrders.id))
        .limit(args.limit)
        .offset(args.offset);
      const ids = rows.map((r) => r.workOrder.id);
      const assigneeIds = [
        ...new Set(rows.map((r) => r.workOrder.assigneeMembershipId).filter((id) => id !== null)),
      ] as string[];
      const [summaryMap, nameMap] = await Promise.all([
        latestSummaries(ids),
        assigneeNames(assigneeIds),
      ]);
      const items: WorkOrderView[] = rows.map((r) => ({
        ...r.workOrder,
        category: r.workOrder.category as RequestCategory,
        priority: r.workOrder.priority as Priority,
        status: r.workOrder.status as WorkOrderStatus,
        requestNumber: r.requestNumber ?? '',
        requesterName: r.requesterName ?? null,
        createdByName: r.creatorName ?? null,
        assigneeName: r.workOrder.assigneeMembershipId
          ? (nameMap.get(r.workOrder.assigneeMembershipId) ?? null)
          : null,
        completionSummary: summaryMap.get(r.workOrder.id) ?? null,
      }));
      return { items, total: totalRow?.value ?? 0 };
    },

    async applyTransition(args) {
      const rows = rowsOf(
        await db.execute(sql`
          WITH updated AS (
            UPDATE work_orders w
            SET status = ${args.toStatus}::work_order_status,
                version = w.version + 1,
                updated_at = now(),
                started_at = CASE
                  WHEN ${args.action} = 'start_work' AND w.started_at IS NULL THEN now()
                  ELSE w.started_at END,
                verified_at = CASE
                  WHEN ${args.toStatus} = 'verified_closed' THEN now()
                  ELSE w.verified_at END,
                closed_at = CASE
                  WHEN ${args.toStatus} = 'verified_closed' THEN now()
                  ELSE w.closed_at END
            WHERE w.id = ${args.workOrderId}
              AND w.organization_id = ${args.organizationId}
              AND w.status = ${args.fromStatus}::work_order_status
              AND w.version = ${args.expectedVersion}
            RETURNING w.*
          ),
          audit AS (
            INSERT INTO audit_logs
              (id, organization_id, actor_user_id, actor_membership_id, action,
               entity_type, entity_id, metadata, ip_address, created_at)
            SELECT gen_random_uuid(), ${args.organizationId}, ${args.actor.userId},
                   ${args.actor.membershipId}, 'work_order.status_changed',
                   'work_order', updated.id::text,
                   ${JSON.stringify({
                     action: args.action,
                     fromStatus: args.fromStatus,
                     toStatus: args.toStatus,
                     ...(args.reason !== undefined ? { reason: args.reason } : {}),
                   })}::jsonb,
                   ${args.actor.ipAddress ?? null}, now()
            FROM updated
            RETURNING id
          )
          ${sql.raw(finalSelect('updated'))}
        `),
      );
      return mutationFromRows(rows, args.organizationId, args.workOrderId);
    },

    async assignWorkOrder(args) {
      const rows = rowsOf(
        await db.execute(sql`
          WITH existing AS (
            SELECT * FROM work_orders
            WHERE id = ${args.workOrderId} AND organization_id = ${args.organizationId}
          ),
          updated AS (
            UPDATE work_orders w
            SET assignee_membership_id = ${args.assigneeMembershipId}::uuid,
                status = CASE WHEN ${args.assigneeMembershipId}::uuid IS NULL
                              THEN 'open'::work_order_status
                              ELSE 'assigned'::work_order_status END,
                version = w.version + 1,
                updated_at = now()
            FROM existing e
            WHERE w.id = e.id
              AND w.version = ${args.expectedVersion}
              AND w.status IN ('open'::work_order_status, 'assigned'::work_order_status)
            RETURNING w.*
          ),
          audit AS (
            INSERT INTO audit_logs
              (id, organization_id, actor_user_id, actor_membership_id, action,
               entity_type, entity_id, metadata, ip_address, created_at)
            SELECT gen_random_uuid(), ${args.organizationId}, ${args.actor.userId},
                   ${args.actor.membershipId},
                   CASE WHEN ${args.assigneeMembershipId}::uuid IS NULL
                        THEN 'work_order.assignee_removed' ELSE 'work_order.assigned' END,
                   'work_order', updated.id::text,
                   jsonb_build_object(
                     'previousAssigneeMembershipId', existing.assignee_membership_id::text,
                     'assigneeMembershipId', ${args.assigneeMembershipId}::uuid),
                   ${args.actor.ipAddress ?? null}, now()
            FROM existing, updated
            RETURNING id
          )
          ${sql.raw(finalSelect('updated'))}
        `),
      );
      const outcome = await mutationFromRows(rows, args.organizationId, args.workOrderId);
      if (
        outcome.result === 'updated' &&
        !outcome.workOrder.assigneeName &&
        args.assigneeMembershipId
      ) {
        outcome.workOrder.assigneeName = args.assigneeName;
      }
      return outcome;
    },

    async submitCompletion(args) {
      const rows = rowsOf(
        await db.execute(sql`
          WITH updated AS (
            UPDATE work_orders w
            SET status = 'completed_pending_verification'::work_order_status,
                completion_submitted_at = now(),
                version = w.version + 1,
                updated_at = now()
            WHERE w.id = ${args.workOrderId}
              AND w.organization_id = ${args.organizationId}
              AND w.status = 'in_progress'::work_order_status
              AND w.version = ${args.expectedVersion}
            RETURNING w.*
          ),
          completion AS (
            INSERT INTO work_order_completions
              (id, organization_id, work_order_id, submitted_by_membership_id, summary, submitted_at)
            SELECT ${args.completionId}, ${args.organizationId}, updated.id,
                   ${args.actor.membershipId}, ${args.summary}, now()
            FROM updated
            RETURNING id
          ),
          audit AS (
            INSERT INTO audit_logs
              (id, organization_id, actor_user_id, actor_membership_id, action,
               entity_type, entity_id, metadata, ip_address, created_at)
            SELECT gen_random_uuid(), ${args.organizationId}, ${args.actor.userId},
                   ${args.actor.membershipId}, 'work_order.completion_submitted',
                   'work_order', updated.id::text,
                   jsonb_build_object('completionId', completion.id::text),
                   ${args.actor.ipAddress ?? null}, now()
            FROM updated, completion
            RETURNING id
          )
          ${sql.raw(finalSelect('updated'))}
        `),
      );
      // The final SELECT shares the statement snapshot, so its lateral
      // latest-completion join cannot see the row just inserted by the
      // completion CTE; the submitted summary is known locally.
      const outcome = await mutationFromRows(rows, args.organizationId, args.workOrderId);
      if (outcome.result === 'updated') {
        outcome.workOrder.completionSummary = args.summary;
      }
      return outcome;
    },

    async reviewCompletion(args) {
      const toStatus = args.outcome === 'verified' ? 'verified_closed' : 'in_progress';
      const rows = rowsOf(
        await db.execute(sql`
          WITH updated AS (
            UPDATE work_orders w
            SET status = ${toStatus}::work_order_status,
                version = w.version + 1,
                updated_at = now(),
                verified_at = CASE
                  WHEN ${toStatus} = 'verified_closed' THEN now() ELSE w.verified_at END,
                closed_at = CASE
                  WHEN ${toStatus} = 'verified_closed' THEN now() ELSE w.closed_at END
            WHERE w.id = ${args.workOrderId}
              AND w.organization_id = ${args.organizationId}
              AND w.status = 'completed_pending_verification'::work_order_status
              AND w.version = ${args.expectedVersion}
            RETURNING w.*
          ),
          reviewed AS (
            UPDATE work_order_completions c
            SET review_outcome = ${args.outcome}::work_order_review_outcome,
                reviewed_by_membership_id = ${args.actor.membershipId},
                reviewed_at = now(),
                rejection_reason = ${args.outcome === 'rejected' ? (args.reason ?? null) : null}
            WHERE c.id = (
              SELECT c2.id FROM work_order_completions c2, updated u
              WHERE c2.work_order_id = u.id
                AND c2.organization_id = ${args.organizationId}
                AND c2.review_outcome IS NULL
              ORDER BY c2.submitted_at DESC, c2.id DESC
              LIMIT 1
            )
            RETURNING c.id
          ),
          audit AS (
            INSERT INTO audit_logs
              (id, organization_id, actor_user_id, actor_membership_id, action,
               entity_type, entity_id, metadata, ip_address, created_at)
            SELECT gen_random_uuid(), ${args.organizationId}, ${args.actor.userId},
                   ${args.actor.membershipId},
                   CASE WHEN ${args.outcome} = 'verified'
                        THEN 'work_order.completion_verified'
                        ELSE 'work_order.completion_rejected' END,
                   'work_order', updated.id::text,
                   jsonb_build_object('completionId', reviewed.id::text)
                     || ${JSON.stringify(args.reason !== undefined ? { reason: args.reason } : {})}::jsonb,
                   ${args.actor.ipAddress ?? null}, now()
            FROM updated, reviewed
            RETURNING id
          )
          ${sql.raw(finalSelect('updated'))}
        `),
      );
      return mutationFromRows(rows, args.organizationId, args.workOrderId);
    },

    async listCompletions(organizationId, workOrderId) {
      const rows = await db
        .select({ completion: workOrderCompletions, submittedByName: user.name })
        .from(workOrderCompletions)
        .leftJoin(
          organizationMemberships,
          eq(workOrderCompletions.submittedByMembershipId, organizationMemberships.id),
        )
        .leftJoin(user, eq(organizationMemberships.userId, user.id))
        .where(
          and(
            eq(workOrderCompletions.organizationId, organizationId),
            eq(workOrderCompletions.workOrderId, workOrderId),
          ),
        )
        .orderBy(desc(workOrderCompletions.submittedAt), desc(workOrderCompletions.id));
      return rows.map((r) => ({
        ...r.completion,
        reviewOutcome: r.completion.reviewOutcome as 'verified' | 'rejected' | null,
        submittedByName: r.submittedByName ?? null,
      }));
    },

    async createComment(args) {
      const rows = rowsOf(
        await db.execute(sql`
          WITH created AS (
            INSERT INTO work_order_comments
              (id, organization_id, work_order_id, author_membership_id, visibility, body, created_at)
            VALUES (${args.id}, ${args.organizationId}, ${args.workOrderId},
                    ${args.authorMembershipId}, ${args.visibility}, ${args.body}, now())
            RETURNING *
          ),
          audit AS (
            INSERT INTO audit_logs
              (id, organization_id, actor_user_id, actor_membership_id, action,
               entity_type, entity_id, metadata, ip_address, created_at)
            SELECT gen_random_uuid(), ${args.organizationId}, ${args.actor.userId},
                   ${args.actor.membershipId}, 'work_order.comment_added',
                   'work_order', created.work_order_id::text,
                   jsonb_build_object('commentId', created.id::text,
                                      'visibility', created.visibility::text),
                   ${args.actor.ipAddress ?? null}, now()
            FROM created
            RETURNING id
          )
          SELECT created.id, created.organization_id, created.work_order_id,
                 created.author_membership_id, created.visibility, created.body,
                 created.created_at, author_user.name AS author_name
          FROM created
          LEFT JOIN organization_memberships author_m
            ON author_m.id = created.author_membership_id
          LEFT JOIN "user" author_user ON author_user.id = author_m.user_id
        `),
      );
      const first = rows[0];
      if (!first) throw new Error('create_comment_failed');
      return {
        id: String(first.id),
        organizationId: String(first.organization_id),
        workOrderId: String(first.work_order_id),
        authorMembershipId: String(first.author_membership_id),
        authorName: first.author_name ? String(first.author_name) : args.actor.name,
        visibility: String(first.visibility) as CommentVisibility,
        body: String(first.body),
        createdAt: toDate(first.created_at) ?? new Date(),
      };
    },

    async listComments(organizationId, workOrderId, viewer) {
      const visibilityCondition = viewer.includeInternal
        ? undefined
        : viewer.membershipId
          ? or(
              eq(workOrderComments.visibility, 'public'),
              eq(workOrderComments.authorMembershipId, viewer.membershipId),
            )
          : eq(workOrderComments.visibility, 'public');
      const rows = await db
        .select({ comment: workOrderComments, authorName: user.name })
        .from(workOrderComments)
        .leftJoin(
          organizationMemberships,
          eq(workOrderComments.authorMembershipId, organizationMemberships.id),
        )
        .leftJoin(user, eq(organizationMemberships.userId, user.id))
        .where(
          and(
            eq(workOrderComments.organizationId, organizationId),
            eq(workOrderComments.workOrderId, workOrderId),
            visibilityCondition,
          ),
        )
        .orderBy(workOrderComments.createdAt, workOrderComments.id);
      return rows.map((r) => ({
        ...r.comment,
        visibility: r.comment.visibility as CommentVisibility,
        authorName: r.authorName ?? null,
      }));
    },

    async listActivity(organizationId, workOrderId) {
      const rows = await db
        .select({ audit: auditLogs, actorName: user.name })
        .from(auditLogs)
        .leftJoin(user, eq(auditLogs.actorUserId, user.id))
        .where(
          and(
            eq(auditLogs.organizationId, organizationId),
            eq(auditLogs.entityType, 'work_order'),
            eq(auditLogs.entityId, workOrderId),
          ),
        )
        .orderBy(auditLogs.createdAt, auditLogs.id)
        .limit(200);
      return rows.map((r) => ({
        id: r.audit.id,
        action: r.audit.action,
        actorMembershipId: r.audit.actorMembershipId,
        actorName: r.actorName ?? null,
        metadata: r.audit.metadata ?? {},
        createdAt: r.audit.createdAt,
      }));
    },

    async countWorkOrders(organizationId, scope) {
      const counts: WorkOrderCounts = {
        open: 0,
        inProgress: 0,
        onHold: 0,
        pendingVerification: 0,
        unassigned: 0,
        mine: 0,
      };
      if (!scope.orgWide && !scope.membershipId) return counts;
      const conditions = [eq(workOrders.organizationId, organizationId)];
      if (!scope.orgWide) {
        const mid = scope.membershipId!;
        conditions.push(
          or(eq(workOrders.requesterMembershipId, mid), eq(workOrders.assigneeMembershipId, mid))!,
        );
      }
      const rows = await db
        .select({
          status: workOrders.status,
          assigneeMembershipId: workOrders.assigneeMembershipId,
          value: count(),
        })
        .from(workOrders)
        .where(and(...conditions))
        .groupBy(workOrders.status, workOrders.assigneeMembershipId);
      const nonTerminal = ['open', 'assigned', 'in_progress', 'on_hold'] as const;
      for (const row of rows) {
        if (row.status === 'open' || row.status === 'assigned') counts.open += row.value;
        if (row.status === 'in_progress') counts.inProgress += row.value;
        if (row.status === 'on_hold') counts.onHold += row.value;
        if (row.status === 'completed_pending_verification') {
          counts.pendingVerification += row.value;
        }
        if (
          row.assigneeMembershipId === null &&
          (nonTerminal as readonly string[]).includes(row.status)
        ) {
          counts.unassigned += row.value;
        }
        if (
          scope.membershipId &&
          row.assigneeMembershipId === scope.membershipId &&
          ACTIVE_ASSIGNEE_STATUSES.includes(row.status as WorkOrderStatus)
        ) {
          counts.mine += row.value;
        }
      }
      return counts;
    },

    async listTechnicianWorkload(organizationId) {
      const active = await db
        .select({
          assigneeMembershipId: workOrders.assigneeMembershipId,
          status: workOrders.status,
          value: count(),
        })
        .from(workOrders)
        .where(
          and(
            eq(workOrders.organizationId, organizationId),
            inArray(workOrders.status, ACTIVE_ASSIGNEE_STATUSES),
          ),
        )
        .groupBy(workOrders.assigneeMembershipId, workOrders.status);
      const byTech = new Map<string, TechnicianWorkload>();
      for (const row of active) {
        if (!row.assigneeMembershipId) continue;
        const entry = byTech.get(row.assigneeMembershipId) ?? {
          membershipId: row.assigneeMembershipId,
          activeWorkOrders: 0,
          inProgressWorkOrders: 0,
        };
        entry.activeWorkOrders += row.value;
        if (row.status === 'in_progress' || row.status === 'on_hold') {
          entry.inProgressWorkOrders += row.value;
        }
        byTech.set(row.assigneeMembershipId, entry);
      }
      return [...byTech.values()];
    },
  };

  async function getOneByRequest(organizationId: string, requestId: string) {
    const [row] = await db
      .select({ id: workOrders.id })
      .from(workOrders)
      .where(
        and(eq(workOrders.organizationId, organizationId), eq(workOrders.requestId, requestId)),
      )
      .limit(1);
    if (!row) return null;
    return getOne(organizationId, row.id);
  }
}
