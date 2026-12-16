import { and, count, desc, eq, ilike, inArray, or } from 'drizzle-orm';
import { sql } from 'drizzle-orm';
import type { FixFlowDb } from '@fixflow/db';
import {
  auditLogs,
  maintenanceRequestComments,
  maintenanceRequests,
  organizationMemberships,
  user,
  workOrders,
} from '@fixflow/db';
import type {
  CommentVisibility,
  Priority,
  RequestCategory,
  RequestStatus,
  RequestTransitionAction,
} from '@fixflow/shared';

/**
 * Maintenance-request persistence port (Phase 4, docs/MAINTENANCE_REQUESTS.md).
 * Production implementation talks to Neon via Drizzle. Every mutation is a
 * SINGLE SQL statement (counter allocation / versioned update / transition /
 * assignment / comment + its audit row) so statement atomicity holds on the
 * neon-http driver (ADR-0015), mirroring services/identity/store.ts.
 * Activity reads come from audit_logs (ADR-0017).
 */

export interface MaintenanceRequestView {
  id: string;
  organizationId: string;
  number: string;
  title: string;
  description: string;
  category: RequestCategory;
  priority: Priority;
  status: RequestStatus;
  version: number;
  requesterMembershipId: string;
  assigneeMembershipId: string | null;
  /** Phase 5: work order converted from this request, if any. */
  workOrderId: string | null;
  requesterName: string | null;
  assigneeName: string | null;
  completedAt: Date | null;
  verifiedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface RequestCommentView {
  id: string;
  organizationId: string;
  requestId: string;
  authorMembershipId: string;
  authorName: string | null;
  visibility: CommentVisibility;
  body: string;
  createdAt: Date;
}

export interface RequestActivityView {
  id: string;
  action: string;
  actorMembershipId: string | null;
  actorName: string | null;
  metadata: Record<string, unknown>;
  createdAt: Date;
}

export interface RequestViewScope {
  orgWide: boolean;
  membershipId: string | null;
}

export interface RequestListFilters {
  status?: RequestStatus | undefined;
  priority?: Priority | undefined;
  category?: RequestCategory | undefined;
  q?: string | undefined;
}

export interface RequestCounts {
  open: number;
  awaitingReview: number;
  inProgress: number;
  resolved: number;
}

export interface RequestActor {
  userId: string;
  membershipId: string | null;
  name: string | null;
  ipAddress?: string | null;
}

export type RequestMutationResult =
  | { result: 'updated'; request: MaintenanceRequestView }
  | { result: 'not_found' }
  | { result: 'version_conflict' };

export interface RequestsStore {
  createRequest(args: {
    id: string;
    organizationId: string;
    requesterMembershipId: string;
    requesterName: string | null;
    title: string;
    description: string;
    category: RequestCategory;
    priority: Priority;
    actor: RequestActor;
  }): Promise<MaintenanceRequestView>;
  getRequest(organizationId: string, requestId: string): Promise<MaintenanceRequestView | null>;
  listRequests(args: {
    organizationId: string;
    scope: RequestViewScope;
    filters: RequestListFilters;
    limit: number;
    offset: number;
  }): Promise<{ items: MaintenanceRequestView[]; total: number }>;
  updateRequest(args: {
    organizationId: string;
    requestId: string;
    expectedVersion: number;
    patch: {
      title?: string | undefined;
      description?: string | undefined;
      category?: RequestCategory | undefined;
      priority?: Priority | undefined;
    };
    changedFields: string[];
    actor: RequestActor;
  }): Promise<RequestMutationResult>;
  applyTransition(args: {
    organizationId: string;
    requestId: string;
    action: RequestTransitionAction;
    fromStatus: RequestStatus;
    toStatus: RequestStatus;
    expectedVersion: number;
    reason?: string | undefined;
    actor: RequestActor;
  }): Promise<RequestMutationResult>;
  assignRequest(args: {
    organizationId: string;
    requestId: string;
    assigneeMembershipId: string | null;
    assigneeName: string | null;
    expectedVersion: number;
    actor: RequestActor;
  }): Promise<RequestMutationResult>;
  createComment(args: {
    id: string;
    organizationId: string;
    requestId: string;
    authorMembershipId: string;
    visibility: CommentVisibility;
    body: string;
    actor: RequestActor;
  }): Promise<RequestCommentView>;
  listComments(
    organizationId: string,
    requestId: string,
    viewer: { includeInternal: boolean; membershipId: string | null },
  ): Promise<RequestCommentView[]>;
  listActivity(organizationId: string, requestId: string): Promise<RequestActivityView[]>;
  countRequests(organizationId: string, scope: RequestViewScope): Promise<RequestCounts>;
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

/** Map a snake_case CTE result row (maintenance_requests.* + name aliases). */
function requestViewFromRow(row: Record<string, unknown>): MaintenanceRequestView {
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    number: String(row.number),
    title: String(row.title),
    description: String(row.description),
    category: String(row.category) as RequestCategory,
    priority: String(row.priority) as Priority,
    status: String(row.status) as RequestStatus,
    version: Number(row.version),
    requesterMembershipId: String(row.requester_membership_id),
    assigneeMembershipId:
      row.assignee_membership_id === null || row.assignee_membership_id === undefined
        ? null
        : String(row.assignee_membership_id),
    workOrderId:
      row.work_order_id === null || row.work_order_id === undefined
        ? null
        : String(row.work_order_id),
    requesterName: row.requester_name ? String(row.requester_name) : null,
    assigneeName: row.assignee_name ? String(row.assignee_name) : null,
    completedAt: toDate(row.completed_at),
    verifiedAt: toDate(row.verified_at),
    createdAt: toDate(row.created_at) ?? new Date(),
    updatedAt: toDate(row.updated_at) ?? new Date(),
  };
}

const REQUEST_FINAL_SELECT = `
  SELECT
    updated.id, updated.organization_id, updated.number, updated.title,
    updated.description, updated.category, updated.priority, updated.status,
    updated.version, updated.requester_membership_id,
    updated.assignee_membership_id, updated.completed_at, updated.verified_at,
    updated.created_at, updated.updated_at,
    wo_existing.id AS work_order_id,
    requester_user.name AS requester_name, assignee_user.name AS assignee_name
  FROM updated
  LEFT JOIN work_orders wo_existing ON wo_existing.request_id = updated.id
  LEFT JOIN organization_memberships requester_m
    ON requester_m.id = updated.requester_membership_id
  LEFT JOIN "user" requester_user ON requester_user.id = requester_m.user_id
  LEFT JOIN organization_memberships assignee_m
    ON assignee_m.id = updated.assignee_membership_id
  LEFT JOIN "user" assignee_user ON assignee_user.id = assignee_m.user_id
`;

export function createDrizzleRequestsStore(db: FixFlowDb): RequestsStore {
  const createFinalSelect = REQUEST_FINAL_SELECT.replace('FROM updated', 'FROM created').replace(
    /updated\./g,
    'created.',
  );

  async function exists(organizationId: string, requestId: string): Promise<boolean> {
    const [row] = await db
      .select({ id: maintenanceRequests.id })
      .from(maintenanceRequests)
      .where(
        and(
          eq(maintenanceRequests.organizationId, organizationId),
          eq(maintenanceRequests.id, requestId),
        ),
      )
      .limit(1);
    return Boolean(row);
  }

  return {
    async createRequest(args) {
      const rows = rowsOf(
        await db.execute(sql`
          WITH counter AS (
            INSERT INTO organization_request_counters (organization_id, next_sequence, updated_at)
            VALUES (${args.organizationId}, 1, now())
            ON CONFLICT (organization_id)
            DO UPDATE SET next_sequence = organization_request_counters.next_sequence + 1,
                          updated_at = now()
            RETURNING next_sequence
          ),
          created AS (
            INSERT INTO maintenance_requests
              (id, organization_id, number, requester_membership_id, category, title,
               description, priority, status, version, created_at, updated_at)
            SELECT ${args.id}, ${args.organizationId},
                   'REQ-' || lpad(counter.next_sequence::text, 6, '0'),
                   ${args.requesterMembershipId}, ${args.category}, ${args.title},
                   ${args.description}, ${args.priority}, 'submitted', 1, now(), now()
            FROM counter
            RETURNING *
          ),
          audit AS (
            INSERT INTO audit_logs
              (id, organization_id, actor_user_id, actor_membership_id, action,
               entity_type, entity_id, metadata, ip_address, created_at)
            SELECT gen_random_uuid(), created.organization_id, ${args.actor.userId},
                   ${args.actor.membershipId}, 'request.created',
                   'maintenance_request', created.id::text,
                   ${JSON.stringify({ priority: args.priority, category: args.category })}::jsonb,
                   ${args.actor.ipAddress ?? null}, now()
            FROM created
            RETURNING id
          )
          ${sql.raw(createFinalSelect)}
        `),
      );
      const first = rows[0];
      if (!first) throw new Error('create_request_failed');
      const view = requestViewFromRow(first);
      // The CTE join supplies the name; fall back to the route-resolved name.
      if (!view.requesterName) view.requesterName = args.requesterName;
      return view;
    },

    async getRequest(organizationId, requestId) {
      const rows = await db
        .select({
          request: maintenanceRequests,
          requesterName: user.name,
          assigneeName: sql<string | null>`assignee_user.name`,
          workOrderId: workOrders.id,
        })
        .from(maintenanceRequests)
        .leftJoin(workOrders, eq(workOrders.requestId, maintenanceRequests.id))
        .leftJoin(
          organizationMemberships,
          eq(maintenanceRequests.requesterMembershipId, organizationMemberships.id),
        )
        .leftJoin(user, eq(organizationMemberships.userId, user.id))
        .leftJoin(
          sql`organization_memberships assignee_m`,
          sql`assignee_m.id = ${maintenanceRequests.assigneeMembershipId}`,
        )
        .leftJoin(sql`"user" assignee_user`, sql`assignee_user.id = assignee_m.user_id`)
        .where(
          and(
            eq(maintenanceRequests.organizationId, organizationId),
            eq(maintenanceRequests.id, requestId),
          ),
        )
        .limit(1);
      const row = rows[0];
      if (!row) return null;
      return {
        ...row.request,
        category: row.request.category as RequestCategory,
        priority: row.request.priority as Priority,
        status: row.request.status as RequestStatus,
        requesterName: row.requesterName ?? null,
        assigneeName: row.assigneeName ?? null,
        workOrderId: row.workOrderId ?? null,
      };
    },

    async listRequests(args) {
      const conditions = [eq(maintenanceRequests.organizationId, args.organizationId)];
      if (!args.scope.orgWide) {
        if (!args.scope.membershipId) return { items: [], total: 0 };
        const mid = args.scope.membershipId;
        conditions.push(
          or(
            eq(maintenanceRequests.requesterMembershipId, mid),
            eq(maintenanceRequests.assigneeMembershipId, mid),
          )!,
        );
      }
      const { status, priority, category, q } = args.filters;
      if (status) conditions.push(eq(maintenanceRequests.status, status));
      if (priority) conditions.push(eq(maintenanceRequests.priority, priority));
      if (category) conditions.push(eq(maintenanceRequests.category, category));
      if (q) {
        const pattern = `%${q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
        conditions.push(
          or(
            ilike(maintenanceRequests.title, pattern),
            ilike(maintenanceRequests.number, pattern),
            ilike(maintenanceRequests.description, pattern),
          )!,
        );
      }
      const where = and(...conditions);
      const [totalRow] = await db.select({ value: count() }).from(maintenanceRequests).where(where);
      const rows = await db
        .select({ request: maintenanceRequests, requesterName: user.name })
        .from(maintenanceRequests)
        .leftJoin(
          organizationMemberships,
          eq(maintenanceRequests.requesterMembershipId, organizationMemberships.id),
        )
        .leftJoin(user, eq(organizationMemberships.userId, user.id))
        .where(where)
        .orderBy(desc(maintenanceRequests.createdAt), desc(maintenanceRequests.id))
        .limit(args.limit)
        .offset(args.offset);
      // Assignee names for list rows are resolved in a second pass by id set.
      const assigneeIds = [
        ...new Set(rows.map((r) => r.request.assigneeMembershipId).filter((id) => id !== null)),
      ] as string[];
      const assigneeNames = new Map<string, string | null>();
      if (assigneeIds.length > 0) {
        const nameRows = await db
          .select({ membershipId: organizationMemberships.id, name: user.name })
          .from(organizationMemberships)
          .leftJoin(user, eq(organizationMemberships.userId, user.id))
          .where(inArray(organizationMemberships.id, assigneeIds));
        for (const n of nameRows) assigneeNames.set(n.membershipId, n.name ?? null);
      }
      // Work-order ids for list rows are resolved in a second pass by id set.
      const workOrderIdsByRequest = new Map<string, string>();
      const listRequestIds = rows.map((r) => r.request.id);
      if (listRequestIds.length > 0) {
        const woRows = await db
          .select({ id: workOrders.id, requestId: workOrders.requestId })
          .from(workOrders)
          .where(inArray(workOrders.requestId, listRequestIds));
        for (const w of woRows) workOrderIdsByRequest.set(w.requestId, w.id);
      }
      const items: MaintenanceRequestView[] = rows.map((r) => ({
        ...r.request,
        category: r.request.category as RequestCategory,
        priority: r.request.priority as Priority,
        status: r.request.status as RequestStatus,
        requesterName: r.requesterName ?? null,
        assigneeName: r.request.assigneeMembershipId
          ? (assigneeNames.get(r.request.assigneeMembershipId) ?? null)
          : null,
        workOrderId: workOrderIdsByRequest.get(r.request.id) ?? null,
      }));
      return { items, total: totalRow?.value ?? 0 };
    },

    async updateRequest(args) {
      const rows = rowsOf(
        await db.execute(sql`
          WITH existing AS (
            SELECT * FROM maintenance_requests
            WHERE id = ${args.requestId} AND organization_id = ${args.organizationId}
          ),
          updated AS (
            UPDATE maintenance_requests r
            SET title = COALESCE(${args.patch.title ?? null}, r.title),
                description = COALESCE(${args.patch.description ?? null}, r.description),
                category = COALESCE(${args.patch.category ?? null}::request_category, r.category),
                priority = COALESCE(${args.patch.priority ?? null}::request_priority, r.priority),
                version = r.version + 1,
                updated_at = now()
            FROM existing e
            WHERE r.id = e.id AND r.version = ${args.expectedVersion}
            RETURNING r.*
          ),
          audit AS (
            INSERT INTO audit_logs
              (id, organization_id, actor_user_id, actor_membership_id, action,
               entity_type, entity_id, metadata, ip_address, created_at)
            SELECT gen_random_uuid(), ${args.organizationId}, ${args.actor.userId},
                   ${args.actor.membershipId},
                   CASE WHEN ${args.patch.priority ?? null}::request_priority IS NOT NULL
                             AND existing.priority <> ${args.patch.priority ?? null}::request_priority
                        THEN 'request.priority_changed'
                        ELSE 'request.updated' END,
                   'maintenance_request', updated.id::text,
                   jsonb_build_object(
                     'changedFields', ${JSON.stringify(args.changedFields)}::jsonb,
                     'fromPriority', existing.priority::text,
                     'toPriority', updated.priority::text),
                   ${args.actor.ipAddress ?? null}, now()
            FROM existing, updated
            RETURNING id
          )
          ${sql.raw(REQUEST_FINAL_SELECT)}
        `),
      );
      const first = rows[0];
      if (!first) {
        return (await exists(args.organizationId, args.requestId))
          ? { result: 'version_conflict' }
          : { result: 'not_found' };
      }
      return { result: 'updated', request: requestViewFromRow(first) };
    },

    async applyTransition(args) {
      const rows = rowsOf(
        await db.execute(sql`
          WITH updated AS (
            UPDATE maintenance_requests r
            SET status = ${args.toStatus}::request_status,
                version = r.version + 1,
                updated_at = now(),
                completed_at = CASE
                  WHEN ${args.toStatus} = 'completed_pending_verification' THEN now()
                  WHEN ${args.action} = 'reject_verification' THEN NULL
                  ELSE r.completed_at END,
                verified_at = CASE
                  WHEN ${args.toStatus} = 'verified_closed' THEN now()
                  ELSE r.verified_at END
            WHERE r.id = ${args.requestId}
              AND r.organization_id = ${args.organizationId}
              AND r.status = ${args.fromStatus}::request_status
              AND r.version = ${args.expectedVersion}
            RETURNING r.*
          ),
          audit AS (
            INSERT INTO audit_logs
              (id, organization_id, actor_user_id, actor_membership_id, action,
               entity_type, entity_id, metadata, ip_address, created_at)
            SELECT gen_random_uuid(), ${args.organizationId}, ${args.actor.userId},
                   ${args.actor.membershipId}, 'request.status_changed',
                   'maintenance_request', updated.id::text,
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
          ${sql.raw(REQUEST_FINAL_SELECT)}
        `),
      );
      const first = rows[0];
      if (!first) {
        return (await exists(args.organizationId, args.requestId))
          ? { result: 'version_conflict' }
          : { result: 'not_found' };
      }
      return { result: 'updated', request: requestViewFromRow(first) };
    },

    async assignRequest(args) {
      const rows = rowsOf(
        await db.execute(sql`
          WITH updated AS (
            UPDATE maintenance_requests r
            SET assignee_membership_id = ${args.assigneeMembershipId}::uuid,
                version = r.version + 1,
                updated_at = now()
            WHERE r.id = ${args.requestId}
              AND r.organization_id = ${args.organizationId}
              AND r.version = ${args.expectedVersion}
            RETURNING r.*
          ),
          audit AS (
            INSERT INTO audit_logs
              (id, organization_id, actor_user_id, actor_membership_id, action,
               entity_type, entity_id, metadata, ip_address, created_at)
            SELECT gen_random_uuid(), ${args.organizationId}, ${args.actor.userId},
                   ${args.actor.membershipId},
                   CASE WHEN ${args.assigneeMembershipId}::uuid IS NULL
                        THEN 'request.assignee_removed' ELSE 'request.assigned' END,
                   'maintenance_request', updated.id::text,
                   jsonb_build_object('assigneeMembershipId', ${args.assigneeMembershipId}::uuid),
                   ${args.actor.ipAddress ?? null}, now()
            FROM updated
            RETURNING id
          )
          ${sql.raw(REQUEST_FINAL_SELECT)}
        `),
      );
      const first = rows[0];
      if (!first) {
        return (await exists(args.organizationId, args.requestId))
          ? { result: 'version_conflict' }
          : { result: 'not_found' };
      }
      const view = requestViewFromRow(first);
      if (!view.assigneeName && args.assigneeMembershipId) {
        view.assigneeName = args.assigneeName;
      }
      return { result: 'updated', request: view };
    },

    async createComment(args) {
      const rows = rowsOf(
        await db.execute(sql`
          WITH created AS (
            INSERT INTO maintenance_request_comments
              (id, organization_id, request_id, author_membership_id, visibility, body, created_at)
            VALUES (${args.id}, ${args.organizationId}, ${args.requestId},
                    ${args.authorMembershipId}, ${args.visibility}, ${args.body}, now())
            RETURNING *
          ),
          audit AS (
            INSERT INTO audit_logs
              (id, organization_id, actor_user_id, actor_membership_id, action,
               entity_type, entity_id, metadata, ip_address, created_at)
            SELECT gen_random_uuid(), ${args.organizationId}, ${args.actor.userId},
                   ${args.actor.membershipId}, 'request.comment_added',
                   'maintenance_request', created.request_id::text,
                   jsonb_build_object('commentId', created.id::text,
                                    'visibility', created.visibility::text),
                   ${args.actor.ipAddress ?? null}, now()
            FROM created
            RETURNING id
          )
          SELECT created.id, created.organization_id, created.request_id,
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
        requestId: String(first.request_id),
        authorMembershipId: String(first.author_membership_id),
        authorName: first.author_name ? String(first.author_name) : args.actor.name,
        visibility: String(first.visibility) as CommentVisibility,
        body: String(first.body),
        createdAt: toDate(first.created_at) ?? new Date(),
      };
    },

    async listComments(organizationId, requestId, viewer) {
      const visibilityCondition = viewer.includeInternal
        ? undefined
        : viewer.membershipId
          ? or(
              eq(maintenanceRequestComments.visibility, 'public'),
              eq(maintenanceRequestComments.authorMembershipId, viewer.membershipId),
            )
          : eq(maintenanceRequestComments.visibility, 'public');
      const rows = await db
        .select({ comment: maintenanceRequestComments, authorName: user.name })
        .from(maintenanceRequestComments)
        .leftJoin(
          organizationMemberships,
          eq(maintenanceRequestComments.authorMembershipId, organizationMemberships.id),
        )
        .leftJoin(user, eq(organizationMemberships.userId, user.id))
        .where(
          and(
            eq(maintenanceRequestComments.organizationId, organizationId),
            eq(maintenanceRequestComments.requestId, requestId),
            visibilityCondition,
          ),
        )
        .orderBy(maintenanceRequestComments.createdAt, maintenanceRequestComments.id);
      return rows.map((r) => ({
        ...r.comment,
        visibility: r.comment.visibility as CommentVisibility,
        authorName: r.authorName ?? null,
      }));
    },

    async listActivity(organizationId, requestId) {
      const rows = await db
        .select({ audit: auditLogs, actorName: user.name })
        .from(auditLogs)
        .leftJoin(user, eq(auditLogs.actorUserId, user.id))
        .where(
          and(
            eq(auditLogs.organizationId, organizationId),
            eq(auditLogs.entityType, 'maintenance_request'),
            eq(auditLogs.entityId, requestId),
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

    async countRequests(organizationId, scope) {
      const conditions = [eq(maintenanceRequests.organizationId, organizationId)];
      if (!scope.orgWide) {
        if (!scope.membershipId) return { open: 0, awaitingReview: 0, inProgress: 0, resolved: 0 };
        const mid = scope.membershipId;
        conditions.push(
          or(
            eq(maintenanceRequests.requesterMembershipId, mid),
            eq(maintenanceRequests.assigneeMembershipId, mid),
          )!,
        );
      }
      const rows = await db
        .select({ status: maintenanceRequests.status, value: count() })
        .from(maintenanceRequests)
        .where(and(...conditions))
        .groupBy(maintenanceRequests.status);
      const counts: RequestCounts = { open: 0, awaitingReview: 0, inProgress: 0, resolved: 0 };
      for (const row of rows) {
        switch (row.status) {
          case 'submitted':
          case 'under_review':
          case 'approved':
          case 'work_order_created':
            counts.open += row.value;
            break;
          default:
            break;
        }
        if (row.status === 'under_review') counts.awaitingReview += row.value;
        if (row.status === 'in_progress') counts.inProgress += row.value;
        if (row.status === 'completed_pending_verification' || row.status === 'verified_closed') {
          counts.resolved += row.value;
        }
      }
      return counts;
    },
  };
}
