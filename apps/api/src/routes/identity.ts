import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import {
  PERMISSIONS,
  ROLE_PERMISSIONS,
  createOrganizationRequestSchema,
  organizationInvitationRequestSchema,
  organizationSettingsUpdateSchema,
  switchOrganizationRequestSchema,
  updateOrganizationRequestSchema,
  updateMemberRoleRequestSchema,
  canGrantRole,
  type ApiErrorBody,
} from '@fixflow/shared';
import type { AppEnv } from '../env.js';
import type { AppDeps } from '../deps.js';
import { AppError, failureBody, successBody } from '../lib/errors.js';
import {
  getStore,
  getMailer,
  requireAuth,
  requirePermission,
  tenantContext,
} from '../middleware/auth.js';
import { clientIp } from '../middleware/rate-limit.js';
import { membershipToJson, organizationToJson, auditLogToJson } from '../lib/serialize.js';

/**
 * Phase 2 identity routes (mounted at /api/v1):
 *   GET  /me                                   current user + memberships
 *   POST /organizations                        atomic org + owner bootstrap
 *   GET  /organizations                        list my organizations
 *   POST /organizations/switch                 validate + audit org switch
 *   GET  /organization                         current tenant (header-resolved)
 *   PATCH /organization                        rename (organization.settings.manage)
 *   GET  /organization/members                 (organization.members.read)
 *   GET  /organization/members/:membershipId   (organization.members.read)
 *   PATCH /organization/members/:id/role       (organization.members.update_role + guards)
 *   POST /organization/members/:id/deactivate  (organization.members.deactivate)
 *   POST /organization/members/:id/reactivate  (organization.members.deactivate)
 *   GET  /organization/audit                   (organization.audit.view)
 *
 * Invitations are intentionally absent (ADR-0016: needs Phase 7 email).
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

function slugify(name: string): string {
  const base = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return base || 'organization';
}

function slugCandidate(base: string, attempt: number): string {
  if (attempt === 0) return base;
  const suffix = crypto.randomUUID().replace(/-/g, '').slice(0, 6);
  return `${base}-${suffix}`;
}

const uuidParam = z.uuid();

export function identityRoutes(deps: AppDeps) {
  const routes = new Hono<AppEnv>();

  // ---- current user -------------------------------------------------------
  routes.get('/me', requireAuth(deps), async (c) => {
    const profile = c.get('user')!;
    const store = getStore(c);
    const memberships = await store.listMembershipsForUser(profile.id);
    return c.json(
      successBody(
        {
          user: {
            id: profile.id,
            email: profile.email,
            name: profile.name,
            emailVerified: profile.emailVerified,
            platformRole: profile.platformRole === 'super_admin' ? 'super_admin' : 'user',
            deactivated: Boolean(profile.deactivatedAt),
          },
          organizations: memberships.map((m) => ({
            id: m.organization.id,
            name: m.organization.name,
            slug: m.organization.slug,
            role: m.membership.role,
            status: m.membership.status,
          })),
        },
        c.get('requestId'),
      ),
    );
  });

  // ---- organization collection (authenticated, no tenant context needed) --
  routes.post(
    '/organizations',
    requireAuth(deps),
    validate(createOrganizationRequestSchema),
    async (c) => {
      const profile = c.get('user')!;
      const store = getStore(c);
      const { name } = c.req.valid('json');
      const base = slugify(name);

      for (let attempt = 0; attempt < 5; attempt += 1) {
        const slug = slugCandidate(base, attempt);
        if (await store.slugExists(slug)) continue;
        try {
          const created = await store.createOrganizationWithOwner({
            organizationId: crypto.randomUUID(),
            name,
            slug,
            userId: profile.id,
            ipAddress: clientIp(c),
          });
          return c.json(
            successBody(
              {
                organization: organizationToJson(created.organization),
                membership: membershipToJson(created.membership),
                permissions: [...ROLE_PERMISSIONS.org_admin],
              },
              c.get('requestId'),
            ),
            201,
          );
        } catch (err) {
          if (err instanceof Error && err.message === 'slug_conflict') continue;
          throw new AppError('conflict', 'Could not create organization. Please retry.', 409);
        }
      }
      throw new AppError('conflict', 'Could not create organization. Please retry.', 409);
    },
  );

  routes.get('/organizations', requireAuth(deps), async (c) => {
    const profile = c.get('user')!;
    const store = getStore(c);
    const memberships = await store.listMembershipsForUser(profile.id);
    return c.json(
      successBody(
        memberships.map((m) => ({
          organization: organizationToJson(m.organization),
          membership: membershipToJson(m.membership),
        })),
        c.get('requestId'),
      ),
    );
  });

  routes.post(
    '/organizations/switch',
    requireAuth(deps),
    validate(switchOrganizationRequestSchema),
    async (c) => {
      const profile = c.get('user')!;
      const store = getStore(c);
      const { organizationId } = c.req.valid('json');

      const membership = await store.getMembership(organizationId, profile.id);
      const isSuperAdmin = profile.platformRole === 'super_admin';
      if (membership && membership.status === 'active') {
        await store.appendAudit({
          actorUserId: profile.id,
          organizationId,
          actorMembershipId: membership.id,
          action: 'organization.switched',
          entityType: 'organization',
          entityId: organizationId,
          ipAddress: clientIp(c),
        });
        const organization = await store.getOrganizationById(organizationId);
        return c.json(
          successBody(
            {
              organization: organization ? organizationToJson(organization) : null,
              membership: membershipToJson(membership),
            },
            c.get('requestId'),
          ),
        );
      }
      if (isSuperAdmin) {
        const organization = await store.getOrganizationById(organizationId);
        if (organization && organization.status === 'active') {
          await store.appendAudit({
            actorUserId: profile.id,
            organizationId,
            actorMembershipId: membership?.id ?? null,
            action: 'platform.super_admin_org_access',
            entityType: 'organization',
            entityId: organizationId,
            ipAddress: clientIp(c),
          });
          return c.json(
            successBody(
              {
                organization: organizationToJson(organization),
                membership: membership ? membershipToJson(membership) : null,
                superAdminView: true,
              },
              c.get('requestId'),
            ),
          );
        }
      }
      // Non-disclosing: same response for unknown org and non-membership.
      throw new AppError('not_found', 'Organization not found', 404);
    },
  );

  // ---- current-tenant surface ---------------------------------------------
  const tenantRoutes = new Hono<AppEnv>();
  tenantRoutes.use('*', requireAuth(deps), tenantContext(deps));

  tenantRoutes.get('/', async (c) => {
    const tenant = c.get('tenant')!;
    return c.json(
      successBody(
        {
          organization: organizationToJson(tenant.organization),
          membership: tenant.membership ? membershipToJson(tenant.membership) : null,
          permissions: [...tenant.permissions],
          superAdminView: tenant.isSuperAdminView,
        },
        c.get('requestId'),
      ),
    );
  });

  tenantRoutes.patch(
    '/',
    requirePermission(PERMISSIONS.organizationSettingsManage),
    validate(updateOrganizationRequestSchema),
    async (c) => {
      const tenant = c.get('tenant')!;
      const profile = c.get('user')!;
      const store = getStore(c);
      const { name } = c.req.valid('json');
      if (name !== undefined) {
        const ok = await store.updateOrganization({
          organizationId: tenant.organization.id,
          name,
          actorUserId: profile.id,
          actorMembershipId: tenant.membership?.id ?? null,
          ipAddress: clientIp(c),
        });
        if (!ok) throw new AppError('not_found', 'Organization not found', 404);
        tenant.organization = { ...tenant.organization, name };
      }
      return c.json(
        successBody({ organization: organizationToJson(tenant.organization) }, c.get('requestId')),
      );
    },
  );

  tenantRoutes.get(
    '/members',
    requirePermission(PERMISSIONS.organizationMembersRead),
    async (c) => {
      const tenant = c.get('tenant')!;
      const store = getStore(c);
      const members = await store.listMembers(tenant.organization.id);
      return c.json(successBody(members.map(membershipToJson), c.get('requestId')));
    },
  );

  tenantRoutes.get(
    '/members/:membershipId',
    requirePermission(PERMISSIONS.organizationMembersRead),
    async (c) => {
      const tenant = c.get('tenant')!;
      const store = getStore(c);
      const membershipId = c.req.param('membershipId');
      if (!uuidParam.safeParse(membershipId).success) {
        throw new AppError('not_found', 'Member not found', 404);
      }
      const member = await store.getMembershipById(tenant.organization.id, membershipId);
      if (!member) throw new AppError('not_found', 'Member not found', 404);
      return c.json(successBody(membershipToJson(member), c.get('requestId')));
    },
  );

  tenantRoutes.patch(
    '/members/:membershipId/role',
    requirePermission(PERMISSIONS.organizationMembersUpdateRole),
    validate(updateMemberRoleRequestSchema),
    async (c) => {
      const tenant = c.get('tenant')!;
      const profile = c.get('user')!;
      const store = getStore(c);
      const membershipId = c.req.param('membershipId');
      if (!uuidParam.safeParse(membershipId).success) {
        throw new AppError('not_found', 'Member not found', 404);
      }
      const target = await store.getMembershipById(tenant.organization.id, membershipId);
      if (!target) throw new AppError('not_found', 'Member not found', 404);
      if (target.userId === profile.id) {
        throw new AppError('forbidden', 'You cannot change your own role', 403);
      }
      const { role } = c.req.valid('json');
      const isSuperAdmin = profile.platformRole === 'super_admin';
      if (!canGrantRole(tenant.permissions, role, isSuperAdmin)) {
        throw new AppError(
          'forbidden',
          'You cannot grant a role with permissions you do not hold',
          403,
        );
      }
      const result = await store.updateMemberRole({
        organizationId: tenant.organization.id,
        membershipId,
        role,
        actorUserId: profile.id,
        actorMembershipId: tenant.membership?.id ?? null,
        ipAddress: clientIp(c),
      });
      if (result === 'not_found') throw new AppError('not_found', 'Member not found', 404);
      if (result === 'last_owner_protected') {
        throw new AppError(
          'conflict',
          'Cannot demote the last active organization administrator',
          409,
        );
      }
      const updated = await store.getMembershipById(tenant.organization.id, membershipId);
      return c.json(
        successBody({ membership: updated ? membershipToJson(updated) : null }, c.get('requestId')),
      );
    },
  );

  const setStatus =
    (status: 'active' | 'suspended') => async (c: import('hono').Context<AppEnv>) => {
      const tenant = c.get('tenant')!;
      const profile = c.get('user')!;
      const store = getStore(c);
      const membershipId = c.req.param('membershipId')!;
      if (!uuidParam.safeParse(membershipId).success) {
        throw new AppError('not_found', 'Member not found', 404);
      }
      const target = await store.getMembershipById(tenant.organization.id, membershipId);
      if (!target) throw new AppError('not_found', 'Member not found', 404);
      if (status === 'suspended' && target.userId === profile.id) {
        throw new AppError('forbidden', 'You cannot deactivate your own membership', 403);
      }
      const result = await store.setMembershipStatus({
        organizationId: tenant.organization.id,
        membershipId,
        status,
        actorUserId: profile.id,
        actorMembershipId: tenant.membership?.id ?? null,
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
      const updated = await store.getMembershipById(tenant.organization.id, membershipId);
      return c.json(
        successBody({ membership: updated ? membershipToJson(updated) : null }, c.get('requestId')),
      );
    };

  tenantRoutes.post(
    '/members/:membershipId/deactivate',
    requirePermission(PERMISSIONS.organizationMembersDeactivate),
    setStatus('suspended'),
  );
  tenantRoutes.post(
    '/members/:membershipId/reactivate',
    requirePermission(PERMISSIONS.organizationMembersDeactivate),
    setStatus('active'),
  );

  tenantRoutes.get('/audit', requirePermission(PERMISSIONS.organizationAuditView), async (c) => {
    const tenant = c.get('tenant')!;
    const store = getStore(c);
    const page = Math.max(1, Number(c.req.query('page') ?? '1') || 1);
    const pageSize = Math.min(100, Math.max(1, Number(c.req.query('pageSize') ?? '50') || 50));
    const { rows, total } = await store.listAuditLogs(tenant.organization.id, {
      limit: pageSize,
      offset: (page - 1) * pageSize,
    });
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    return c.json({
      data: rows.map(auditLogToJson),
      meta: {
        requestId: c.get('requestId'),
        pagination: { page, pageSize, totalItems: total, totalPages },
      },
    });
  });

  // ---- Organization settings ---------------------------------------------------
  tenantRoutes.get(
    '/settings',
    requirePermission(PERMISSIONS.organizationSettingsManage),
    async (c) => {
      const tenant = c.get('tenant')!;
      const store = getStore(c);
      const settings = await store.getOrganizationSettings(tenant.organization.id);
      if (!settings) throw new AppError('not_found', 'Organization settings not found', 404);
      return c.json(
        successBody(
          {
            settings: {
              id: settings.id,
              organizationId: settings.organizationId,
              timezone: settings.timezone,
              currency: settings.currency,
              createdAt: settings.createdAt.toISOString(),
              updatedAt: settings.updatedAt.toISOString(),
            },
          },
          c.get('requestId'),
        ),
      );
    },
  );

  tenantRoutes.patch(
    '/settings',
    requirePermission(PERMISSIONS.organizationSettingsManage),
    zValidator('json', organizationSettingsUpdateSchema),
    async (c) => {
      const tenant = c.get('tenant')!;
      const profile = c.get('user')!;
      const store = getStore(c);
      const { timezone, currency } = c.req.valid('json');
      const ok = await store.updateOrganizationSettings({
        organizationId: tenant.organization.id,
        ...(timezone !== undefined ? { timezone } : {}),
        ...(currency !== undefined ? { currency } : {}),
        actorUserId: profile.id,
        actorMembershipId: tenant.membership?.id ?? null,
        ipAddress: clientIp(c),
      });
      if (!ok) throw new AppError('not_found', 'Organization settings not found', 404);
      const updated = await store.getOrganizationSettings(tenant.organization.id);
      return c.json(
        successBody(
          {
            settings: {
              id: updated!.id,
              organizationId: updated!.organizationId,
              timezone: updated!.timezone,
              currency: updated!.currency,
              createdAt: updated!.createdAt.toISOString(),
              updatedAt: updated!.updatedAt.toISOString(),
            },
          },
          c.get('requestId'),
        ),
      );
    },
  );

  // ---- Invitations -------------------------------------------------------------
  tenantRoutes.get(
    '/invitations',
    requirePermission(PERMISSIONS.organizationMembersInvite),
    async (c) => {
      const tenant = c.get('tenant')!;
      const store = getStore(c);
      const invitations = await store.listInvitations(tenant.organization.id);
      return c.json(
        successBody(
          {
            invitations: invitations.map((inv) => ({
              id: inv.id,
              organizationId: tenant.organization.id,
              email: inv.email,
              role: inv.role,
              status: inv.status,
              expiresAt: inv.expiresAt.toISOString(),
              createdByMembershipId: inv.createdByMembershipId,
              createdAt: inv.createdAt.toISOString(),
              usedAt: inv.usedAt ? inv.usedAt.toISOString() : null,
            })),
          },
          c.get('requestId'),
        ),
      );
    },
  );

  tenantRoutes.post(
    '/invitations',
    requirePermission(PERMISSIONS.organizationMembersInvite),
    zValidator('json', organizationInvitationRequestSchema),
    async (c) => {
      const tenant = c.get('tenant')!;
      const profile = c.get('user')!;
      const store = getStore(c);
      const mailer = getMailer(c);
      const { email, role } = c.req.valid('json');
      const membership = tenant.membership;
      if (!membership) throw new AppError('not_found', 'Membership not found', 404);

      // Check for existing pending invitation to same email
      const existing = await store.listInvitations(tenant.organization.id);
      const duplicate = existing.find(
        (i) => i.email.toLowerCase() === email.toLowerCase() && i.status === 'pending',
      );
      if (duplicate) {
        throw new AppError('conflict', 'A pending invitation already exists for this email', 409);
      }

      // Invitation expires in 7 days
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
      const invitation = await store.createInvitation({
        organizationId: tenant.organization.id,
        email,
        role,
        expiresAt,
        createdByMembershipId: membership.id,
        ipAddress: clientIp(c),
      });

      // Send invitation email (non-blocking: failure is logged but doesn't fail the request)
      try {
        const acceptUrl = `${c.env.FRONTEND_URL ?? c.env.BETTER_AUTH_URL ?? ''}/accept-invitation/${invitation.id}`;
        await mailer.sendInvitation({
          to: email,
          url: acceptUrl,
          organizationName: tenant.organization.name,
          inviterName: profile.name ?? undefined,
        });
      } catch (err) {
        console.error(
          JSON.stringify({
            ts: new Date().toISOString(),
            event: 'invitation_email_failed',
            invitationId: invitation.id,
            email,
            error: err instanceof Error ? err.message : 'unknown error',
          }),
        );
      }

      return c.json(
        successBody(
          {
            invitation: {
              id: invitation.id,
              organizationId: tenant.organization.id,
              email: invitation.email,
              role: invitation.role,
              status: invitation.status,
              expiresAt: invitation.expiresAt.toISOString(),
              createdByMembershipId: invitation.createdByMembershipId,
              createdAt: invitation.createdAt.toISOString(),
              usedAt: invitation.usedAt ? invitation.usedAt.toISOString() : null,
            },
          },
          c.get('requestId'),
        ),
        201,
      );
    },
  );

  tenantRoutes.post(
    '/invitations/:invitationId/revoke',
    requirePermission(PERMISSIONS.organizationMembersInvite),
    async (c) => {
      const tenant = c.get('tenant')!;
      const profile = c.get('user')!;
      const store = getStore(c);
      const invitationId = c.req.param('invitationId');
      if (!uuidParam.safeParse(invitationId).success) {
        throw new AppError('not_found', 'Invitation not found', 404);
      }
      const ok = await store.revokeInvitation({
        organizationId: tenant.organization.id,
        invitationId,
        actorUserId: profile.id,
        actorMembershipId: tenant.membership?.id ?? null,
        ipAddress: clientIp(c),
      });
      if (!ok) throw new AppError('not_found', 'Invitation not found', 404);
      return c.json(successBody({ ok: true }, c.get('requestId')));
    },
  );

  // ---- Unauthenticated invitation acceptance (guest flow) ----
  // The invitation ID is a UUID secret that authorizes viewing/accepting.
  // No session required: guests click an invitation link, view details,
  // sign in / create an account, then accept.

  routes.get(
    '/organization/invitations/:invitationId',
    async (c) => {
      const store = deps.getStore?.(c.env) ?? null;
      if (!store) throw new AppError('database_unavailable', 'Database is not configured', 503);
      const invitationId = c.req.param('invitationId');
      if (!uuidParam.safeParse(invitationId).success) {
        throw new AppError('not_found', 'Invitation not found', 404);
      }
      const invitation = await store.getInvitationById(invitationId);
      if (!invitation) {
        throw new AppError('not_found', 'Invitation not found', 404);
      }
      const organization = await store.getOrganizationById(invitation.organizationId);
      if (!organization) {
        throw new AppError('not_found', 'Invitation not found', 404);
      }
      return c.json(
        successBody(
          {
            id: invitation.id,
            organizationId: invitation.organizationId,
            email: invitation.email,
            role: invitation.role,
            status: invitation.status,
            expiresAt: invitation.expiresAt.toISOString(),
            createdByMembershipId: invitation.createdByMembershipId,
            createdAt: invitation.createdAt.toISOString(),
            usedAt: invitation.usedAt ? invitation.usedAt.toISOString() : null,
            organizationName: organization.name,
          },
          c.get('requestId'),
        ),
      );
    },
  );

  routes.post(
    '/organization/invitations/:invitationId/accept',
    async (c) => {
      const store = deps.getStore?.(c.env) ?? null;
      if (!store) throw new AppError('database_unavailable', 'Database is not configured', 503);
      const invitationId = c.req.param('invitationId');
      if (!uuidParam.safeParse(invitationId).success) {
        throw new AppError('not_found', 'Invitation not found', 404);
      }

      // Resolve the current user from the session if available (optional auth).
      let userId: string | null = null;
      try {
        if (deps.getAuth) {
          const auth = await deps.getAuth(c);
          const session = await auth.api.getSession({ headers: c.req.raw.headers });
          userId = session?.user?.id ?? null;
        }
      } catch {
        // No valid session — userId stays null.
      }
      if (!userId) {
        throw new AppError('unauthenticated', 'Authentication required', 401);
      }

      const profile = await store.getUserProfile(userId);
      if (!profile || profile.deactivatedAt) {
        throw new AppError('unauthenticated', 'Authentication required', 401);
      }

      // Look up the invitation to get its organizationId, then accept.
      const invitation = await store.getInvitationById(invitationId);
      if (!invitation) {
        throw new AppError('not_found', 'Invitation not found', 404);
      }
      const ok = await store.acceptInvitation({
        organizationId: invitation.organizationId,
        invitationId,
        userId,
        actorUserId: userId,
        ipAddress: clientIp(c),
      });
      if (!ok) {
        throw new AppError('not_found', 'Invitation not found, expired, or not pending', 404);
      }
      return c.json(successBody({ ok: true }, c.get('requestId')));
    },
  );

  routes.route('/organization', tenantRoutes);
  return routes;
}
