import { and, count, desc, eq, isNull } from 'drizzle-orm';
import { sql } from 'drizzle-orm';
import type { FixFlowDb } from '@fixflow/db';
import { auditLogs, notifications, organizationMemberships, user } from '@fixflow/db';
import type {
  MarkNotificationReadRequest,
  NotificationListResponse,
  NotificationResponse,
} from '@fixflow/shared';

/**
 * Phase 7 notifications persistence port (docs/DEVELOPMENT_ROADMAP.md Phase 7).
 * Production implementation talks to Neon via Drizzle. Mutations are single
 * SQL statements so statement atomicity holds on the neon-http driver
 * (ADR-0015).
 */

export interface NotificationView {
  id: string;
  organizationId: string;
  recipientMembershipId: string;
  type: string;
  title: string;
  body: string | null;
  entityType: string | null;
  entityId: string | null;
  readAt: Date | null;
  createdAt: Date;
}

export interface NotificationActor {
  userId: string;
  membershipId: string | null;
  name: string | null;
  ipAddress?: string | null;
}

export type NotificationMutationResult =
  | { result: 'created'; notification: NotificationView }
  | { result: 'not_found' }
  | { result: 'version_conflict' };

export interface NotificationsStore {
  getNotification(organizationId: string, notificationId: string): Promise<NotificationView | null>;
  listNotifications(args: {
    organizationId: string;
    recipientMembershipId: string;
    includeRead?: boolean | undefined;
    limit: number;
    offset: number;
  }): Promise<{ items: NotificationView[]; total: number; unreadCount: number }>;
  createNotification(args: {
    organizationId: string;
    recipientMembershipId: string;
    type: string;
    title: string;
    body?: string | null | undefined;
    entityType?: string | undefined;
    entityId?: string | undefined;
    actor: NotificationActor;
  }): Promise<NotificationMutationResult>;
  markRead(args: {
    organizationId: string;
    notificationId: string;
    recipientMembershipId: string;
  }): Promise<{ result: 'updated'; notification: NotificationView } | { result: 'not_found' }>;
  markAllRead(args: {
    organizationId: string;
    recipientMembershipId: string;
  }): Promise<{ result: 'updated'; count: number }>;
}

function rowsOf(result: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(result)) return result as Array<Record<string, unknown>>;
  const rows = (result as { rows?: unknown })?.rows;
  return Array.isArray(rows) ? (rows as Array<Record<string, unknown>>) : [];
}

function toDate(value: unknown): Date | null {
  if (value === null || value === undefined) return null;
  return value instanceof Date ? value : new Date(String(value));
}

function nullableString(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}

function notificationViewFromRow(row: Record<string, unknown>): NotificationView {
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    recipientMembershipId: String(row.recipient_membership_id),
    type: String(row.type),
    title: String(row.title),
    body: nullableString(row.body),
    entityType: nullableString(row.entity_type),
    entityId: nullableString(row.entity_id),
    readAt: toDate(row.read_at),
    createdAt: toDate(row.created_at) ?? new Date(),
  };
}

export function createDrizzleNotificationsStore(db: FixFlowDb): NotificationsStore {
  async function notificationExists(
    organizationId: string,
    notificationId: string,
  ): Promise<boolean> {
    const [row] = await db
      .select({ id: notifications.id })
      .from(notifications)
      .where(
        and(eq(notifications.organizationId, organizationId), eq(notifications.id, notificationId)),
      )
      .limit(1);
    return Boolean(row);
  }

  async function getOne(organizationId: string, notificationId: string) {
    const rows = await db
      .select({
        notification: notifications,
        recipientName: user.name,
      })
      .from(notifications)
      .leftJoin(
        organizationMemberships,
        eq(notifications.recipientMembershipId, organizationMemberships.id),
      )
      .leftJoin(user, eq(organizationMemberships.userId, user.id))
      .where(
        and(eq(notifications.organizationId, organizationId), eq(notifications.id, notificationId)),
      )
      .limit(1);
    const row = rows[0];
    if (!row) return null;
    return notificationViewFromRow(row.notification);
  }

  return {
    async getNotification(organizationId, notificationId) {
      return getOne(organizationId, notificationId);
    },

    async listNotifications(args) {
      const conditions = [
        eq(notifications.organizationId, args.organizationId),
        eq(notifications.recipientMembershipId, args.recipientMembershipId),
      ];
      if (args.includeRead !== true) {
        conditions.push(isNull(notifications.readAt));
      }
      const where = and(...conditions);
      const [totalRow] = await db.select({ value: count() }).from(notifications).where(where);
      const [unreadRow] = await db
        .select({ value: count() })
        .from(notifications)
        .where(
          and(
            eq(notifications.organizationId, args.organizationId),
            eq(notifications.recipientMembershipId, args.recipientMembershipId),
            isNull(notifications.readAt),
          ),
        );
      const rows = await db
        .select({
          notification: notifications,
        })
        .from(notifications)
        .where(where)
        .orderBy(desc(notifications.createdAt), desc(notifications.id))
        .limit(args.limit)
        .offset(args.offset);
      const items: NotificationView[] = rows.map((r) => notificationViewFromRow(r.notification));
      return {
        items,
        total: Number(totalRow?.value ?? 0),
        unreadCount: Number(unreadRow?.value ?? 0),
      };
    },

    async createNotification(args) {
      const rows = rowsOf(
        await db.execute(sql`
          INSERT INTO notifications
            (id, organization_id, recipient_membership_id, type, title, body,
             entity_type, entity_id, read_at, created_at)
          VALUES
            (gen_random_uuid(), ${args.organizationId}, ${args.recipientMembershipId},
             ${args.type}, ${args.title}, ${args.body ?? null},
             ${args.entityType ?? null}, ${args.entityId ?? null}, null, now())
          RETURNING *
        `),
      );
      const first = rows[0];
      if (!first) throw new Error('create_notification_failed');
      return {
        result: 'created',
        notification: notificationViewFromRow(first),
      };
    },

    async markRead(args) {
      const existing = await notificationExists(args.organizationId, args.notificationId);
      if (!existing) return { result: 'not_found' };

      const rows = rowsOf(
        await db.execute(sql`
          UPDATE notifications n
          SET read_at = now()
          WHERE n.id = ${args.notificationId}
            AND n.organization_id = ${args.organizationId}
            AND n.recipient_membership_id = ${args.recipientMembershipId}
            AND n.read_at IS NULL
          RETURNING n.*
        `),
      );
      const first = rows[0];
      if (!first) return { result: 'not_found' };
      return { result: 'updated', notification: notificationViewFromRow(first) };
    },

    async markAllRead(args) {
      const rows = rowsOf(
        await db.execute(sql`
          UPDATE notifications n
          SET read_at = now()
          WHERE n.organization_id = ${args.organizationId}
            AND n.recipient_membership_id = ${args.recipientMembershipId}
            AND n.read_at IS NULL
          RETURNING n.id
        `),
      );
      return { result: 'updated', count: rows.length };
    },
  };
}
