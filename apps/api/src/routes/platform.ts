import { Hono, type Context } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import { count, desc, eq } from 'drizzle-orm';
import { type PlatformOrganizationResponse, type PlatformOverviewResponse } from '@fixflow/shared';
import {
  organizationInvitations,
  organizationMemberships,
  organizations,
  user,
} from '@fixflow/db';
import { createDb } from '@fixflow/db';
import type { AppEnv } from '../env.js';
import type { AppDeps } from '../deps.js';
import { AppError, successBody } from '../lib/errors.js';
import { getStore, requireAuth, requireSuperAdmin } from '../middleware/auth.js';
import { getNotificationsStore } from './notifications.js';
import { processOutbox } from '../services/notifications/store.js';
import { auditLogToJson, membershipToJson, organizationToJson } from '../lib/serialize.js';
import { clientIp } from '../middleware/rate-limit.js';
import { backgroundJobListResponseSchema, backgroundJobStatusSchema } from '@fixflow/shared';

/**
 * Phase 9: Platform administration routes (Super Admin only).
 *
 * Mounted at /api/v1/platform. These routes do NOT use tenantContext —
 * platform operations are not scoped to a single organization. Every route
 * requires requireAuth + requireSuperAdmin. All mutations are audit-logged
 * with actor = super admin.
 */

const uuidParam = z.uuid();

export function platformRoutes(deps: AppDeps) {
  const routes = new Hono<AppEnv>();

  routes.use('*', requireAuth(deps), requireSuperAdmin());

  // ---- Platform overview -------------------------------------------------------
  routes.get('/overview', async (c) => {
    const databaseUrl = c.env.DATABASE_URL;
    if (!databaseUrl) {
      throw new AppError('database_unavailable', 'Database is not configured', 503);
    }
    const db = createDb(databaseUrl);

    const [orgCountRow] = await db.select({ value: count() }).from(organizations);
    const [activeOrgRow] = await db
      .select({ value: count() })
      .from(organizations)
      .where(eq(organizations.status, 'active'));
    const [suspendedOrgRow] = await db
      .select({ value: count() })
      .from(organizations)
      .where(eq(organizations.status, 'suspended'));
    const [userCountRow] = await db.select({ value: count() }).from(user);
    const [activeMembershipRow] = await db
      .select({ value: count() })
      .from(organizationMemberships)
      .where(eq(organizationMemberships.status, 'active'));
    const [pendingInvitationRow] = await db
      .select({ value: count() })
      .from(organizationInvitations)
      .where(eq(organizationInvitations.status, 'pending'));

    const data: PlatformOverviewResponse = {
      totalOrganizations: Number(orgCountRow?.value ?? 0),
      activeOrganizations: Number(activeOrgRow?.value ?? 0),
      suspendedOrganizations: Number(suspendedOrgRow?.value ?? 0),
      totalUsers: Number(userCountRow?.value ?? 0),
      activeMemberships: Number(activeMembershipRow?.value ?? 0),
      pendingInvitations: Number(pendingInvitationRow?.value ?? 0),
    };

    return c.json(successBody(data, c.get('requestId')));
  });

  // ---- Organization list (platform) -------------------------------------------
  routes.get('/organizations', async (c) => {
    const store = getStore(c);
    const orgs = await store.listOrganizations();
    const enriched: PlatformOrganizationResponse[] = await Promise.all(
      orgs.map(async (org) => {
        const members = await store.listMembers(org.id);
        return {
          ...organizationToJson(org),
          status: org.status as 'active' | 'suspended' | 'archived',
          membershipCount: members.length,
          suspendedAt: org.suspendedAt ? org.suspendedAt.toISOString() : null,
          suspensionReason: org.suspensionReason ?? null,
        };
      }),
    );
    return c.json(successBody({ organizations: enriched }, c.get('requestId')));
  });

  // ---- Organization detail (platform) -----------------------------------------
  routes.get('/organizations/:organizationId', async (c) => {
    const store = getStore(c);
    const organizationId = c.req.param('organizationId');
    if (!uuidParam.safeParse(organizationId).success) {
      throw new AppError('not_found', 'Organization not found', 404);
    }
    const org = await store.getOrganizationById(organizationId);
    if (!org) throw new AppError('not_found', 'Organization not found', 404);
    const members = await store.listMembers(organizationId);
    return c.json(
      successBody(
        {
          ...organizationToJson(org),
          status: org.status as 'active' | 'suspended' | 'archived',
          membershipCount: members.length,
          suspendedAt: org.suspendedAt ? org.suspendedAt.toISOString() : null,
          suspensionReason: org.suspensionReason ?? null,
        },
        c.get('requestId'),
      ),
    );
  });

  // ---- Platform organization members -------------------------------------------
  routes.get('/organizations/:organizationId/members', async (c) => {
    const store = getStore(c);
    const organizationId = c.req.param('organizationId');
    if (!uuidParam.safeParse(organizationId).success) {
      throw new AppError('not_found', 'Organization not found', 404);
    }
    const org = await store.getOrganizationById(organizationId);
    if (!org) throw new AppError('not_found', 'Organization not found', 404);
    const members = await store.listMembers(organizationId);
    return c.json(
      successBody(
        {
          members: members.map((member) => ({
            ...membershipToJson(member),
            organizationName: org.name,
          })),
        },
        c.get('requestId'),
      ),
    );
  });

  const setMembershipStatus = (status: 'active' | 'suspended') => async (c: Context<AppEnv>) => {
    const store = getStore(c);
    const profile = c.get('user')!;
    const organizationId = c.req.param('organizationId')!;
    const membershipId = c.req.param('membershipId')!;
    if (!uuidParam.safeParse(organizationId).success || !uuidParam.safeParse(membershipId).success) {
      throw new AppError('not_found', 'Member not found', 404);
    }
    const org = await store.getOrganizationById(organizationId);
    if (!org) throw new AppError('not_found', 'Organization not found', 404);
    const result = await store.setMembershipStatus({
      organizationId,
      membershipId,
      status,
      actorUserId: profile.id,
      actorMembershipId: null,
      ipAddress: clientIp(c),
    });
    if (result === 'not_found') throw new AppError('not_found', 'Member not found', 404);
    if (result === 'last_owner_protected') {
      throw new AppError(
        'conflict',
        'Cannot deactivate the last active organization administrator',
        409,
      );
    }
    const updated = await store.getMembershipById(organizationId, membershipId);
    return c.json(
      successBody(
        {
          membership: updated
            ? { ...membershipToJson(updated), organizationName: org.name }
            : null,
        },
        c.get('requestId'),
      ),
    );
  };

  routes.post(
    '/organizations/:organizationId/members/:membershipId/deactivate',
    setMembershipStatus('suspended'),
  );

  routes.post(
    '/organizations/:organizationId/members/:membershipId/reactivate',
    setMembershipStatus('active'),
  );

  // ---- Organization update (platform) -----------------------------------------
  routes.patch(
    '/organizations/:organizationId',
    zValidator('json', z.object({ name: z.string().trim().min(2).max(120) }).strict()),
    async (c) => {
      const store = getStore(c);
      const profile = c.get('user')!;
      const organizationId = c.req.param('organizationId');
      if (!uuidParam.safeParse(organizationId).success) {
        throw new AppError('not_found', 'Organization not found', 404);
      }
      const { name } = c.req.valid('json');
      const ok = await store.updateOrganization({
        organizationId,
        name,
        actorUserId: profile.id,
        actorMembershipId: null,
        ipAddress: clientIp(c),
      });
      if (!ok) throw new AppError('not_found', 'Organization not found', 404);
      const org = await store.getOrganizationById(organizationId);
      return c.json(successBody({ organization: organizationToJson(org!) }, c.get('requestId')));
    },
  );

  // ---- Organization suspend ----------------------------------------------------
  routes.post(
    '/organizations/:organizationId/suspend',
    zValidator('json', z.object({ reason: z.string().max(500).optional() }).strict()),
    async (c) => {
      const store = getStore(c);
      const profile = c.get('user')!;
      const organizationId = c.req.param('organizationId');
      if (!uuidParam.safeParse(organizationId).success) {
        throw new AppError('not_found', 'Organization not found', 404);
      }
      const { reason } = c.req.valid('json');
      const org = await store.getOrganizationById(organizationId);
      if (!org) throw new AppError('not_found', 'Organization not found', 404);
      if (org.status === 'suspended') {
        throw new AppError('conflict', 'Organization is already suspended', 409);
      }
      const ok = await store.suspendOrganization({
        organizationId,
        reason: reason ?? null,
        actorUserId: profile.id,
        actorMembershipId: null,
        ipAddress: clientIp(c),
      });
      if (!ok) throw new AppError('not_found', 'Organization not found', 404);
      return c.json(
        successBody({ organization: { id: org.id, status: 'suspended' } }, c.get('requestId')),
      );
    },
  );

  // ---- Organization reactivate -------------------------------------------------
  routes.post('/organizations/:organizationId/reactivate', async (c) => {
    const store = getStore(c);
    const profile = c.get('user')!;
    const organizationId = c.req.param('organizationId');
    if (!uuidParam.safeParse(organizationId).success) {
      throw new AppError('not_found', 'Organization not found', 404);
    }
    const org = await store.getOrganizationById(organizationId);
    if (!org) throw new AppError('not_found', 'Organization not found', 404);
    if (org.status === 'active') {
      throw new AppError('conflict', 'Organization is already active', 409);
    }
    const ok = await store.reactivateOrganization({
      organizationId,
      actorUserId: profile.id,
      actorMembershipId: null,
      ipAddress: clientIp(c),
    });
    if (!ok) throw new AppError('not_found', 'Organization not found', 404);
    return c.json(
      successBody({ organization: { id: org.id, status: 'active' } }, c.get('requestId')),
    );
  });

  // ---- Platform audit logs -----------------------------------------------------
  routes.get('/audit-logs', async (c) => {
    const store = getStore(c);
    const page = Math.max(1, Number(c.req.query('page') ?? '1') || 1);
    const pageSize = Math.min(100, Math.max(1, Number(c.req.query('pageSize') ?? '50') || 50));

    // Platform audit: all audit logs across all organizations, including
    // platform-level rows (organizationId null). Ordered by createdAt desc.
    const result = await store.listAllAuditLogs({
      limit: pageSize,
      offset: (page - 1) * pageSize,
    });
    const total = result.total;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));

    return c.json({
      data: result.rows.map(auditLogToJson),
      meta: {
        requestId: c.get('requestId'),
        pagination: { page, pageSize, totalItems: total, totalPages },
      },
    });
  });

  // ---- Background jobs (platform) ----------------------------------------------
  routes.get('/jobs', async (c) => {
    const store = getNotificationsStore(deps, c);
    const limit = Math.min(100, Math.max(1, Number(c.req.query('limit') ?? '50') || 50));
    const cursor = c.req.query('cursor') ?? null;
    const status = backgroundJobStatusSchema.safeParse(c.req.query('status'));
    const result = await store.listBackgroundJobs({
      jobType: c.req.query('jobType') || null,
      status: status.success ? status.data : null,
      limit,
      cursor,
    });
    // Drizzle returns Date objects for timestamp columns; the Zod contract
    // expects ISO strings. Normalize before validation so JSON serialization
    // emits ISO-8601 dates consistently (PGlite, Neon, and memory stores).
    const items = result.items.map((job) => ({
      ...job,
      nextRunAt: job.nextRunAt.toISOString(),
      createdAt: job.createdAt.toISOString(),
      updatedAt: job.updatedAt.toISOString(),
      startedAt: job.startedAt ? job.startedAt.toISOString() : null,
      completedAt: job.completedAt ? job.completedAt.toISOString() : null,
    }));
    return c.json(
      successBody(
        backgroundJobListResponseSchema.parse({
          items,
          total: result.total,
        }),
        c.get('requestId'),
      ),
    );
  });

  // ---- Outbox processing (platform) -------------------------------------------
  // On-demand trigger for the reliable notification delivery outbox. Claims
  // due events and attempts delivery; results are reflected in the outbox
  // status (delivered / failed / permanently_failed). Without a configured
  // notification provider the deliver callback logs and resolves as delivered
  // so the pipeline can be exercised end-to-end in dev.
  routes.post('/outbox/process', async (c) => {
    const store = getNotificationsStore(deps, c);
    const { processed, delivered, failed } = await processOutbox(
      store,
      async (event: {
        eventType: string;
        payload: Record<string, unknown>;
        recipientMembershipId: string | null;
      }) => {
        console.error(
          JSON.stringify({
            ts: new Date().toISOString(),
            event: 'notification_outbox_delivery',
            eventType: event.eventType,
            recipientMembershipId: event.recipientMembershipId,
          }),
        );
      },
      { limitPerBatch: 50 },
    );
    return c.json(successBody({ processed, delivered, failed }, c.get('requestId')));
  });

  return routes;
}
