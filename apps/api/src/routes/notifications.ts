import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import {
  PERMISSIONS,
  markNotificationReadRequestSchema,
  mandatoryNotificationTypeValues,
  notificationPreferencesResponseSchema,
  updateNotificationPreferencesRequestSchema,
} from '@fixflow/shared';
import type { Context } from 'hono';
import type { AppEnv } from '../env.js';
import type { AppDeps } from '../deps.js';
import { AppError, failureBody, successBody } from '../lib/errors.js';
import { requireAuth, requirePermission, tenantContext } from '../middleware/auth.js';
import type { NotificationsStore } from '../services/notifications/store.js';

/**
 * Phase 7 notifications routes (mounted at /api/v1/notifications).
 * Reads are scoped by organization_id + recipient membership (tenant isolation).
 * All routes require notifications.view.
 */

const rejectValidation = (
  details: Array<{ path: string; message: string }>,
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

export function getNotificationsStore(deps: AppDeps, c: Context<AppEnv>): NotificationsStore {
  const store = deps.getNotificationsStore?.(c.env) ?? null;
  if (!store) {
    throw new AppError('database_unavailable', 'Database is not configured', 503);
  }
  return store;
}

export function notificationsRoutes(deps: AppDeps) {
  const routes = new Hono<AppEnv>();
  routes.use('*', requireAuth(deps), tenantContext(deps));

  // ---------- List notifications ----------

  routes.get('/', requirePermission(PERMISSIONS.notificationsView), async (c) => {
    const tenant = c.get('tenant')!;
    const store = getNotificationsStore(deps, c);
    const parsed = z
      .object({
        includeRead: z.coerce.boolean().optional(),
        limit: z.coerce.number().int().min(1).max(100).default(50),
        offset: z.coerce.number().int().nonnegative().default(0),
      })
      .safeParse(c.req.query());
    if (!parsed.success) {
      return rejectValidation(
        parsed.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
        c.get('requestId'),
        c,
      );
    }
    const membershipId = tenant.membership?.id ?? null;
    if (!membershipId) {
      throw new AppError('forbidden', 'No active membership', 403);
    }
    const { items, total, unreadCount } = await store.listNotifications({
      organizationId: tenant.organization.id,
      recipientMembershipId: membershipId,
      includeRead: parsed.data.includeRead === true,
      limit: parsed.data.limit,
      offset: parsed.data.offset,
    });
    return c.json(
      successBody(
        {
          items,
          total,
          unreadCount,
          limit: parsed.data.limit,
          offset: parsed.data.offset,
        },
        c.get('requestId'),
      ),
    );
  });

  // ---------- Mark notification read ----------

  routes.patch(
    '/:notificationId/read',
    requirePermission(PERMISSIONS.notificationsView),
    validate(markNotificationReadRequestSchema),
    async (c) => {
      const tenant = c.get('tenant')!;
      const store = getNotificationsStore(deps, c);
      const body = c.req.valid('json');
      const membershipId = tenant.membership?.id ?? null;
      if (!membershipId) {
        throw new AppError('forbidden', 'No active membership', 403);
      }
      const outcome = await store.markRead({
        organizationId: tenant.organization.id,
        notificationId: body.notificationId,
        recipientMembershipId: membershipId,
      });
      if (outcome.result === 'not_found') {
        throw new AppError('not_found', 'Notification not found', 404);
      }
      return c.json(successBody(outcome.notification, c.get('requestId')));
    },
  );

  // ---------- Mark all notifications read ----------

  routes.patch('/mark-all-read', requirePermission(PERMISSIONS.notificationsView), async (c) => {
    const tenant = c.get('tenant')!;
    const store = getNotificationsStore(deps, c);
    const membershipId = tenant.membership?.id ?? null;
    if (!membershipId) {
      throw new AppError('forbidden', 'No active membership', 403);
    }
    const outcome = await store.markAllRead({
      organizationId: tenant.organization.id,
      recipientMembershipId: membershipId,
    });
    return c.json(successBody({ count: outcome.count }, c.get('requestId')));
  });

  // ---------- Get notification preferences ----------
  // Returns every notification type with its effective enabled state.
  // Mandatory types are always enabled and cannot be disabled.

  routes.get(
    '/settings/preferences',
    requirePermission(PERMISSIONS.notificationsView),
    async (c) => {
      const tenant = c.get('tenant')!;
      const store = getNotificationsStore(deps, c);
      const membershipId = tenant.membership?.id ?? null;
      if (!membershipId) {
        throw new AppError('forbidden', 'No active membership', 403);
      }
      const preferences = await store.getNotificationPreferences({
        organizationId: tenant.organization.id,
        membershipId,
      });
      return c.json(
        successBody(
          notificationPreferencesResponseSchema.parse({ preferences }),
          c.get('requestId'),
        ),
      );
    },
  );

  // ---------- Update notification preferences ----------
  // Only optional types may be toggled; mandatory types are always enabled.

  routes.patch(
    '/settings/preferences',
    requirePermission(PERMISSIONS.notificationsView),
    validate(updateNotificationPreferencesRequestSchema),
    async (c) => {
      const tenant = c.get('tenant')!;
      const store = getNotificationsStore(deps, c);
      const body = c.req.valid('json');
      const membershipId = tenant.membership?.id ?? null;
      if (!membershipId) {
        throw new AppError('forbidden', 'No active membership', 403);
      }
      const mandatory = new Set<string>(mandatoryNotificationTypeValues);
      for (const p of body.preferences) {
        if (mandatory.has(p.notificationType) && p.enabled === false) {
          return rejectValidation(
            [
              {
                path: `preferences.${p.notificationType}`,
                message: `'${p.notificationType}' is mandatory and cannot be disabled`,
              },
            ],
            c.get('requestId'),
            c,
          );
        }
      }
      const preferences = await store.updateNotificationPreferences({
        organizationId: tenant.organization.id,
        membershipId,
        preferences: body.preferences,
      });
      return c.json(
        successBody(
          notificationPreferencesResponseSchema.parse({ preferences }),
          c.get('requestId'),
        ),
      );
    },
  );

  return routes;
}
