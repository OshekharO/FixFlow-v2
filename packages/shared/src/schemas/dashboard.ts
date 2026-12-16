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
 * Phase 3 dashboard overview (GET /dashboard/overview).
 *
 * `memberCount` / `recentActivity` are `null` (never fabricated or zeroed)
 * when the caller's permissions do not allow the underlying data:
 * member count requires `organization.members.read`; recent activity
 * requires `organization.audit.view`. `requestCounts` (Phase 4) requires
 * `requests.view` and is null otherwise.
 */
export const dashboardOverviewResponseSchema = z.object({
  organization: organizationResponseSchema,
  membership: membershipResponseSchema.nullable(),
  superAdminView: z.boolean(),
  memberCount: z.number().int().nonnegative().nullable(),
  recentActivity: z.array(auditLogResponseSchema).nullable(),
  requestCounts: requestCountsResponseSchema.nullable(),
});

export type DashboardOverviewResponse = z.infer<typeof dashboardOverviewResponseSchema>;
