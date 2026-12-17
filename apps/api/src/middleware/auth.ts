import { createMiddleware } from 'hono/factory';
import type { Context } from 'hono';
import { z } from 'zod';
import { ROLE_PERMISSIONS, SUPER_ADMIN_ORG_PERMISSIONS, type PermissionKey } from '@fixflow/shared';
import type { AppEnv, TenantContext } from '../env.js';
import { AppError } from '../lib/errors.js';
import type { AppDeps } from '../deps.js';
import { clientIp } from './rate-limit.js';

/**
 * Authentication + tenant-context + RBAC middleware (Phase 2 core).
 *
 * Order matters and is enforced by route composition:
 *   requireAuth -> tenantContext -> requirePermission(...)
 * Tenant context is resolved SERVER-SIDE from the verified session +
 * membership rows on every request. The `x-organization-id` header only
 * selects which membership to resolve; it is never trusted as proof of
 * access. Failures are non-disclosing: unknown/non-member orgs -> 404.
 */

export function requireStore(deps: AppDeps) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const store = deps.getStore?.(c.env) ?? null;
    if (!store) {
      throw new AppError('database_unavailable', 'Database is not configured', 503);
    }
    c.set('identityStore', store);
    await next();
  });
}

export function getStore(
  c: Context<AppEnv>,
): import('../services/identity/store.js').IdentityStore {
  const store = c.get('identityStore');
  if (!store) throw new AppError('database_unavailable', 'Database is not configured', 503);
  return store;
}

export function getMailer(c: Context<AppEnv>): import('../services/mailer.js').AuthMailer {
  const deps = c.get('resolvedDeps') as import('../deps.js').AppDeps | undefined;
  if (!deps?.getMailer) {
    throw new AppError('mailer_unavailable', 'Mailer is not configured', 503);
  }
  return deps.getMailer(c.env);
}

export const requireAuth = (deps: AppDeps) =>
  createMiddleware<AppEnv>(async (c, next) => {
    const store = deps.getStore?.(c.env) ?? null;
    if (!store) {
      throw new AppError('database_unavailable', 'Database is not configured', 503);
    }

    let userId: string | null;
    if (deps.resolveUserId) {
      userId = await deps.resolveUserId(c);
    } else {
      if (!deps.getAuth) {
        throw new AppError('auth_not_configured', 'Authentication is not configured', 503);
      }
      let session: Awaited<ReturnType<AuthInstance['api']['getSession']>>;
      try {
        const auth = await deps.getAuth(c);
        session = await auth.api.getSession({ headers: c.req.raw.headers });
      } catch {
        session = null;
      }
      userId = session?.user?.id ?? null;
    }

    if (!userId) {
      throw new AppError('unauthenticated', 'Authentication required', 401);
    }

    const profile = await store.getUserProfile(userId);
    // Unknown/deactivated accounts fail identically (no enumeration oracle).
    if (!profile || profile.deactivatedAt) {
      throw new AppError('unauthenticated', 'Authentication required', 401);
    }

    c.set('user', profile);
    c.set('identityStore', store);
    await next();
  });

type AuthInstance = import('../services/auth.js').AuthInstance;

const uuidSchema = z.uuid();

/**
 * Resolve the caller's organization context:
 * - `x-organization-id` header selects the org; membership must exist and
 *   be active (super_admin may select any existing org — audited at the
 *   action points that expose it, e.g. switch + mutations).
 * - Without a header: a sole active membership is used implicitly;
 *   otherwise the client must select an organization (400).
 * - Non-member / unknown org -> 404 (no cross-tenant existence oracle).
 */
export const tenantContext = (deps: AppDeps) =>
  createMiddleware<AppEnv>(async (c, next) => {
    const profile = c.get('user');
    if (!profile) throw new AppError('unauthenticated', 'Authentication required', 401);
    const store = deps.getStore?.(c.env) ?? null;
    if (!store) throw new AppError('database_unavailable', 'Database is not configured', 503);

    const headerOrgId = c.req.header('x-organization-id');
    let organizationId: string;

    if (headerOrgId) {
      if (!uuidSchema.safeParse(headerOrgId).success) {
        throw new AppError('not_found', 'Organization not found', 404);
      }
      organizationId = headerOrgId;
    } else {
      const memberships = await store.listMembershipsForUser(profile.id);
      const active = memberships.filter((m) => m.membership.status === 'active');
      if (active.length === 1 && memberships.length === 1) {
        organizationId = active[0]!.organization.id;
      } else if (profile.platformRole === 'super_admin') {
        throw new AppError(
          'bad_request',
          'x-organization-id header is required to select an organization',
          400,
        );
      } else {
        throw new AppError(
          'bad_request',
          'x-organization-id header is required to select an organization',
          400,
        );
      }
    }

    const membership = await store.getMembership(organizationId, profile.id);
    const isSuperAdmin = profile.platformRole === 'super_admin';

    if (membership && membership.status === 'active') {
      const tenant: TenantContext = {
        organization: (await store.getOrganizationById(organizationId))!,
        membership,
        isSuperAdminView: false,
        permissions: new Set(ROLE_PERMISSIONS[membership.role]),
      };
      if (!tenant.organization || tenant.organization.status !== 'active') {
        throw new AppError('not_found', 'Organization not found', 404);
      }
      c.set('tenant', tenant);
      await next();
      return;
    }

    if (isSuperAdmin) {
      const organization = await store.getOrganizationById(organizationId);
      if (!organization || organization.status !== 'active') {
        throw new AppError('not_found', 'Organization not found', 404);
      }
      const tenant: TenantContext = {
        organization,
        membership: membership && membership.status === 'active' ? membership : null,
        isSuperAdminView: true,
        permissions: new Set(SUPER_ADMIN_ORG_PERMISSIONS),
      };
      c.set('tenant', tenant);
      await next();
      return;
    }

    throw new AppError('not_found', 'Organization not found', 404);
  });

export const requirePermission = (permission: PermissionKey) =>
  createMiddleware<AppEnv>(async (c, next) => {
    const tenant = c.get('tenant');
    if (!tenant) throw new AppError('unauthenticated', 'Authentication required', 401);
    if (!tenant.permissions.has(permission)) {
      throw new AppError('forbidden', 'Insufficient permissions', 403);
    }
    await next();
  });

export const requireSuperAdmin = () =>
  createMiddleware<AppEnv>(async (c, next) => {
    const profile = c.get('user');
    if (!profile) throw new AppError('unauthenticated', 'Authentication required', 401);
    if (profile.platformRole !== 'super_admin') {
      throw new AppError('forbidden', 'Super admin access required', 403);
    }
    await next();
  });

/** Best-effort audit append used by mutation handlers (org-scoped). */
export async function auditOrgAction(
  c: Context<AppEnv>,
  action: string,
  metadata?: Record<string, unknown>,
): Promise<void> {
  const store = c.get('identityStore');
  const profile = c.get('user');
  const tenant = c.get('tenant');
  if (!store || !profile || !tenant) return;
  try {
    await store.appendAudit({
      actorUserId: profile.id,
      organizationId: tenant.organization.id,
      actorMembershipId: tenant.membership?.id ?? null,
      action,
      entityType: 'organization',
      entityId: tenant.organization.id,
      metadata: metadata ?? {},
      ipAddress: clientIp(c),
    });
  } catch {
    console.error(
      JSON.stringify({ ts: new Date().toISOString(), event: 'audit_write_failed', action }),
    );
  }
}
