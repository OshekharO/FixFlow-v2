import { z } from 'zod';
import {
  auditLogResponseSchema,
  membershipResponseSchema,
  organizationResponseSchema,
} from './identity.js';

/**
 * Phase 3 dashboard overview (GET /dashboard/overview).
 *
 * `memberCount` / `recentActivity` are `null` (never fabricated or zeroed)
 * when the caller's permissions do not allow the underlying data:
 * member count requires `organization.members.read`; recent activity
 * requires `organization.audit.view`. Operational modules (requests,
 * work orders, assets) do not exist yet, so no operational metrics are
 * represented here at all.
 */
export const dashboardOverviewResponseSchema = z.object({
  organization: organizationResponseSchema,
  membership: membershipResponseSchema.nullable(),
  superAdminView: z.boolean(),
  memberCount: z.number().int().nonnegative().nullable(),
  recentActivity: z.array(auditLogResponseSchema).nullable(),
});

export type DashboardOverviewResponse = z.infer<typeof dashboardOverviewResponseSchema>;
