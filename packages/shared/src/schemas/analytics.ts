import { z } from 'zod';

/**
 * Phase 8 analytics metric definitions.
 *
 * Centralized, single source of truth for every operational metric reported
 * by FixFlow. Every metric below must be calculated identically in the API
 * layer, the Recharts visualizations, the report tables, and the CSV/JSON
 * exports so dashboard cards, chart series, report tables, and exports never
 * disagree.
 *
 * Conventions used by all metrics:
 * - Tenant scope: every aggregate is scoped by `organization_id`. No
 *   cross-organization aggregation except Super Admin explicitly selecting
 *   an organization.
 * - Timestamps are stored UTC (timestamptz) and presented in the org's
 *   configured timezone where relevant (`organization_settings.timezone`).
 * - Bounded date ranges only; unbounded queries are rejected.
 * - Zero means genuinely no matching records. `null` means the caller's
 *   role lacks permission to see the underlying data (data is unavailable,
 *   never fabricated as zero). A metric is marked "not implemented" when
 *   the data model does not support it.
 *
 * Event-date semantics (the timestamp that buckets a record):
 * - requests: `createdAt` for volume/backlog; `completedAt` or `verifiedAt`
 *   for resolution timing.
 * - work orders: `createdAt` for volume; `startedAt`/`completionSubmittedAt`
 *   /`verifiedAt`/`closedAt` for timing; `dueDate` for overdue/aging.
 * - SLA: `slaState`/`slaDueAt` for deadline state; `firstResponseAt` for
 *   response timing.
 * - costs: `recordedAt`; tied to a `work_order_id`.
 * - PM: `maintenance_schedules.nextDueAt` for upcoming; work orders with
 *   `maintenance_schedule_id` set for generated PM work.
 *
 * Data gaps documented per metric are intentional: FixFlow does not invent
 * technician skill scores, availability, productivity ratings, failure rates,
 * MTBF/MTTR, or total real-world expenditure unless persisted records
 * support them.
 */

const MAX_DATE_RANGE_DAYS = 730; // 2 years

/**
 * ISO date-range payload shared by every analytics endpoint.
 * startDate <= endDate; span may not exceed MAX_DATE_RANGE_DAYS.
 */
export const analyticsDateRangeSchema = z
  .object({
    startDate: z.string().datetime({ offset: true }).optional(),
    endDate: z.string().datetime({ offset: true }).optional(),
  })
  .superRefine(({ startDate, endDate }, ctx) => {
    const now = new Date();
    const defaultStart = new Date(now);
    defaultStart.setDate(now.getDate() - 30); // default: last 30 days
    const defaultEnd = now;

    const start = startDate ? new Date(startDate) : defaultStart;
    const end = endDate ? new Date(endDate) : defaultEnd;

    if (isNaN(start.getTime()) || isNaN(end.getTime())) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Invalid date',
        path: ['startDate', 'endDate'],
      });
      return;
    }
    if (start > end) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'startDate must be on or before endDate',
        path: ['startDate'],
      });
    }
    const spanDays = (end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24);
    if (spanDays > MAX_DATE_RANGE_DAYS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Date range may not exceed ${MAX_DATE_RANGE_DAYS} days`,
        path: ['startDate', 'endDate'],
      });
    }
  });

export type AnalyticsDateRange = z.infer<typeof analyticsDateRangeSchema>;

export const analyticsGroupBySchema = z.enum(['day', 'week', 'month']);
export type AnalyticsGroupBy = z.infer<typeof analyticsGroupBySchema>;

export const analyticsFiltersSchema = z.object({
  category: z.array(z.string()).optional(),
  priority: z.array(z.string()).optional(),
  locationId: z.string().uuid().optional(),
  assetId: z.string().uuid().optional(),
  technicianId: z.string().uuid().optional(), // organization_memberships.id
  groupBy: analyticsGroupBySchema.default('day'),
});
export type AnalyticsFilters = z.infer<typeof analyticsFiltersSchema>;

export const analyticsQuerySchema = analyticsDateRangeSchema.safeExtend(
  analyticsFiltersSchema.shape,
);
export type AnalyticsQuery = z.infer<typeof analyticsQuerySchema>;

/** One point in a time series. `period` is an ISO bucket label (day/week/month). */
export const timeseriesPointSchema = z.object({
  period: z.string(),
  value: z.number().int().nonnegative(),
});
export type TimeseriesPoint = z.infer<typeof timeseriesPointSchema>;

/** One breakdown row with an optional share of the total. */
export const breakdownItemSchema = z.object({
  label: z.string(),
  value: z.number().int().nonnegative(),
  percent: z.number().min(0).max(100).nullable(),
});
export type BreakdownItem = z.infer<typeof breakdownItemSchema>;

/** Status of a percentage whose denominator is zero or unavailable. */
const complianceSchema = z.object({
  met: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
  percent: z.number().min(0).max(100).nullable(),
  note: z.string().optional(),
});
export type ComplianceMetric = z.infer<typeof complianceSchema>;

/** -------------------------------------------------------------------------- */
/*  Overview metrics                                                          */
/* -------------------------------------------------------------------------- */

/**
 * Phase 8 dashboard overview. Counts reflect the caller's visible records
 * (row-level rules: requester/technician see own-or-assigned only).
 *
 * - totalRequests / newRequests / openRequests / awaitingReview / overdueRequests:
 *   buckets over maintenance_requests by status, using createdAt.
 * - inProgressWorkOrders / completedWorkOrders / verifiedClosedWorkOrders /
 *   overdueWorkOrders: buckets over work_orders by status, using createdAt /
 *   dueDate for overdue.
 * - atRiskSla / breachedSla: durable sla_state counts across
 *   maintenance_requests + work_orders (Phase 7).
 * - activePmSchedules / upcomingPm: maintenance_schedules with nextDueAt in range.
 * - activeAssets: assets.status = 'active'.
 * - escalations: notifications of type 'sla.escalation' (Phase 7) in range.
 * - technicianWorkload: count of work orders with non-null assigneeMembershipId
 *   in non-terminal status, per organization.
 */
export const overviewMetricsResponseSchema = z.object({
  totalRequests: z.number().int().nonnegative().nullable(),
  newRequests: z.number().int().nonnegative().nullable(),
  openRequests: z.number().int().nonnegative().nullable(),
  awaitingReview: z.number().int().nonnegative().nullable(),
  overdueRequests: z.number().int().nonnegative().nullable(),
  inProgressWorkOrders: z.number().int().nonnegative().nullable(),
  completedWorkOrders: z.number().int().nonnegative().nullable(),
  verifiedClosedWorkOrders: z.number().int().nonnegative().nullable(),
  overdueWorkOrders: z.number().int().nonnegative().nullable(),
  atRiskSla: z.number().int().nonnegative().nullable(),
  breachedSla: z.number().int().nonnegative().nullable(),
  activePmSchedules: z.number().int().nonnegative().nullable(),
  upcomingPm: z.number().int().nonnegative().nullable(),
  activeAssets: z.number().int().nonnegative().nullable(),
  escalations: z.number().int().nonnegative().nullable(),
  technicianWorkload: z.number().int().nonnegative().nullable(),
});
export type OverviewMetricsResponse = z.infer<typeof overviewMetricsResponseSchema>;

/** -------------------------------------------------------------------------- */
/*  Requests report                                                           */
/* -------------------------------------------------------------------------- */

/**
 * Maintenance request report. Duration uses calendar hours between
 * createdAt and completedAt/verifiedAt. Requests converted to work orders are
 * counted once under requests (by request id) and once under work orders
 * (by work order id) — they are distinct entities, never double-counted
 * within the same report.
 */
export const requestsReportResponseSchema = z.object({
  volume: z.number().int().nonnegative().nullable(),
  statusDistribution: z.array(breakdownItemSchema).nullable(),
  categoryDistribution: z.array(breakdownItemSchema).nullable(),
  priorityDistribution: z.array(breakdownItemSchema).nullable(),
  createdOverTime: z.array(timeseriesPointSchema).nullable(),
  resolvedOverTime: z.array(timeseriesPointSchema).nullable(),
  averageResolutionHours: z.number().nonnegative().nullable(),
});
export type RequestsReportResponse = z.infer<typeof requestsReportResponseSchema>;

/** -------------------------------------------------------------------------- */
/*  Work-orders report                                                        */
/* -------------------------------------------------------------------------- */

/**
 * Work-order report. `averageTimeToCompletionHours` uses
 * completedAt/verifiedAt - createdAt (calendar hours). Backlog aging counts
 * non-terminal work orders past their dueDate.
 */
export const workOrdersReportResponseSchema = z.object({
  volume: z.number().int().nonnegative().nullable(),
  statusDistribution: z.array(breakdownItemSchema).nullable(),
  categoryDistribution: z.array(breakdownItemSchema).nullable(),
  priorityDistribution: z.array(breakdownItemSchema).nullable(),
  completedOverTime: z.array(timeseriesPointSchema).nullable(),
  averageTimeToCompletionHours: z.number().nonnegative().nullable(),
  averageTimeToAssignmentHours: z.number().nonnegative().nullable(),
  backlogAging: z.array(breakdownItemSchema).nullable(), // { label: '0-7d'|'8-30d'|'31d+', value }
});
export type WorkOrdersReportResponse = z.infer<typeof workOrdersReportResponseSchema>;

/** -------------------------------------------------------------------------- */
/*  Technician performance                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Technician performance aggregate. Attribution is to the work order's
 * current `assignee_membership_id` (Phase 5 has no assignments ledger, so
 * reassignment history is not tracked — see limitations).
 *
 * - assignedCount / activeCount / completedCount / overdueCount: buckets
 *   over work_orders where assignee_membership_id = technician membership.
 * - averageCompletionHours / medianCompletionHours: calendar hours between
 *   startedAt and completionSubmittedAt/verifiedAt for completed WOs;
 *   null when fewer than 2 completed WOs (median unreliable).
 * - slaCompliancePercent: completed WOs whose slaState = 'resolved' / total
 *   completed WOs with an SLA deadline; null when denominator is 0.
 * - workloadDistribution: completed over time for trend.
 */
export const technicianPerformanceSchema = z.object({
  membershipId: z.string().uuid(),
  name: z.string().nullable(),
  role: z.string().nullable(),
  assignedCount: z.number().int().nonnegative(),
  activeCount: z.number().int().nonnegative(),
  completedCount: z.number().int().nonnegative(),
  overdueCount: z.number().int().nonnegative(),
  averageCompletionHours: z.number().nonnegative().nullable(),
  medianCompletionHours: z.number().nonnegative().nullable(),
  slaCompliancePercent: z.number().min(0).max(100).nullable(),
  completedOverTime: z.array(timeseriesPointSchema),
});
export type TechnicianPerformance = z.infer<typeof technicianPerformanceSchema>;

export const techniciansReportResponseSchema = z.object({
  technicians: z.array(technicianPerformanceSchema).nullable(),
});
export type TechniciansReportResponse = z.infer<typeof techniciansReportResponseSchema>;

/** -------------------------------------------------------------------------- */
/*  SLA performance report                                                    */
/* -------------------------------------------------------------------------- */

/**
 * SLA performance report. Compliance numerators/denominators are documented
 * per obligation type; percentages are null when the denominator is 0.
 *
 * Distinguishes response obligations (firstResponseAt vs response deadline)
 * from resolution obligations (verifiedAt/closedAt vs resolution deadline).
 * Cancelled requests/work orders and obligations without a valid slaDueAt
 * are excluded from denominators.
 */
export const slaReportResponseSchema = z.object({
  firstResponseCompliance: complianceSchema.nullable(),
  resolutionCompliance: complianceSchema.nullable(),
  breachedCount: z.number().int().nonnegative().nullable(),
  atRiskCount: z.number().int().nonnegative().nullable(),
  averageFirstResponseHours: z.number().nonnegative().nullable(),
  averageResolutionHours: z.number().nonnegative().nullable(),
  breachesOverTime: z.array(timeseriesPointSchema).nullable(),
  byCategory: z.array(breakdownItemSchema).nullable(),
  byPriority: z.array(breakdownItemSchema).nullable(),
});
export type SlaReportResponse = z.infer<typeof slaReportResponseSchema>;

/** -------------------------------------------------------------------------- */
/*  Maintenance costs                                                         */
/* -------------------------------------------------------------------------- */

/**
 * Maintenance cost report. Reports only actual recorded cost from
 * `work_order_cost_entries`. Missing cost information is reported as
 * `null` (unavailable), never treated as zero or estimated.
 *
 * - totalRecordedCost: sum of amount, grouped by currency.
 * - costByCategory / costByAsset / costByLocation: breakdowns by recorded
 *   category / related asset / work order location.
 * - preventiveVsReactive: cost split by whether the source work order has
 *   maintenance_schedule_id set (preventive) or not (reactive).
 * - costTrend: recorded cost over time by recordedAt.
 */
export const costCategoryAggregateSchema = z.object({
  category: z.string(),
  amount: z.number(), // numeric -> number for JSON
  currency: z.string(),
  count: z.number().int().nonnegative(),
});
export type CostCategoryAggregate = z.infer<typeof costCategoryAggregateSchema>;

export const costReportResponseSchema = z.object({
  totalRecordedCost: z
    .array(
      z.object({ currency: z.string(), amount: z.number(), count: z.number().int().nonnegative() }),
    )
    .nullable(),
  costByCategory: z.array(costCategoryAggregateSchema).nullable(),
  costByAsset: z
    .array(
      z.object({
        assetId: z.string().uuid().nullable(),
        assetTag: z.string().nullable(),
        amount: z.number(),
        currency: z.string(),
        count: z.number().int().nonnegative(),
      }),
    )
    .nullable(),
  costByLocation: z
    .array(
      z.object({
        locationId: z.string().uuid().nullable(),
        locationName: z.string().nullable(),
        amount: z.number(),
        currency: z.string(),
        count: z.number().int().nonnegative(),
      }),
    )
    .nullable(),
  preventiveVsReactive: z
    .object({
      preventive: z.number(),
      reactive: z.number(),
      currency: z.string(),
    })
    .nullable(),
  costTrend: z.array(timeseriesPointSchema).nullable(),
});
export type CostReportResponse = z.infer<typeof costReportResponseSchema>;

/** -------------------------------------------------------------------------- */
/*  Maintenance cost entry creation                                           */
/* -------------------------------------------------------------------------- */

/**
 * Phase 8.1 cost-entry write contract (docs/ANALYTICS.md §2).
 *
 * Monetary correctness:
 * - Amount is accepted as integer minor units (`amountCents`) and stored
 *   as `numeric(12, 2)` in the database. This deliberately supports
 *   currencies with two minor decimal digits (USD, EUR, etc.); currencies
 *   with different subunit models are not supported in Phase 8.1.
 * - Negative amounts are rejected (append-only ledger; corrections use a
 *   new entry, not a negative write).
 * - Currency must be an ISO 4217 3-letter uppercase code.
 * - Amounts are bounded to prevent overflow in totals (max 10^12 minor
 *   units ≈ $10^10 for 2-digit currencies).
 */
export const costCategorySchema = z.enum([
  'labor',
  'parts',
  'materials',
  'external_service',
  'other',
]);
export type CostCategory = z.infer<typeof costCategorySchema>;

export const createWorkOrderCostEntryRequestSchema = z
  .object({
    amountCents: z.number().int().nonnegative().max(1_000_000_000_000, 'Amount exceeds maximum'),
    currency: z
      .string()
      .length(3, 'Currency must be a 3-letter ISO 4217 code')
      .regex(/^[A-Z]{3}$/, 'Currency must be a 3-letter uppercase ISO 4217 code'),
    category: costCategorySchema,
    description: z.string().trim().max(1000).optional(),
    attachmentReference: z.string().trim().max(500).optional(),
  })
  .strict();
export type CreateWorkOrderCostEntryRequest = z.infer<typeof createWorkOrderCostEntryRequestSchema>;

export const workOrderCostEntryResponseSchema = z.object({
  id: z.uuid(),
  organizationId: z.uuid(),
  workOrderId: z.uuid(),
  category: z.string(),
  amount: z.string(), // numeric(12,2) serialized as string for exact decimal round-trip
  currency: z.string(),
  description: z.string().nullable(),
  recordedByMembershipId: z.uuid(),
  recordedAt: z.string().datetime({ offset: true }),
  attachmentReference: z.string().nullable(),
  version: z.number().int().nonnegative(),
  createdAt: z.string().datetime({ offset: true }),
  updatedAt: z.string().datetime({ offset: true }),
});
export type WorkOrderCostEntryResponse = z.infer<typeof workOrderCostEntryResponseSchema>;

/** -------------------------------------------------------------------------- */
/*  Asset & preventive maintenance                                            */
/* -------------------------------------------------------------------------- */

/**
 * Asset and preventive maintenance analytics.
 * - assetsByStatus: count of assets per status (active / out_of_service / retired).
 * - maintenanceByAsset: work orders per asset (top assets by activity).
 * - pmGeneratedVsCompleted: PM-generated work orders vs completed within window.
 * - upcomingPm: schedules with nextDueAt in the selected window.
 * - recordedMaintenanceCostByAsset: sum of cost entries per asset.
 */
export const assetReportResponseSchema = z.object({
  assetsByStatus: z.array(breakdownItemSchema).nullable(),
  maintenanceByAsset: z
    .array(
      z.object({
        assetId: z.string().uuid().nullable(),
        assetTag: z.string().nullable(),
        workOrderCount: z.number().int().nonnegative(),
        completedCount: z.number().int().nonnegative(),
      }),
    )
    .nullable(),
  pmGeneratedVsCompleted: z
    .object({
      generated: z.number().int().nonnegative(),
      completed: z.number().int().nonnegative(),
    })
    .nullable(),
  upcomingPm: z.number().int().nonnegative().nullable(),
  recordedMaintenanceCostByAsset: z
    .array(
      z.object({
        assetId: z.string().uuid().nullable(),
        assetTag: z.string().nullable(),
        amount: z.number(),
        currency: z.string(),
        count: z.number().int().nonnegative(),
      }),
    )
    .nullable(),
});
export type AssetReportResponse = z.infer<typeof assetReportResponseSchema>;

/** -------------------------------------------------------------------------- */
/*  Export                                                                    */
/* -------------------------------------------------------------------------- */

export const exportFormatSchema = z.enum(['csv', 'json']);
export type ExportFormat = z.infer<typeof exportFormatSchema>;

export const exportRequestSchema = z.object({
  reportType: z.enum([
    'overview',
    'requests',
    'work-orders',
    'technicians',
    'sla',
    'costs',
    'assets',
  ]),
  format: exportFormatSchema.default('csv'),
  startDate: z.string().datetime({ offset: true }).optional(),
  endDate: z.string().datetime({ offset: true }).optional(),
  category: z.array(z.string()).optional(),
  priority: z.array(z.string()).optional(),
  locationId: z.string().uuid().optional(),
  assetId: z.string().uuid().optional(),
  technicianId: z.string().uuid().optional(),
});
export type ExportRequest = z.infer<typeof exportRequestSchema>;

export const exportResponseSchema = z.object({
  exportId: z.string().uuid(),
  format: exportFormatSchema,
  recordCount: z.number().int().nonnegative(),
  downloadUrl: z.string().url(),
  expiresAt: z.string().datetime({ offset: true }),
});
export type ExportResponse = z.infer<typeof exportResponseSchema>;
