import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { and, count, desc, eq, sql, avg, type SQL } from 'drizzle-orm';
import {
  PERMISSIONS,
  analyticsQuerySchema,
  exportRequestSchema,
  type AnalyticsQuery,
  type ExportRequest,
  isOrgWideRequestViewer,
  isOrgWideWorkOrderViewer,
} from '@fixflow/shared';
import type { TenantContext } from '../env.js';
import {
  createDb,
  maintenanceRequests,
  workOrders,
  workOrderCostEntries,
  assets,
  maintenanceSchedules,
  locations,
} from '@fixflow/db';
import type { AppEnv } from '../env.js';
import type { AppDeps } from '../deps.js';
import { AppError, successBody } from '../lib/errors.js';
import { getStore, requireAuth, requirePermission, tenantContext } from '../middleware/auth.js';

/**
 * Phase 8 analytics & reporting routes (mounted at /api/v1/analytics).
 *
 * All aggregates are computed server-side in PostgreSQL (GROUP BY / bounded
 * date filters) so the Worker never loads unbounded record sets. Every
 * endpoint is tenant-scoped (`tenant.organization.id`) and role-gated;
 * technicians/requesters see only their own-or-assigned records per the
 * existing row-level visibility rules (`isOrgWideRequestViewer`,
 * `isOrgWideWorkOrderViewer`).
 *
 * Response envelopes follow the existing convention:
 *   { data, meta: { requestId } }
 *
 * Metric definitions: docs/ANALYTICS.md (Phase 8 metric reference).
 */

const MAX_EXPORT_RECORDS = 5000;
const EXPORT_TTL_MS = 60 * 60 * 1000; // 1 hour

/** In-memory export store (exportId -> request params). Ephemeral per Worker
 *  isolate; sufficient for Phase 8. Production should persist to object
 *  storage and presign the download URL. */
const exportStore = new Map<
  string,
  {
    reportType: string;
    format: string;
    params: ExportRequest;
    createdAt: number;
    organizationId: string;
    membershipId: string | null;
  }
>();

function membershipIdOf(tenant: TenantContext): string | null {
  return tenant.membership?.id ?? null;
}

function isOrgWideRequests(tenant: TenantContext): boolean {
  return isOrgWideRequestViewer({
    membershipId: tenant.membership?.id ?? null,
    isSuperAdminView: tenant.isSuperAdminView,
    permissions: tenant.permissions,
  });
}

function isOrgWideWorkOrders(tenant: TenantContext): boolean {
  return isOrgWideWorkOrderViewer({
    membershipId: tenant.membership?.id ?? null,
    isSuperAdminView: tenant.isSuperAdminView,
    permissions: tenant.permissions,
  });
}

function canSeeAllTechnicians(tenant: TenantContext): boolean {
  return tenant.isSuperAdminView || tenant.permissions.has(PERMISSIONS.workOrdersAssign);
}

/** Build a `createdAt` between-filter from a validated date range. */
function createdAtRangeFilter(
  column: unknown,
  startDate: string | undefined,
  endDate: string | undefined,
): SQL[] {
  const col = column as SQL;
  const conds: SQL[] = [];
  if (startDate) conds.push(sql`${col} >= ${startDate}`);
  if (endDate) {
    const endInclusive = new Date(endDate);
    endInclusive.setUTCDate(endInclusive.getUTCDate() + 1);
    conds.push(sql`${col} < ${endInclusive.toISOString()}`);
  }
  return conds;
}

function parseAnalyticsQuery(c: { req: { query: () => Record<string, string> } }): AnalyticsQuery {
  const raw = c.req.query();
  const parsed = analyticsQuerySchema.safeParse({
    startDate: raw.startDate,
    endDate: raw.endDate,
    category: raw.category ? String(raw.category).split(',').filter(Boolean) : undefined,
    priority: raw.priority ? String(raw.priority).split(',').filter(Boolean) : undefined,
    locationId: raw.locationId,
    assetId: raw.assetId,
    technicianId: raw.technicianId,
    groupBy: raw.groupBy,
  });
  if (!parsed.success) {
    throw new AppError(
      'validation_error',
      'Invalid analytics query parameters',
      parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    );
  }
  return parsed.data;
}

function toCount(value: unknown): number {
  return Number(value ?? 0);
}

function toAmount(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  return Number(value);
}

const TERMINAL_STATUS_REQUESTS_SQL = sql`('verified_closed', 'cancelled')`;
const TERMINAL_STATUS_WO_SQL = sql`('verified_closed', 'cancelled')`;

function bucketExpression(column: unknown, groupBy: 'day' | 'week' | 'month'): SQL {
  const trunc = groupBy === 'month' ? 'month' : groupBy === 'week' ? 'week' : 'day';
  const col = column as SQL;
  // date_trunc's first argument is a keyword, not a parameter — inlining the
  // validated groupBy is required (parameterized $1 would fail at parse time).
  return sql`to_char(date_trunc(${sql.raw(`'${trunc}'`)}, ${col}), 'YYYY-MM-DD')`;
}

/** Build the base where conditions for requests/work orders given visibility. */
function visibilityWhereConditions(
  table: unknown,
  organizationId: string,
  membershipId: string | null,
  orgWide: boolean,
  extra: SQL[] = [],
): SQL[] {
  const t = table as {
    organizationId: SQL;
    requesterMembershipId?: SQL;
    assigneeMembershipId?: SQL;
  };
  const conds: SQL[] = [eq(t.organizationId, organizationId)];
  if (!orgWide) {
    if (membershipId) {
      const requesterCol = t.requesterMembershipId;
      const assigneeCol = t.assigneeMembershipId;
      if (requesterCol && assigneeCol) {
        conds.push(sql`(${requesterCol} = ${membershipId} OR ${assigneeCol} = ${membershipId})`);
      } else if (assigneeCol) {
        conds.push(sql`${assigneeCol} = ${membershipId}`);
      } else {
        conds.push(sql`false`);
      }
    } else {
      conds.push(sql`false`);
    }
  }
  conds.push(...extra);
  return conds;
}

export function analyticsRoutes(deps: AppDeps) {
  const routes = new Hono<AppEnv>();
  routes.use('*', requireAuth(deps), tenantContext(deps));

  // ---------- Overview ----------
  routes.get('/overview', requirePermission(PERMISSIONS.analyticsView), async (c) => {
    const tenant = c.get('tenant')!;
    const organizationId = tenant.organization.id;
    const query = parseAnalyticsQuery(c);
    const db = createDb(c.env.DATABASE_URL!);
    const membershipId = membershipIdOf(tenant);
    const orgWideRequests = isOrgWideRequests(tenant);
    const orgWideWorkOrders = isOrgWideWorkOrders(tenant);

    const requestExtra = createdAtRangeFilter(
      maintenanceRequests.createdAt,
      query.startDate,
      query.endDate,
    );
    const woExtra = createdAtRangeFilter(workOrders.createdAt, query.startDate, query.endDate);

    const requestWhere = visibilityWhereConditions(
      maintenanceRequests,
      organizationId,
      membershipId,
      orgWideRequests,
      requestExtra,
    );
    const woWhere = visibilityWhereConditions(
      workOrders,
      organizationId,
      membershipId,
      orgWideWorkOrders,
      woExtra,
    );

    const [
      totalRequests,
      newRequests,
      openRequests,
      awaitingReview,
      overdueRequests,
      inProgressWorkOrders,
      completedWorkOrders,
      verifiedClosedWorkOrders,
      overdueWorkOrders,
      atRiskRequests,
      breachedRequests,
      atRiskWorkOrders,
      breachedWorkOrders,
      activePmSchedules,
      upcomingPm,
      activeAssets,
      technicianWorkload,
    ] = await Promise.all([
      db
        .select({ c: count() })
        .from(maintenanceRequests)
        .where(and(...requestWhere)),
      db
        .select({ c: count() })
        .from(maintenanceRequests)
        .where(and(...requestWhere, sql`${maintenanceRequests.status} IN ('draft', 'submitted')`)),
      db
        .select({ c: count() })
        .from(maintenanceRequests)
        .where(
          and(
            ...requestWhere,
            sql`${maintenanceRequests.status} NOT IN ${TERMINAL_STATUS_REQUESTS_SQL}`,
          ),
        ),
      db
        .select({ c: count() })
        .from(maintenanceRequests)
        .where(and(...requestWhere, eq(maintenanceRequests.status, 'under_review'))),
      db
        .select({ c: count() })
        .from(maintenanceRequests)
        .where(
          and(
            ...requestWhere,
            sql`${maintenanceRequests.status} NOT IN ${TERMINAL_STATUS_REQUESTS_SQL}`,
            sql`${maintenanceRequests.slaDueAt} IS NOT NULL`,
            sql`${maintenanceRequests.slaDueAt} < now()`,
          ),
        ),
      db
        .select({ c: count() })
        .from(workOrders)
        .where(and(...woWhere, eq(workOrders.status, 'in_progress'))),
      db
        .select({ c: count() })
        .from(workOrders)
        .where(and(...woWhere, eq(workOrders.status, 'completed_pending_verification'))),
      db
        .select({ c: count() })
        .from(workOrders)
        .where(and(...woWhere, eq(workOrders.status, 'verified_closed'))),
      db
        .select({ c: count() })
        .from(workOrders)
        .where(
          and(
            ...woWhere,
            sql`${workOrders.status} NOT IN ${TERMINAL_STATUS_WO_SQL}`,
            sql`${workOrders.dueDate} IS NOT NULL`,
            sql`${workOrders.dueDate} < now()`,
          ),
        ),
      db
        .select({ c: count() })
        .from(maintenanceRequests)
        .where(
          and(
            eq(maintenanceRequests.organizationId, organizationId),
            eq(maintenanceRequests.slaState, 'at_risk'),
          ),
        ),
      db
        .select({ c: count() })
        .from(maintenanceRequests)
        .where(
          and(
            eq(maintenanceRequests.organizationId, organizationId),
            eq(maintenanceRequests.slaState, 'breached'),
          ),
        ),
      db
        .select({ c: count() })
        .from(workOrders)
        .where(
          and(eq(workOrders.organizationId, organizationId), eq(workOrders.slaState, 'at_risk')),
        ),
      db
        .select({ c: count() })
        .from(workOrders)
        .where(
          and(eq(workOrders.organizationId, organizationId), eq(workOrders.slaState, 'breached')),
        ),
      db
        .select({ c: count() })
        .from(maintenanceSchedules)
        .where(
          and(
            eq(maintenanceSchedules.organizationId, organizationId),
            eq(maintenanceSchedules.isActive, true),
          ),
        ),
      db
        .select({ c: count() })
        .from(maintenanceSchedules)
        .where(
          and(
            eq(maintenanceSchedules.organizationId, organizationId),
            eq(maintenanceSchedules.isActive, true),
            ...createdAtRangeFilter(maintenanceSchedules.nextDueAt, query.startDate, query.endDate),
          ),
        ),
      db
        .select({ c: count() })
        .from(assets)
        .where(and(eq(assets.organizationId, organizationId), eq(assets.status, 'active'))),
      db
        .select({ c: count() })
        .from(workOrders)
        .where(
          and(
            ...woWhere,
            sql`${workOrders.assigneeMembershipId} IS NOT NULL`,
            sql`${workOrders.status} NOT IN ${TERMINAL_STATUS_WO_SQL}`,
          ),
        ),
    ]);

    // Escalations via notifications store (Phase 7), if available.
    let escalations: number | null = null;
    try {
      const notificationsStore = deps.getNotificationsStore?.(c.env) ?? null;
      if (notificationsStore && membershipId) {
        const list = await notificationsStore.listNotifications({
          organizationId,
          recipientMembershipId: membershipId,
          limit: 1,
          offset: 0,
        });
        escalations = list.total;
      }
    } catch {
      escalations = null;
    }

    return c.json(
      successBody(
        {
          totalRequests: toCount(totalRequests[0]?.c),
          newRequests: toCount(newRequests[0]?.c),
          openRequests: toCount(openRequests[0]?.c),
          awaitingReview: toCount(awaitingReview[0]?.c),
          overdueRequests: toCount(overdueRequests[0]?.c),
          inProgressWorkOrders: toCount(inProgressWorkOrders[0]?.c),
          completedWorkOrders: toCount(completedWorkOrders[0]?.c),
          verifiedClosedWorkOrders: toCount(verifiedClosedWorkOrders[0]?.c),
          overdueWorkOrders: toCount(overdueWorkOrders[0]?.c),
          atRiskSla: toCount(atRiskRequests[0]?.c) + toCount(atRiskWorkOrders[0]?.c),
          breachedSla: toCount(breachedRequests[0]?.c) + toCount(breachedWorkOrders[0]?.c),
          activePmSchedules: toCount(activePmSchedules[0]?.c),
          upcomingPm: toCount(upcomingPm[0]?.c),
          activeAssets: toCount(activeAssets[0]?.c),
          escalations,
          technicianWorkload: toCount(technicianWorkload[0]?.c),
        },
        c.get('requestId') ?? '',
      ),
    );
  });

  // ---------- Requests report ----------
  routes.get('/requests', requirePermission(PERMISSIONS.analyticsView), async (c) => {
    const tenant = c.get('tenant')!;
    const organizationId = tenant.organization.id;
    const query = parseAnalyticsQuery(c);
    const db = createDb(c.env.DATABASE_URL!);
    const membershipId = membershipIdOf(tenant);
    const orgWide = isOrgWideRequests(tenant);

    const dateExtra = createdAtRangeFilter(
      maintenanceRequests.createdAt,
      query.startDate,
      query.endDate,
    );
    const where = visibilityWhereConditions(
      maintenanceRequests,
      organizationId,
      membershipId,
      orgWide,
      dateExtra,
    );

    // Volume.
    const volumeResult = await db
      .select({ c: count() })
      .from(maintenanceRequests)
      .where(and(...where));
    const volume = toCount(volumeResult[0]?.c);

    // Status distribution.
    const statusDist = await db
      .select({
        label: maintenanceRequests.status,
        value: count(),
      })
      .from(maintenanceRequests)
      .where(and(...where))
      .groupBy(maintenanceRequests.status);

    // Category distribution.
    const categoryDist = await db
      .select({
        label: maintenanceRequests.category,
        value: count(),
      })
      .from(maintenanceRequests)
      .where(and(...where))
      .groupBy(maintenanceRequests.category);

    // Priority distribution.
    const priorityDist = await db
      .select({
        label: maintenanceRequests.priority,
        value: count(),
      })
      .from(maintenanceRequests)
      .where(and(...where))
      .groupBy(maintenanceRequests.priority);

    // Created over time (timeseries by createdAt).
    const createdOverTime = await db
      .select({
        period: bucketExpression(maintenanceRequests.createdAt, query.groupBy),
        value: count(),
      })
      .from(maintenanceRequests)
      .where(and(...where))
      .groupBy(bucketExpression(maintenanceRequests.createdAt, query.groupBy))
      .orderBy(bucketExpression(maintenanceRequests.createdAt, query.groupBy));

    // Resolved over time (timeseries by completedAt/verifiedAt).
    const resolvedBucket = bucketExpression(
      sql`COALESCE(${maintenanceRequests.completedAt}, ${maintenanceRequests.verifiedAt})`,
      query.groupBy,
    );
    const resolvedOverTime = await db
      .select({ period: resolvedBucket, value: count() })
      .from(maintenanceRequests)
      .where(
        and(
          ...where,
          sql`${maintenanceRequests.completedAt} IS NOT NULL OR ${maintenanceRequests.verifiedAt} IS NOT NULL`,
        ),
      )
      .groupBy(sql`COALESCE(${maintenanceRequests.completedAt}, ${maintenanceRequests.verifiedAt})`)
      .orderBy(
        sql`COALESCE(${maintenanceRequests.completedAt}, ${maintenanceRequests.verifiedAt})`,
      );

    // Average resolution hours (calendar hours between createdAt and completedAt/verifiedAt).
    const avgRes = await db
      .select({
        avgHours: avg(
          sql`EXTRACT(EPOCH FROM (COALESCE(${maintenanceRequests.completedAt}, ${maintenanceRequests.verifiedAt}) - ${maintenanceRequests.createdAt})) / 3600.0`,
        ),
      })
      .from(maintenanceRequests)
      .where(
        and(
          ...where,
          sql`${maintenanceRequests.completedAt} IS NOT NULL OR ${maintenanceRequests.verifiedAt} IS NOT NULL`,
        ),
      );
    const averageResolutionHours = avgRes[0]?.avgHours ? Number(avgRes[0].avgHours) : null;

    return c.json(
      successBody(
        {
          volume,
          statusDistribution: statusDist.map((r) => ({
            label: String(r.label ?? ''),
            value: toCount(r.value),
            percent: volume > 0 ? Math.round((toCount(r.value) / volume) * 1000) / 10 : null,
          })),
          categoryDistribution: categoryDist.map((r) => ({
            label: String(r.label ?? ''),
            value: toCount(r.value),
            percent: volume > 0 ? Math.round((toCount(r.value) / volume) * 1000) / 10 : null,
          })),
          priorityDistribution: priorityDist.map((r) => ({
            label: String(r.label ?? ''),
            value: toCount(r.value),
            percent: volume > 0 ? Math.round((toCount(r.value) / volume) * 1000) / 10 : null,
          })),
          createdOverTime: createdOverTime.map((r) => ({
            period: String(r.period ?? ''),
            value: toCount(r.value),
          })),
          resolvedOverTime: resolvedOverTime.map((r) => ({
            period: String(r.period ?? ''),
            value: toCount(r.value),
          })),
          averageResolutionHours,
        },
        c.get('requestId') ?? '',
      ),
    );
  });

  // ---------- Work-orders report ----------
  routes.get('/work-orders', requirePermission(PERMISSIONS.analyticsView), async (c) => {
    const tenant = c.get('tenant')!;
    const organizationId = tenant.organization.id;
    const query = parseAnalyticsQuery(c);
    const db = createDb(c.env.DATABASE_URL!);
    const membershipId = membershipIdOf(tenant);
    const orgWide = isOrgWideWorkOrders(tenant);

    const dateExtra = createdAtRangeFilter(workOrders.createdAt, query.startDate, query.endDate);
    const where = visibilityWhereConditions(
      workOrders,
      organizationId,
      membershipId,
      orgWide,
      dateExtra,
    );

    // Volume.
    const volumeResult = await db
      .select({ c: count() })
      .from(workOrders)
      .where(and(...where));
    const volume = toCount(volumeResult[0]?.c);

    // Status distribution.
    const statusDist = await db
      .select({ label: workOrders.status, value: count() })
      .from(workOrders)
      .where(and(...where))
      .groupBy(workOrders.status);

    // Category distribution.
    const categoryDist = await db
      .select({ label: workOrders.category, value: count() })
      .from(workOrders)
      .where(and(...where))
      .groupBy(workOrders.category);

    // Priority distribution.
    const priorityDist = await db
      .select({ label: workOrders.priority, value: count() })
      .from(workOrders)
      .where(and(...where))
      .groupBy(workOrders.priority);

    // Completed over time (timeseries by verifiedAt/closedAt).
    const completedBucket = bucketExpression(
      sql`COALESCE(${workOrders.verifiedAt}, ${workOrders.closedAt})`,
      query.groupBy,
    );
    const completedOverTime = await db
      .select({ period: completedBucket, value: count() })
      .from(workOrders)
      .where(
        and(
          ...where,
          sql`${workOrders.verifiedAt} IS NOT NULL OR ${workOrders.closedAt} IS NOT NULL`,
        ),
      )
      .groupBy(sql`COALESCE(${workOrders.verifiedAt}, ${workOrders.closedAt})`)
      .orderBy(sql`COALESCE(${workOrders.verifiedAt}, ${workOrders.closedAt})`);

    // Average time to completion hours (createdAt -> verifiedAt/closedAt).
    const avgCompletion = await db
      .select({
        avgHours: avg(
          sql`EXTRACT(EPOCH FROM (COALESCE(${workOrders.verifiedAt}, ${workOrders.closedAt}) - ${workOrders.createdAt})) / 3600.0`,
        ),
      })
      .from(workOrders)
      .where(
        and(
          ...where,
          sql`${workOrders.verifiedAt} IS NOT NULL OR ${workOrders.closedAt} IS NOT NULL`,
        ),
      );
    const averageTimeToCompletionHours = avgCompletion[0]?.avgHours
      ? Number(avgCompletion[0].avgHours)
      : null;

    // Average time to assignment hours (createdAt -> startedAt).
    const avgAssignment = await db
      .select({
        avgHours: avg(
          sql`EXTRACT(EPOCH FROM (${workOrders.startedAt} - ${workOrders.createdAt})) / 3600.0`,
        ),
      })
      .from(workOrders)
      .where(and(...where, sql`${workOrders.startedAt} IS NOT NULL`));
    const averageTimeToAssignmentHours = avgAssignment[0]?.avgHours
      ? Number(avgAssignment[0].avgHours)
      : null;

    // Backlog aging: non-terminal WOs past dueDate, bucketed by age.
    const backlogRows = await db
      .select({
        id: workOrders.id,
        dueDate: workOrders.dueDate,
      })
      .from(workOrders)
      .where(
        and(
          ...where,
          sql`${workOrders.status} NOT IN ${TERMINAL_STATUS_WO_SQL}`,
          sql`${workOrders.dueDate} IS NOT NULL`,
          sql`${workOrders.dueDate} < now()`,
        ),
      );

    const agingBuckets = { '0-7d': 0, '8-30d': 0, '31d+': 0 };
    const nowMs = Date.now();
    for (const row of backlogRows) {
      if (!row.dueDate) continue;
      const ageDays = (nowMs - new Date(row.dueDate).getTime()) / (1000 * 60 * 60 * 24);
      if (ageDays <= 7) agingBuckets['0-7d'] += 1;
      else if (ageDays <= 30) agingBuckets['8-30d'] += 1;
      else agingBuckets['31d+'] += 1;
    }
    const backlogAging = Object.entries(agingBuckets).map(([label, value]) => ({
      label,
      value,
      percent: volume > 0 ? Math.round((value / volume) * 1000) / 10 : null,
    }));

    return c.json(
      successBody(
        {
          volume,
          statusDistribution: statusDist.map((r) => ({
            label: String(r.label ?? ''),
            value: toCount(r.value),
            percent: volume > 0 ? Math.round((toCount(r.value) / volume) * 1000) / 10 : null,
          })),
          categoryDistribution: categoryDist.map((r) => ({
            label: String(r.label ?? ''),
            value: toCount(r.value),
            percent: volume > 0 ? Math.round((toCount(r.value) / volume) * 1000) / 10 : null,
          })),
          priorityDistribution: priorityDist.map((r) => ({
            label: String(r.label ?? ''),
            value: toCount(r.value),
            percent: volume > 0 ? Math.round((toCount(r.value) / volume) * 1000) / 10 : null,
          })),
          completedOverTime: completedOverTime.map((r) => ({
            period: String(r.period ?? ''),
            value: toCount(r.value),
          })),
          averageTimeToCompletionHours,
          averageTimeToAssignmentHours,
          backlogAging,
        },
        c.get('requestId') ?? '',
      ),
    );
  });

  // ---------- Technician performance ----------
  routes.get(
    '/technicians/:technicianId',
    requirePermission(PERMISSIONS.analyticsView),
    async (c) => {
      const tenant = c.get('tenant')!;
      const organizationId = tenant.organization.id;
      const query = parseAnalyticsQuery(c);
      const membershipId = membershipIdOf(tenant);
      const technicianId = c.req.param('technicianId');
      const orgWide = canSeeAllTechnicians(tenant);

      // A technician can only view their own performance unless org-wide viewer.
      // This check runs before any DB access so it is deterministic (403) even
      // without a live database.
      if (!orgWide && membershipId !== technicianId) {
        throw new AppError('forbidden', 'Insufficient permissions', 403);
      }

      const db = createDb(c.env.DATABASE_URL!);
      const dateExtra = createdAtRangeFilter(workOrders.createdAt, query.startDate, query.endDate);
      const where = and(
        eq(workOrders.organizationId, organizationId),
        eq(workOrders.assigneeMembershipId, technicianId),
        ...dateExtra,
      );

      const [assigned, active, completed, overdue, completedRows] = await Promise.all([
        db.select({ c: count() }).from(workOrders).where(where),
        db
          .select({ c: count() })
          .from(workOrders)
          .where(and(where, eq(workOrders.status, 'in_progress'))),
        db
          .select({ c: count() })
          .from(workOrders)
          .where(and(where, eq(workOrders.status, 'completed_pending_verification'))),
        db
          .select({ c: count() })
          .from(workOrders)
          .where(
            and(
              where,
              sql`${workOrders.status} NOT IN ${TERMINAL_STATUS_WO_SQL}`,
              sql`${workOrders.dueDate} IS NOT NULL`,
              sql`${workOrders.dueDate} < now()`,
            ),
          ),
        db
          .select({
            id: workOrders.id,
            startedAt: workOrders.startedAt,
            completionSubmittedAt: workOrders.completionSubmittedAt,
            verifiedAt: workOrders.verifiedAt,
            slaState: workOrders.slaState,
            slaDueAt: workOrders.slaDueAt,
          })
          .from(workOrders)
          .where(
            and(
              where,
              sql`${workOrders.status} = 'completed_pending_verification' OR ${workOrders.status} = 'verified_closed'`,
            ),
          ),
      ]);

      const assignedCount = toCount(assigned[0]?.c);
      const activeCount = toCount(active[0]?.c);
      const completedCount = toCount(completed[0]?.c);
      const overdueCount = toCount(overdue[0]?.c);

      // Average completion hours: startedAt -> completionSubmittedAt/verifiedAt.
      const completionHours: number[] = [];
      let slaMet = 0;
      let slaTotal = 0;
      for (const row of completedRows) {
        if (!row.startedAt || (!row.completionSubmittedAt && !row.verifiedAt)) continue;
        const end = row.completionSubmittedAt ?? row.verifiedAt!;
        const hours =
          (new Date(end).getTime() - new Date(row.startedAt).getTime()) / (1000 * 60 * 60);
        completionHours.push(hours);
        if (row.slaDueAt && row.slaState === 'breached') {
          slaTotal += 1;
        } else if (row.slaDueAt) {
          slaMet += 1;
          slaTotal += 1;
        }
      }
      completionHours.sort((a, b) => a - b);
      const averageCompletionHours =
        completionHours.length > 0
          ? completionHours.reduce((a, b) => a + b, 0) / completionHours.length
          : null;
      const medianCompletionHours =
        completionHours.length >= 2
          ? completionHours[Math.floor((completionHours.length - 1) / 2)]
          : null;
      const slaCompliancePercent = slaTotal > 0 ? (slaMet / slaTotal) * 100 : null;

      // Completed over time (timeseries by verifiedAt/closedAt).
      const completedOverTime = await db
        .select({
          period: bucketExpression(
            sql`COALESCE(${workOrders.verifiedAt}, ${workOrders.closedAt})`,
            query.groupBy,
          ),
          value: count(),
        })
        .from(workOrders)
        .where(
          and(
            where,
            sql`${workOrders.status} IN ('completed_pending_verification', 'verified_closed')`,
            sql`${workOrders.verifiedAt} IS NOT NULL OR ${workOrders.closedAt} IS NOT NULL`,
          ),
        )
        .groupBy(sql`COALESCE(${workOrders.verifiedAt}, ${workOrders.closedAt})`)
        .orderBy(sql`COALESCE(${workOrders.verifiedAt}, ${workOrders.closedAt})`);

      // Membership name/role via identity store.
      let name: string | null = null;
      let role: string | null = null;
      try {
        const store = getStore(c);
        const mem = await store.getMembershipById(organizationId, technicianId);
        if (mem) {
          name = mem.name ?? null;
          role = mem.role ?? null;
        }
      } catch {
        name = null;
        role = null;
      }

      return c.json(
        successBody(
          {
            membershipId: technicianId,
            name,
            role,
            assignedCount,
            activeCount,
            completedCount,
            overdueCount,
            averageCompletionHours,
            medianCompletionHours,
            slaCompliancePercent,
            completedOverTime: completedOverTime.map((r) => ({
              period: String(r.period ?? ''),
              value: toCount(r.value),
            })),
          },
          c.get('requestId') ?? '',
        ),
      );
    },
  );

  // ---------- SLA report ----------
  routes.get('/sla', requirePermission(PERMISSIONS.analyticsView), async (c) => {
    const tenant = c.get('tenant')!;
    const organizationId = tenant.organization.id;
    const query = parseAnalyticsQuery(c);
    const db = createDb(c.env.DATABASE_URL!);
    const membershipId = membershipIdOf(tenant);
    const orgWideRequests = isOrgWideRequests(tenant);
    const orgWideWorkOrders = isOrgWideWorkOrders(tenant);

    const requestDateExtra = createdAtRangeFilter(
      maintenanceRequests.createdAt,
      query.startDate,
      query.endDate,
    );
    const woDateExtra = createdAtRangeFilter(workOrders.createdAt, query.startDate, query.endDate);
    const requestWhere = visibilityWhereConditions(
      maintenanceRequests,
      organizationId,
      membershipId,
      orgWideRequests,
      requestDateExtra,
    );
    const woWhere = visibilityWhereConditions(
      workOrders,
      organizationId,
      membershipId,
      orgWideWorkOrders,
      woDateExtra,
    );

    // First response compliance: requests with firstResponseAt <= slaDueAt.
    const firstResponseMet = await db
      .select({ c: count() })
      .from(maintenanceRequests)
      .where(
        and(
          ...requestWhere,
          sql`${maintenanceRequests.slaDueAt} IS NOT NULL`,
          sql`${maintenanceRequests.status} NOT IN ${TERMINAL_STATUS_REQUESTS_SQL}`,
          sql`${maintenanceRequests.firstResponseAt} IS NOT NULL`,
          sql`${maintenanceRequests.firstResponseAt} <= ${maintenanceRequests.slaDueAt}`,
        ),
      );
    const firstResponseTotal = await db
      .select({ c: count() })
      .from(maintenanceRequests)
      .where(
        and(
          ...requestWhere,
          sql`${maintenanceRequests.slaDueAt} IS NOT NULL`,
          sql`${maintenanceRequests.status} NOT IN ${TERMINAL_STATUS_REQUESTS_SQL}`,
        ),
      );

    // Average first response hours.
    const avgFirstResp = await db
      .select({
        avgHours: avg(
          sql`EXTRACT(EPOCH FROM (${maintenanceRequests.firstResponseAt} - ${maintenanceRequests.createdAt})) / 3600.0`,
        ),
      })
      .from(maintenanceRequests)
      .where(and(...requestWhere, sql`${maintenanceRequests.firstResponseAt} IS NOT NULL`));

    // Resolution compliance: verified/closed <= slaDueAt across requests + work orders.
    const resolutionMetRequests = await db
      .select({ c: count() })
      .from(maintenanceRequests)
      .where(
        and(
          ...requestWhere,
          sql`${maintenanceRequests.slaDueAt} IS NOT NULL`,
          sql`${maintenanceRequests.status} NOT IN ${TERMINAL_STATUS_REQUESTS_SQL}`,
          sql`${maintenanceRequests.verifiedAt} IS NOT NULL`,
          sql`${maintenanceRequests.verifiedAt} <= ${maintenanceRequests.slaDueAt}`,
        ),
      );
    const resolutionTotalRequests = await db
      .select({ c: count() })
      .from(maintenanceRequests)
      .where(
        and(
          ...requestWhere,
          sql`${maintenanceRequests.slaDueAt} IS NOT NULL`,
          sql`${maintenanceRequests.status} NOT IN ${TERMINAL_STATUS_REQUESTS_SQL}`,
        ),
      );
    const resolutionMetWOs = await db
      .select({ c: count() })
      .from(workOrders)
      .where(
        and(
          ...woWhere,
          sql`${workOrders.slaDueAt} IS NOT NULL`,
          sql`${workOrders.status} NOT IN ${TERMINAL_STATUS_WO_SQL}`,
          sql`${workOrders.verifiedAt} IS NOT NULL`,
          sql`${workOrders.verifiedAt} <= ${workOrders.slaDueAt}`,
        ),
      );
    const resolutionTotalWOs = await db
      .select({ c: count() })
      .from(workOrders)
      .where(
        and(
          ...woWhere,
          sql`${workOrders.slaDueAt} IS NOT NULL`,
          sql`${workOrders.status} NOT IN ${TERMINAL_STATUS_WO_SQL}`,
        ),
      );

    // Average resolution hours (requests + WOs).
    const avgResRequests = await db
      .select({
        avgHours: avg(
          sql`EXTRACT(EPOCH FROM (${maintenanceRequests.verifiedAt} - ${maintenanceRequests.createdAt})) / 3600.0`,
        ),
      })
      .from(maintenanceRequests)
      .where(and(...requestWhere, sql`${maintenanceRequests.verifiedAt} IS NOT NULL`));
    const avgResWOs = await db
      .select({
        avgHours: avg(
          sql`EXTRACT(EPOCH FROM (${workOrders.verifiedAt} - ${workOrders.createdAt})) / 3600.0`,
        ),
      })
      .from(workOrders)
      .where(and(...woWhere, sql`${workOrders.verifiedAt} IS NOT NULL`));

    // Breached / at risk counts.
    const breachedCount =
      toCount(
        (
          await db
            .select({ c: count() })
            .from(maintenanceRequests)
            .where(and(...requestWhere, eq(maintenanceRequests.slaState, 'breached')))
        )[0]?.c ?? 0,
      ) +
      toCount(
        (
          await db
            .select({ c: count() })
            .from(workOrders)
            .where(and(...woWhere, eq(workOrders.slaState, 'breached')))
        )[0]?.c ?? 0,
      );
    const atRiskCount =
      toCount(
        (
          await db
            .select({ c: count() })
            .from(maintenanceRequests)
            .where(and(...requestWhere, eq(maintenanceRequests.slaState, 'at_risk')))
        )[0]?.c ?? 0,
      ) +
      toCount(
        (
          await db
            .select({ c: count() })
            .from(workOrders)
            .where(and(...woWhere, eq(workOrders.slaState, 'at_risk')))
        )[0]?.c ?? 0,
      );

    // Breaches over time (timeseries by slaDueAt of breached items).
    const breachesOverTime = await db
      .select({
        period: bucketExpression(maintenanceRequests.slaDueAt, query.groupBy),
        value: count(),
      })
      .from(maintenanceRequests)
      .where(
        and(
          ...requestWhere,
          eq(maintenanceRequests.slaState, 'breached'),
          sql`${maintenanceRequests.slaDueAt} IS NOT NULL`,
        ),
      )
      .groupBy(maintenanceRequests.slaDueAt)
      .orderBy(maintenanceRequests.slaDueAt);

    // By category (breached counts).
    const byCategory = await db
      .select({
        label: maintenanceRequests.category,
        value: count(),
      })
      .from(maintenanceRequests)
      .where(and(...requestWhere, eq(maintenanceRequests.slaState, 'breached')))
      .groupBy(maintenanceRequests.category);

    // By priority (breached counts).
    const byPriority = await db
      .select({
        label: maintenanceRequests.priority,
        value: count(),
      })
      .from(maintenanceRequests)
      .where(and(...requestWhere, eq(maintenanceRequests.slaState, 'breached')))
      .groupBy(maintenanceRequests.priority);

    const frMet = toCount(firstResponseMet[0]?.c);
    const frTotal = toCount(firstResponseTotal[0]?.c);
    const resMet = toCount(resolutionMetRequests[0]?.c) + toCount(resolutionMetWOs[0]?.c);
    const resTotal = toCount(resolutionTotalRequests[0]?.c) + toCount(resolutionTotalWOs[0]?.c);

    return c.json(
      successBody(
        {
          firstResponseCompliance:
            frTotal > 0
              ? { met: frMet, total: frTotal, percent: Math.round((frMet / frTotal) * 1000) / 10 }
              : null,
          resolutionCompliance:
            resTotal > 0
              ? {
                  met: resMet,
                  total: resTotal,
                  percent: Math.round((resMet / resTotal) * 1000) / 10,
                }
              : null,
          breachedCount,
          atRiskCount,
          averageFirstResponseHours: avgFirstResp[0]?.avgHours
            ? Number(avgFirstResp[0].avgHours)
            : null,
          averageResolutionHours:
            avgResRequests[0]?.avgHours || avgResWOs[0]?.avgHours
              ? Number(
                  (Number(avgResRequests[0]?.avgHours ?? 0) + Number(avgResWOs[0]?.avgHours ?? 0)) /
                    2,
                )
              : null,
          breachesOverTime: breachesOverTime.map((r) => ({
            period: String(r.period ?? ''),
            value: toCount(r.value),
          })),
          byCategory: byCategory.map((r) => ({
            label: String(r.label ?? ''),
            value: toCount(r.value),
            percent:
              breachedCount > 0 ? Math.round((toCount(r.value) / breachedCount) * 1000) / 10 : null,
          })),
          byPriority: byPriority.map((r) => ({
            label: String(r.label ?? ''),
            value: toCount(r.value),
            percent:
              breachedCount > 0 ? Math.round((toCount(r.value) / breachedCount) * 1000) / 10 : null,
          })),
        },
        c.get('requestId') ?? '',
      ),
    );
  });

  // ---------- Maintenance costs ----------
  routes.get('/costs', requirePermission(PERMISSIONS.maintenanceCostsView), async (c) => {
    const tenant = c.get('tenant')!;
    const organizationId = tenant.organization.id;
    const query = parseAnalyticsQuery(c);
    const db = createDb(c.env.DATABASE_URL!);

    // Cost entries are visible to anyone with maintenanceCostsView (org-wide
    // within the tenant's organization). No per-user row restriction beyond
    // the tenant boundary — cost recording is an org-level finance concern.
    const dateExtra = createdAtRangeFilter(
      workOrderCostEntries.recordedAt,
      query.startDate,
      query.endDate,
    );
    const where = and(
      eq(workOrderCostEntries.organizationId, organizationId),
      ...dateExtra,
      ...(query.category?.length
        ? [sql`${workOrderCostEntries.category} = ANY(${query.category})`]
        : []),
    );

    // Total recorded cost by currency.
    const totalByCurrency = await db
      .select({
        currency: workOrderCostEntries.currency,
        amount: sql`COALESCE(SUM(${workOrderCostEntries.amount})::text, '0')`,
        count: count(),
      })
      .from(workOrderCostEntries)
      .where(where)
      .groupBy(workOrderCostEntries.currency);

    // Cost by category.
    const costByCategory = await db
      .select({
        category: workOrderCostEntries.category,
        amount: sql`COALESCE(SUM(${workOrderCostEntries.amount})::text, '0')`,
        currency: workOrderCostEntries.currency,
        count: count(),
      })
      .from(workOrderCostEntries)
      .where(where)
      .groupBy(workOrderCostEntries.category, workOrderCostEntries.currency);

    // Cost by asset (join work orders -> assets).
    const costByAsset = await db
      .select({
        assetId: workOrders.assetId,
        assetTag: sql`${assets.assetTag}`,
        amount: sql`COALESCE(SUM(${workOrderCostEntries.amount})::text, '0')`,
        currency: workOrderCostEntries.currency,
        count: count(),
      })
      .from(workOrderCostEntries)
      .innerJoin(workOrders, eq(workOrderCostEntries.workOrderId, workOrders.id))
      .leftJoin(assets, sql`${workOrders.assetId} = ${assets.id}`)
      .where(and(where, eq(workOrders.organizationId, organizationId)))
      .groupBy(workOrders.assetId, assets.assetTag, workOrderCostEntries.currency);

    // Cost by location (join work orders -> locations).
    const costByLocation = await db
      .select({
        locationId: workOrders.locationId,
        locationName: sql`${locations.name}`,
        amount: sql`COALESCE(SUM(${workOrderCostEntries.amount})::text, '0')`,
        currency: workOrderCostEntries.currency,
        count: count(),
      })
      .from(workOrderCostEntries)
      .innerJoin(workOrders, eq(workOrderCostEntries.workOrderId, workOrders.id))
      .leftJoin(locations, sql`${workOrders.locationId} = ${locations.id}`)
      .where(and(where, eq(workOrders.organizationId, organizationId)))
      .groupBy(workOrders.locationId, locations.name, workOrderCostEntries.currency);

    // Preventive vs reactive (maintenanceScheduleId set = preventive).
    const preventiveVsReactive = await db
      .select({
        preventive: sql`COALESCE(SUM(CASE WHEN ${workOrders.maintenanceScheduleId} IS NOT NULL THEN ${workOrderCostEntries.amount} ELSE 0 END)::text, '0')`,
        reactive: sql`COALESCE(SUM(CASE WHEN ${workOrders.maintenanceScheduleId} IS NULL THEN ${workOrderCostEntries.amount} ELSE 0 END)::text, '0')`,
        currency: workOrderCostEntries.currency,
      })
      .from(workOrderCostEntries)
      .innerJoin(workOrders, eq(workOrderCostEntries.workOrderId, workOrders.id))
      .where(and(where, eq(workOrders.organizationId, organizationId)))
      .groupBy(workOrderCostEntries.currency);

    // Cost trend (timeseries by recordedAt).
    const costTrend = await db
      .select({
        period: bucketExpression(workOrderCostEntries.recordedAt, query.groupBy),
        amount: sql`COALESCE(SUM(${workOrderCostEntries.amount})::text, '0')`,
      })
      .from(workOrderCostEntries)
      .where(where)
      .groupBy(bucketExpression(workOrderCostEntries.recordedAt, query.groupBy))
      .orderBy(bucketExpression(workOrderCostEntries.recordedAt, query.groupBy));

    const totalRecordedCost = totalByCurrency.map((r) => ({
      currency: String(r.currency ?? 'USD'),
      amount: toAmount(r.amount) ?? 0,
      count: toCount(r.count),
    }));

    return c.json(
      successBody(
        {
          totalRecordedCost: totalRecordedCost.length > 0 ? totalRecordedCost : null,
          costByCategory: costByCategory.map((r) => ({
            category: String(r.category ?? ''),
            amount: toAmount(r.amount) ?? 0,
            currency: String(r.currency ?? 'USD'),
            count: toCount(r.count),
          })),
          costByAsset: costByAsset.map((r) => ({
            assetId: r.assetId ?? null,
            assetTag: r.assetTag ? String(r.assetTag) : null,
            amount: toAmount(r.amount) ?? 0,
            currency: String(r.currency ?? 'USD'),
            count: toCount(r.count),
          })),
          costByLocation: costByLocation.map((r) => ({
            locationId: r.locationId ?? null,
            locationName: r.locationName ? String(r.locationName) : null,
            amount: toAmount(r.amount) ?? 0,
            currency: String(r.currency ?? 'USD'),
            count: toCount(r.count),
          })),
          preventiveVsReactive:
            preventiveVsReactive.length > 0
              ? {
                  preventive: toAmount(preventiveVsReactive[0]?.preventive) ?? 0,
                  reactive: toAmount(preventiveVsReactive[0]?.reactive) ?? 0,
                  currency: String(preventiveVsReactive[0]?.currency ?? 'USD'),
                }
              : null,
          costTrend: costTrend.map((r) => ({
            period: String(r.period ?? ''),
            value: Math.round(toAmount(r.amount) ?? 0),
          })),
        },
        c.get('requestId') ?? '',
      ),
    );
  });

  // ---------- Assets & preventive maintenance ----------
  routes.get('/assets', requirePermission(PERMISSIONS.analyticsView), async (c) => {
    const tenant = c.get('tenant')!;
    const organizationId = tenant.organization.id;
    const query = parseAnalyticsQuery(c);
    const db = createDb(c.env.DATABASE_URL!);
    const membershipId = membershipIdOf(tenant);
    const orgWide = isOrgWideWorkOrders(tenant);

    const dateExtra = createdAtRangeFilter(workOrders.createdAt, query.startDate, query.endDate);
    const woWhere = visibilityWhereConditions(
      workOrders,
      organizationId,
      membershipId,
      orgWide,
      dateExtra,
    );

    // Assets by status.
    const assetsByStatus = await db
      .select({ label: assets.status, value: count() })
      .from(assets)
      .where(eq(assets.organizationId, organizationId))
      .groupBy(assets.status);

    const maintenanceByAsset = await db
      .select({
        assetId: workOrders.assetId,
        assetTag: sql`${assets.assetTag}`,
        workOrderCount: count(),
        completedCount: sql`COUNT(CASE WHEN ${workOrders.status} = 'verified_closed' THEN 1 END)`,
      })
      .from(workOrders)
      .leftJoin(assets, sql`${workOrders.assetId} = ${assets.id}`)
      .where(and(...woWhere, eq(workOrders.organizationId, organizationId)))
      .groupBy(workOrders.assetId, assets.assetTag)
      .orderBy(desc(count()));

    // PM generated vs completed.
    const pmGenerated = await db
      .select({ c: count() })
      .from(workOrders)
      .where(and(...woWhere, sql`${workOrders.maintenanceScheduleId} IS NOT NULL`));
    const pmCompleted = await db
      .select({ c: count() })
      .from(workOrders)
      .where(
        and(
          ...woWhere,
          sql`${workOrders.maintenanceScheduleId} IS NOT NULL`,
          eq(workOrders.status, 'verified_closed'),
        ),
      );

    // Upcoming PM schedules (nextDueAt in range).
    const upcomingPm = await db
      .select({ c: count() })
      .from(maintenanceSchedules)
      .where(
        and(
          eq(maintenanceSchedules.organizationId, organizationId),
          eq(maintenanceSchedules.isActive, true),
          ...createdAtRangeFilter(maintenanceSchedules.nextDueAt, query.startDate, query.endDate),
        ),
      );

    // Recorded maintenance cost by asset.
    const recordedCostByAsset = await db
      .select({
        assetId: workOrders.assetId,
        assetTag: sql`${assets.assetTag}`,
        amount: sql`COALESCE(SUM(${workOrderCostEntries.amount})::text, '0')`,
        currency: workOrderCostEntries.currency,
        count: count(),
      })
      .from(workOrderCostEntries)
      .innerJoin(workOrders, eq(workOrderCostEntries.workOrderId, workOrders.id))
      .leftJoin(assets, sql`${workOrders.assetId} = ${assets.id}`)
      .where(
        and(
          eq(workOrderCostEntries.organizationId, organizationId),
          eq(workOrders.organizationId, organizationId),
          ...createdAtRangeFilter(workOrderCostEntries.recordedAt, query.startDate, query.endDate),
        ),
      )
      .groupBy(workOrders.assetId, assets.assetTag, workOrderCostEntries.currency);

    return c.json(
      successBody(
        {
          assetsByStatus: assetsByStatus.map((r) => ({
            label: String(r.label ?? ''),
            value: toCount(r.value),
            percent:
              toCount(assetsByStatus.reduce((s, r) => s + toCount(r.value), 0)) > 0
                ? Math.round(
                    (toCount(r.value) /
                      toCount(assetsByStatus.reduce((s, rr) => s + toCount(rr.value), 0))) *
                      1000,
                  ) / 10
                : null,
          })),
          maintenanceByAsset: maintenanceByAsset.map((r) => ({
            assetId: r.assetId ?? null,
            assetTag: r.assetTag ? String(r.assetTag) : null,
            workOrderCount: toCount(r.workOrderCount),
            completedCount: toCount(r.completedCount),
          })),
          pmGeneratedVsCompleted: {
            generated: toCount(pmGenerated[0]?.c),
            completed: toCount(pmCompleted[0]?.c),
          },
          upcomingPm: toCount(upcomingPm[0]?.c),
          recordedMaintenanceCostByAsset: recordedCostByAsset.map((r) => ({
            assetId: r.assetId ?? null,
            assetTag: r.assetTag ? String(r.assetTag) : null,
            amount: toAmount(r.amount) ?? 0,
            currency: String(r.currency ?? 'USD'),
            count: toCount(r.count),
          })),
        },
        c.get('requestId') ?? '',
      ),
    );
  });

  // ---------- Export ----------
  routes.post(
    '/reports/exports',
    requirePermission(PERMISSIONS.analyticsExport),
    zValidator('json', exportRequestSchema),
    async (c) => {
      const tenant = c.get('tenant')!;
      const organizationId = tenant.organization.id;
      const parsed = c.req.valid('json');
      const {
        reportType,
        format = 'csv',
        startDate,
        endDate,
        category,
        priority,
        locationId,
        assetId,
        technicianId,
      } = parsed;

      // Compute record count by running a lightweight count query for the report type.
      const db = createDb(c.env.DATABASE_URL!);
      const membershipId = membershipIdOf(tenant);
      const orgWideRequests = isOrgWideRequests(tenant);
      const orgWideWorkOrders = isOrgWideWorkOrders(tenant);

      const requestDateExtra = createdAtRangeFilter(
        maintenanceRequests.createdAt,
        startDate,
        endDate,
      );
      const woDateExtra = createdAtRangeFilter(workOrders.createdAt, startDate, endDate);
      const requestWhere = visibilityWhereConditions(
        maintenanceRequests,
        organizationId,
        membershipId,
        orgWideRequests,
        requestDateExtra,
      );
      const woWhere = visibilityWhereConditions(
        workOrders,
        organizationId,
        membershipId,
        orgWideWorkOrders,
        woDateExtra,
      );

      const extraFilters: SQL[] = [];
      if (category?.length) {
        extraFilters.push(sql`${maintenanceRequests.category} = ANY(${category})`);
        extraFilters.push(sql`${workOrders.category} = ANY(${category})`);
      }
      if (priority?.length) {
        extraFilters.push(sql`${maintenanceRequests.priority} = ANY(${priority})`);
        extraFilters.push(sql`${workOrders.priority} = ANY(${priority})`);
      }
      if (locationId) {
        extraFilters.push(sql`${maintenanceRequests.locationId} = ${locationId}`);
        extraFilters.push(sql`${workOrders.locationId} = ${locationId}`);
      }
      if (assetId) {
        extraFilters.push(sql`${maintenanceRequests.assetId} = ${assetId}`);
        extraFilters.push(sql`${workOrders.assetId} = ${assetId}`);
      }
      if (technicianId) {
        extraFilters.push(sql`${workOrders.assigneeMembershipId} = ${technicianId}`);
      }

      let recordCount: number;
      switch (reportType) {
        case 'requests': {
          const r = await db
            .select({ c: count() })
            .from(maintenanceRequests)
            .where(and(...requestWhere, ...extraFilters));
          recordCount = toCount(r[0]?.c);
          break;
        }
        case 'work-orders': {
          const r = await db
            .select({ c: count() })
            .from(workOrders)
            .where(and(...woWhere, ...extraFilters));
          recordCount = toCount(r[0]?.c);
          break;
        }
        case 'costs': {
          const r = await db
            .select({ c: count() })
            .from(workOrderCostEntries)
            .where(
              and(
                eq(workOrderCostEntries.organizationId, organizationId),
                ...createdAtRangeFilter(workOrderCostEntries.recordedAt, startDate, endDate),
                ...(category?.length
                  ? [sql`${workOrderCostEntries.category} = ANY(${category})`]
                  : []),
              ),
            );
          recordCount = toCount(r[0]?.c);
          break;
        }
        case 'assets': {
          const r = await db
            .select({ c: count() })
            .from(assets)
            .where(eq(assets.organizationId, organizationId));
          recordCount = toCount(r[0]?.c);
          break;
        }
        case 'overview':
        case 'sla':
        case 'technicians':
        default: {
          const reqCount = toCount(
            (
              await db
                .select({ c: count() })
                .from(maintenanceRequests)
                .where(and(...requestWhere))
            )[0]?.c ?? 0,
          );
          const woCount = toCount(
            (
              await db
                .select({ c: count() })
                .from(workOrders)
                .where(and(...woWhere))
            )[0]?.c ?? 0,
          );
          recordCount = reportType === 'technicians' ? 1 : reqCount + woCount;
        }
      }

      const exportId = crypto.randomUUID();
      const createdAt = Date.now();
      exportStore.set(exportId, {
        reportType,
        format,
        params: {
          reportType,
          format,
          startDate,
          endDate,
          category,
          priority,
          locationId,
          assetId,
          technicianId,
        },
        createdAt,
        organizationId: tenant.organization.id,
        membershipId: membershipIdOf(tenant),
      });

      // Clean up expired entries periodically (best effort).
      if (exportStore.size > 1000) {
        const cutoff = Date.now() - EXPORT_TTL_MS;
        for (const [id, entry] of exportStore.entries()) {
          if (entry.createdAt < cutoff) exportStore.delete(id);
        }
      }

      return c.json(
        successBody(
          {
            exportId,
            format,
            recordCount: Math.min(recordCount, MAX_EXPORT_RECORDS),
            downloadUrl: `/api/v1/reports/exports/${exportId}/download`,
            expiresAt: new Date(createdAt + EXPORT_TTL_MS).toISOString(),
          },
          c.get('requestId') ?? '',
        ),
      );
    },
  );

  routes.get(
    '/reports/exports/:exportId/download',
    requirePermission(PERMISSIONS.analyticsExport),
    async (c) => {
      const exportId = c.req.param('exportId');
      const entry = exportStore.get(exportId);
      if (!entry) {
        throw new AppError('not_found', 'Export not found or expired', 404);
      }
      if (Date.now() - entry.createdAt > EXPORT_TTL_MS) {
        exportStore.delete(exportId);
        throw new AppError('not_found', 'Export not found or expired', 404);
      }

      // Export ownership: only the organization that created the export may download it.
      const downloadTenant = c.get('tenant')!;
      if (entry.organizationId !== downloadTenant.organization.id) {
        throw new AppError('forbidden', 'Insufficient permissions', 403);
      }

      const { reportType, format, params } = entry;
      const tenant = downloadTenant;
      const organizationId = tenant.organization.id;
      const db = createDb(c.env.DATABASE_URL!);
      const membershipId = membershipIdOf(tenant);
      const orgWideRequests = isOrgWideRequests(tenant);
      const orgWideWorkOrders = isOrgWideWorkOrders(tenant);

      const { startDate, endDate, category, priority, locationId, assetId, technicianId } = params;

      // Re-derive where conditions from stored params so the download matches
      // the export that was requested. For Phase 8 we cap records at
      // MAX_EXPORT_RECORDS.
      const limit = MAX_EXPORT_RECORDS;

      const requestDateExtra = createdAtRangeFilter(
        maintenanceRequests.createdAt,
        startDate,
        endDate,
      );
      const woDateExtra = createdAtRangeFilter(workOrders.createdAt, startDate, endDate);
      const requestWhere = visibilityWhereConditions(
        maintenanceRequests,
        organizationId,
        membershipId,
        orgWideRequests,
        requestDateExtra,
      );
      const woWhere = visibilityWhereConditions(
        workOrders,
        organizationId,
        membershipId,
        orgWideWorkOrders,
        woDateExtra,
      );

      const extraFilters: SQL[] = [];
      if (category?.length) {
        extraFilters.push(sql`${maintenanceRequests.category} = ANY(${category})`);
        extraFilters.push(sql`${workOrders.category} = ANY(${category})`);
      }
      if (priority?.length) {
        extraFilters.push(sql`${maintenanceRequests.priority} = ANY(${priority})`);
        extraFilters.push(sql`${workOrders.priority} = ANY(${priority})`);
      }
      if (locationId) {
        extraFilters.push(sql`${maintenanceRequests.locationId} = ${locationId}`);
        extraFilters.push(sql`${workOrders.locationId} = ${locationId}`);
      }
      if (assetId) {
        extraFilters.push(sql`${maintenanceRequests.assetId} = ${assetId}`);
        extraFilters.push(sql`${workOrders.assetId} = ${assetId}`);
      }
      if (technicianId) {
        extraFilters.push(sql`${workOrders.assigneeMembershipId} = ${technicianId}`);
      }

      const costWhere = and(
        eq(workOrderCostEntries.organizationId, organizationId),
        ...createdAtRangeFilter(workOrderCostEntries.recordedAt, startDate, endDate),
        ...(category?.length ? [sql`${workOrderCostEntries.category} = ANY(${category})`] : []),
      );

      let rows: Array<Record<string, unknown>>;
      let headers: string[];

      switch (reportType) {
        case 'requests': {
          headers = ['id', 'number', 'title', 'category', 'priority', 'status', 'createdAt'];
          const data = await db
            .select({
              id: maintenanceRequests.id,
              number: maintenanceRequests.number,
              title: maintenanceRequests.title,
              category: maintenanceRequests.category,
              priority: maintenanceRequests.priority,
              status: maintenanceRequests.status,
              createdAt: maintenanceRequests.createdAt,
            })
            .from(maintenanceRequests)
            .where(and(...requestWhere, ...extraFilters))
            .orderBy(desc(maintenanceRequests.createdAt))
            .limit(limit);
          rows = data as unknown as Array<Record<string, unknown>>;
          break;
        }
        case 'work-orders': {
          headers = [
            'id',
            'number',
            'title',
            'category',
            'priority',
            'status',
            'createdAt',
            'assigneeMembershipId',
          ];
          const data = await db
            .select({
              id: workOrders.id,
              number: workOrders.number,
              title: workOrders.title,
              category: workOrders.category,
              priority: workOrders.priority,
              status: workOrders.status,
              createdAt: workOrders.createdAt,
              assigneeMembershipId: workOrders.assigneeMembershipId,
            })
            .from(workOrders)
            .where(and(...woWhere, ...extraFilters))
            .orderBy(desc(workOrders.createdAt))
            .limit(limit);
          rows = data as unknown as Array<Record<string, unknown>>;
          break;
        }
        case 'costs': {
          headers = [
            'id',
            'workOrderId',
            'category',
            'amount',
            'currency',
            'description',
            'recordedAt',
          ];
          const data = await db
            .select({
              id: workOrderCostEntries.id,
              workOrderId: workOrderCostEntries.workOrderId,
              category: workOrderCostEntries.category,
              amount: workOrderCostEntries.amount,
              currency: workOrderCostEntries.currency,
              description: workOrderCostEntries.description,
              recordedAt: workOrderCostEntries.recordedAt,
            })
            .from(workOrderCostEntries)
            .where(costWhere)
            .orderBy(desc(workOrderCostEntries.recordedAt))
            .limit(limit);
          rows = data as unknown as Array<Record<string, unknown>>;
          break;
        }
        case 'assets': {
          headers = ['id', 'assetTag', 'name', 'status', 'locationId', 'createdAt'];
          const data = await db
            .select({
              id: assets.id,
              assetTag: assets.assetTag,
              name: assets.name,
              status: assets.status,
              locationId: assets.locationId,
              createdAt: assets.createdAt,
            })
            .from(assets)
            .where(eq(assets.organizationId, organizationId))
            .orderBy(desc(assets.createdAt))
            .limit(limit);
          rows = data as unknown as Array<Record<string, unknown>>;
          break;
        }
        default: {
          headers = ['reportType', 'generatedAt'];
          rows = [{ reportType, generatedAt: new Date().toISOString() }];
        }
      }

      if (format === 'json') {
        const body = JSON.stringify(rows, null, 2);
        return new Response(body, {
          status: 200,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Disposition': `attachment; filename="${reportType}-export.json"`,
          },
        });
      }

      // CSV with formula-injection protection.
      const escape = (value: unknown): string => {
        if (value === null || value === undefined) return '';
        const s = String(value);
        // Fields starting with =, +, -, @, | are potential formula injection.
        if (/^[=+\-@|]/.test(s)) {
          return `"'${s.replace(/"/g, '""')}"`;
        }
        if (/[",\n\r]/.test(s)) {
          return `"${s.replace(/"/g, '""')}"`;
        }
        return s;
      };

      const lines: string[] = [headers.map(escape).join(',')];
      for (const row of rows) {
        lines.push(headers.map((h) => escape(row[h])).join(','));
      }
      const csvBody = lines.join('\n');

      return new Response(csvBody, {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="${reportType}-export.csv"`,
        },
      });
    },
  );

  return routes;
}
