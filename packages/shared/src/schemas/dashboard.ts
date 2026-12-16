import { z } from 'zod';
import {
  auditLogResponseSchema,
  membershipResponseSchema,
  organizationResponseSchema,
} from './identity.js';

/**
 * Phase 4 request counts over the caller's visible requests.
 * `resolved` counts requests resolved by the assignee
 * (`completed_pending_verification` + `verified_closed`).
 */
export const requestCountsResponseSchema = z.object({
  open: z.number().int().nonnegative(),
  awaitingReview: z.number().int().nonnegative(),
  inProgress: z.number().int().nonnegative(),
  resolved: z.number().int().nonnegative(),
});
export type RequestCountsResponse = z.infer<typeof requestCountsResponseSchema>;

/**
 * Phase 5 work-order counts over the caller's visible work orders
 * (docs/WORK_ORDERS.md). `open` counts not-yet-started work
 * (`open` + `assigned`); `unassigned` counts non-terminal work with no
 * assignee; `mine` counts the caller's active assignments.
 */
export const workOrderCountsResponseSchema = z.object({
  open: z.number().int().nonnegative(),
  inProgress: z.number().int().nonnegative(),
  onHold: z.number().int().nonnegative(),
  pendingVerification: z.number().int().nonnegative(),
  unassigned: z.number().int().nonnegative(),
  mine: z.number().int().nonnegative(),
});
export type WorkOrderCountsResponse = z.infer<typeof workOrderCountsResponseSchema>;

/**
 * Phase 7 SLA metrics for the dashboard overview.
 * Counts are per-organization and reflect durable `sla_state` values.
 */
export const slaMetricsResponseSchema = z.object({
  breached: z.number().int().nonnegative(),
  escalated: z.number().int().nonnegative(),
  atRisk: z.number().int().nonnegative(),
  resolved: z.number().int().nonnegative(),
});
export type SlaMetricsResponse = z.infer<typeof slaMetricsResponseSchema>;

/**
 * Phase 7 notification metrics for the dashboard overview.
 * `unread` counts unread notifications for the caller; `total` counts all
 * notifications in the organization visible to the caller.
 */
export const notificationMetricsResponseSchema = z.object({
  unread: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
  slaBreaches: z.number().int().nonnegative(),
  slaEscalations: z.number().int().nonnegative(),
});
export type NotificationMetricsResponse = z.infer<typeof notificationMetricsResponseSchema>;

/**
 * Phase 3 dashboard overview (GET /dashboard/overview).
 *
 * `memberCount` / `recentActivity` are `null` (never fabricated or zeroed)
 * when the caller's permissions do not allow the underlying data:
 * member count requires `organization.members.read`; recent activity
 * requires `organization.audit.view`. `requestCounts` (Phase 4) requires
 * `requests.view` and `workOrderCounts` (Phase 5) requires
 * `work_orders.view`; each is null without its permission and counts
 * only the caller's visible rows.
 *
 * Phase 7: `slaMetrics` and `notificationMetrics` require
 * `sla_policies.view` / `notifications.view` respectively and are null
 * without the permission.
 */
export const dashboardOverviewResponseSchema = z.object({
  organization: organizationResponseSchema,
  membership: membershipResponseSchema.nullable(),
  superAdminView: z.boolean(),
  memberCount: z.number().int().nonnegative().nullable(),
  recentActivity: z.array(auditLogResponseSchema).nullable(),
  requestCounts: requestCountsResponseSchema.nullable(),
  workOrderCounts: workOrderCountsResponseSchema.nullable(),
  slaMetrics: slaMetricsResponseSchema.nullable(),
  notificationMetrics: notificationMetricsResponseSchema.nullable(),
});

export type DashboardOverviewResponse = z.infer<typeof dashboardOverviewResponseSchema>;
