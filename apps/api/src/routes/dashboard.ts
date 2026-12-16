import { Hono } from 'hono';
import { and, count, eq } from 'drizzle-orm';
import { PERMISSIONS, isOrgWideRequestViewer, isOrgWideWorkOrderViewer } from '@fixflow/shared';
import { createDb, maintenanceRequests, workOrders } from '@fixflow/db';
import type { AppEnv } from '../env.js';
import type { AppDeps } from '../deps.js';
import { successBody } from '../lib/errors.js';
import { getStore, requireAuth, tenantContext } from '../middleware/auth.js';
import { auditLogToJson, membershipToJson, organizationToJson } from '../lib/serialize.js';

/**
 * Phase 3 dashboard routes (mounted at /api/v1/dashboard):
 *   GET /overview   tenant overview summary (org + member count + recent audit)
 *
 * Tenant resolution is the shared server-side middleware (identity.ts
 * tenant surface): the `x-organization-id` header only selects which
 * membership to resolve, unknown/non-member orgs fail as non-disclosing
 * 404, and suspended memberships are rejected. Super Admin platform view
 * is explicit (`superAdminView: true`, membership null) — tenant rows are
 * never silently aggregated across organizations.
 *
 * Optional slices are permission-gated server-side: member count needs
 * `organization.members.read`, recent activity needs
 * `organization.audit.view`, request counts (Phase 4) need
 * `requests.view` and count only the caller's visible requests,
 * work-order counts (Phase 5) need `work_orders.view` and likewise
 * count only visible work orders;
 * otherwise the slice is `null` (the client renders "unavailable", never
 * a fabricated zero).
 */
export function dashboardRoutes(deps: AppDeps) {
  const routes = new Hono<AppEnv>();
  routes.use('*', requireAuth(deps), tenantContext(deps));

  routes.get('/overview', async (c) => {
    const tenant = c.get('tenant')!;
    const store = getStore(c);
    const organizationId = tenant.organization.id;

    const memberCount = tenant.permissions.has(PERMISSIONS.organizationMembersRead)
      ? (await store.listMembers(organizationId)).length
      : null;

    const recentActivity = tenant.permissions.has(PERMISSIONS.organizationAuditView)
      ? (await store.listAuditLogs(organizationId, { limit: 5, offset: 0 })).rows.map(
          auditLogToJson,
        )
      : null;

    const requestsStore = deps.getRequestsStore?.(c.env) ?? null;
    const requestCounts =
      requestsStore && tenant.permissions.has(PERMISSIONS.requestsView)
        ? await requestsStore.countRequests(organizationId, {
            orgWide: isOrgWideRequestViewer({
              membershipId: tenant.membership?.id ?? null,
              isSuperAdminView: tenant.isSuperAdminView,
              permissions: tenant.permissions,
            }),
            membershipId: tenant.membership?.id ?? null,
          })
        : null;

    const workOrdersStore = deps.getWorkOrdersStore?.(c.env) ?? null;
    const workOrderCounts =
      workOrdersStore && tenant.permissions.has(PERMISSIONS.workOrdersView)
        ? await workOrdersStore.countWorkOrders(organizationId, {
            orgWide: isOrgWideWorkOrderViewer({
              membershipId: tenant.membership?.id ?? null,
              isSuperAdminView: tenant.isSuperAdminView,
              permissions: tenant.permissions,
            }),
            membershipId: tenant.membership?.id ?? null,
          })
        : null;

    // Phase 7: SLA metrics — durable sla_state counts from the database.
    let slaMetrics: {
      breached: number;
      escalated: number;
      atRisk: number;
      resolved: number;
    } | null = null;
    if (tenant.permissions.has(PERMISSIONS.slaPoliciesManage)) {
      const databaseUrl = c.env.DATABASE_URL;
      if (databaseUrl) {
        const db = createDb(databaseUrl);
        const countByState = async (
          table: typeof maintenanceRequests | typeof workOrders,
          state: string,
        ): Promise<number> => {
          const result = await db
            .select({ c: count() })
            .from(table)
            .where(and(eq(table.organizationId, organizationId), eq(table.slaState, state)));
          return Number(result[0]?.c ?? 0);
        };
        const [
          reqBreached,
          reqEscalated,
          reqAtRisk,
          reqResolved,
          woBreached,
          woEscalated,
          woAtRisk,
          woResolved,
        ] = await Promise.all([
          countByState(maintenanceRequests, 'breached'),
          countByState(maintenanceRequests, 'escalated'),
          countByState(maintenanceRequests, 'at_risk'),
          countByState(maintenanceRequests, 'resolved'),
          countByState(workOrders, 'breached'),
          countByState(workOrders, 'escalated'),
          countByState(workOrders, 'at_risk'),
          countByState(workOrders, 'resolved'),
        ]);
        slaMetrics = {
          breached: reqBreached + woBreached,
          escalated: reqEscalated + woEscalated,
          atRisk: reqAtRisk + woAtRisk,
          resolved: reqResolved + woResolved,
        };
      }
    }

    // Phase 7: notification metrics — unread/total counts from the notifications store.
    let notificationMetrics: {
      unread: number;
      total: number;
      slaBreaches: number;
      slaEscalations: number;
    } | null = null;
    if (tenant.permissions.has(PERMISSIONS.notificationsView)) {
      const notificationsStore = deps.getNotificationsStore?.(c.env) ?? null;
      if (notificationsStore && tenant.membership) {
        const list = await notificationsStore.listNotifications({
          organizationId,
          recipientMembershipId: tenant.membership.id,
          limit: 1,
          offset: 0,
        });
        notificationMetrics = {
          unread: list.unreadCount,
          total: list.total,
          slaBreaches: 0,
          slaEscalations: 0,
        };
      }
    }

    return c.json(
      successBody(
        {
          organization: organizationToJson(tenant.organization),
          membership: tenant.membership ? membershipToJson(tenant.membership) : null,
          superAdminView: tenant.isSuperAdminView,
          memberCount,
          recentActivity,
          requestCounts,
          workOrderCounts,
          slaMetrics,
          notificationMetrics,
        },
        c.get('requestId') ?? '',
      ),
    );
  });

  return routes;
}
