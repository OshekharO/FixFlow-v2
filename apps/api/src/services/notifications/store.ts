import { and, count, desc, eq, isNull } from 'drizzle-orm';
import { sql } from 'drizzle-orm';
import type { FixFlowDb } from '@fixflow/db';
import {
  backgroundJobs,
  notificationPreferences,
  notifications,
  organizations,
  organizationMemberships,
  user,
} from '@fixflow/db';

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

export interface NotificationPreference {
  notificationType: string;
  enabled: boolean;
}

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
  /** Return every notification type with its effective enabled state for a membership. */
  getNotificationPreferences(args: {
    organizationId: string;
    membershipId: string;
  }): Promise<NotificationPreference[]>;
  /** Upsert per-type enabled flags. Mandatory types are always enabled and rejected if disabled. */
  updateNotificationPreferences(args: {
    organizationId: string;
    membershipId: string;
    preferences: Array<{ notificationType: string; enabled: boolean }>;
  }): Promise<NotificationPreference[]>;
  /** Idempotently enqueue a notification delivery event (keyed by event_id). */
  createOutboxEvent(args: {
    organizationId: string;
    eventId: string;
    eventType: string;
    recipientMembershipId?: string | null;
    payload: Record<string, unknown>;
  }): Promise<{ result: 'created' | 'duplicate'; event: OutboxEvent }>;
  /** Claim due pending outbox events for processing (sets status=processing). */
  claimDueOutboxEvents(args: {
    organizationId?: string | null;
    limit: number;
  }): Promise<OutboxEvent[]>;
  /** Resolve a claimed outbox event as delivered or failed. */
  resolveOutboxEvent(args: {
    eventId: string;
    organizationId: string;
    outcome: 'delivered' | 'failed';
    error?: string | null;
    /** Current claim lease token; stale owners without a matching token are rejected. */
    leaseToken?: string | null;
  }): Promise<{ result: 'updated' | 'not_found' }>;
  /** Enqueue a background job. */
  createBackgroundJob(args: {
    jobType: string;
    organizationId?: string | null;
    payload: Record<string, unknown>;
  }): Promise<BackgroundJob>;
  /** Claim due background jobs for processing. */
  claimDueBackgroundJobs(args: { limit: number }): Promise<BackgroundJob[]>;
  /** Resolve a background job as completed or failed. */
  resolveBackgroundJob(args: {
    jobId: string;
    outcome: 'completed' | 'failed';
    error?: string | null;
  }): Promise<{ result: 'updated' | 'not_found' }>;
  /** List background jobs with optional filters (super-admin jobs view). */
  listBackgroundJobs(args: {
    organizationId?: string | null;
    jobType?: string | null;
    status?: BackgroundJobStatus | null;
    limit: number;
    cursor?: string | null;
  }): Promise<{ items: BackgroundJob[]; total: number }>;
}

export type OutboxStatus = 'pending' | 'processing' | 'delivered' | 'failed' | 'permanently_failed';

export interface OutboxEvent {
  id: string;
  organizationId: string;
  eventId: string;
  eventType: string;
  recipientMembershipId: string | null;
  payload: Record<string, unknown>;
  status: OutboxStatus;
  attemptCount: number;
  maxAttempts: number;
  nextRetryAt: Date;
  lastError: string | null;
  deliveredAt: Date | null;
  claimedAt: Date | null;
  leaseToken: string | null;
  leaseExpiresAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export type BackgroundJobStatus = 'pending' | 'processing' | 'completed' | 'failed';

export interface BackgroundJob {
  id: string;
  jobType: string;
  organizationId: string | null;
  status: BackgroundJobStatus;
  payload: Record<string, unknown>;
  attemptCount: number;
  maxAttempts: number;
  nextRunAt: Date;
  lastError: string | null;
  startedAt: Date | null;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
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

function outboxEventFromRow(row: Record<string, unknown>): OutboxEvent {
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    eventId: String(row.event_id),
    eventType: String(row.event_type),
    recipientMembershipId: nullableString(row.recipient_membership_id),
    payload: (row.payload ?? {}) as Record<string, unknown>,
    status: String(row.status) as OutboxStatus,
    attemptCount: Number(row.attempt_count ?? 0),
    maxAttempts: Number(row.max_attempts ?? 5),
    nextRetryAt: toDate(row.next_retry_at) ?? new Date(),
    lastError: nullableString(row.last_error),
    deliveredAt: toDate(row.delivered_at),
    claimedAt: toDate(row.claimed_at),
    leaseToken: nullableString(row.lease_token),
    leaseExpiresAt: toDate(row.lease_expires_at),
    createdAt: toDate(row.created_at) ?? new Date(),
    updatedAt: toDate(row.updated_at) ?? new Date(),
  };
}

function backgroundJobFromRow(row: Record<string, unknown>): BackgroundJob {
  return {
    id: String(row.id),
    jobType: String(row.jobType ?? row.job_type),
    organizationId: nullableString(row.organizationId ?? row.organization_id),
    status: String(row.status) as BackgroundJobStatus,
    payload: (row.payload ?? {}) as Record<string, unknown>,
    attemptCount: Number(row.attemptCount ?? row.attempt_count ?? 0),
    maxAttempts: Number(row.maxAttempts ?? row.max_attempts ?? 3),
    nextRunAt: toDate(row.nextRunAt ?? row.next_run_at) ?? new Date(),
    lastError: nullableString(row.lastError ?? row.last_error),
    startedAt: toDate(row.startedAt ?? row.started_at),
    completedAt: toDate(row.completedAt ?? row.completed_at),
    createdAt: toDate(row.createdAt ?? row.created_at) ?? new Date(),
    updatedAt: toDate(row.updatedAt ?? row.updated_at) ?? new Date(),
  };
}

/** Notification types that a user may never disable. */
const MANDATORY_NOTIFICATION_TYPES = new Set([
  'auth.security',
  'system.maintenance',
  'billing.alert',
]);

/** How long a claim lease lives before the event becomes reclaimable. */
const LEASE_TTL_SECONDS = 300;

/** Maximum retry delay in seconds (1 hour). */
const MAX_RETRY_DELAY_SECONDS = 3600;

/** Every known notification type key, mandatory first then optional. */
const ALL_NOTIFICATION_TYPES = [
  'auth.security',
  'system.maintenance',
  'billing.alert',
  'request.status_changed',
  'request.assigned',
  'request.priority_changed',
  'work_order.assigned',
  'work_order.completion_submitted',
  'work_order.completion_verified',
  'work_order.completion_rejected',
  'sla.breach_warning',
  'sla.breached',
  'sla.escalated',
  'schedule.due',
  'schedule.occurrence_generated',
] as const;

function isMandatory(type: string): boolean {
  return MANDATORY_NOTIFICATION_TYPES.has(type);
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

    async getNotificationPreferences(args) {
      const rows = await db
        .select({
          notificationType: notificationPreferences.notificationType,
          enabled: notificationPreferences.enabled,
        })
        .from(notificationPreferences)
        .where(
          and(
            eq(notificationPreferences.organizationId, args.organizationId),
            eq(notificationPreferences.membershipId, args.membershipId),
          ),
        );
      const overrides = new Map<string, boolean>();
      for (const row of rows) {
        overrides.set(String(row.notificationType), Boolean(row.enabled));
      }
      return ALL_NOTIFICATION_TYPES.map((type) => {
        if (isMandatory(type)) return { notificationType: type, enabled: true };
        return { notificationType: type, enabled: overrides.get(type) ?? true };
      });
    },

    async updateNotificationPreferences(args) {
      for (const p of args.preferences) {
        // Mandatory types are always enabled: force on regardless of input.
        const enabled = isMandatory(p.notificationType) ? true : p.enabled;
        await db.execute(sql`
          INSERT INTO notification_preferences
            (id, organization_id, membership_id, notification_type, enabled, created_at, updated_at)
          VALUES
            (gen_random_uuid(), ${args.organizationId}, ${args.membershipId},
             ${p.notificationType}, ${enabled}, now(), now())
          ON CONFLICT (membership_id, notification_type) DO UPDATE SET
            enabled = EXCLUDED.enabled,
            updated_at = now()
        `);
      }
      return this.getNotificationPreferences({
        organizationId: args.organizationId,
        membershipId: args.membershipId,
      });
    },

    async createOutboxEvent(args) {
      const inserted = rowsOf(
        await db.execute(sql`
          INSERT INTO notification_outbox
            (id, organization_id, event_id, event_type, recipient_membership_id, payload,
             status, attempt_count, max_attempts, next_retry_at, created_at, updated_at)
          VALUES
            (gen_random_uuid(), ${args.organizationId}, ${args.eventId}, ${args.eventType},
             ${args.recipientMembershipId ?? null}, ${JSON.stringify(args.payload)}::jsonb,
             'pending', 0, 5, now(), now(), now())
          ON CONFLICT (event_id) DO NOTHING
          RETURNING *
        `),
      );
      if (inserted.length > 0) {
        return { result: 'created', event: outboxEventFromRow(inserted[0]!) };
      }
      const existing = rowsOf(
        await db.execute(sql`
          SELECT * FROM notification_outbox WHERE event_id = ${args.eventId} LIMIT 1
        `),
      );
      if (existing.length > 0) {
        return { result: 'duplicate', event: outboxEventFromRow(existing[0]!) };
      }
      throw new Error('create_outbox_event_failed');
    },

    async claimDueOutboxEvents(args) {
      const leaseToken = crypto.randomUUID();
      const rows = rowsOf(
        await db.execute(sql`
          WITH to_claim AS (
            SELECT n.id FROM notification_outbox n
            ${
              args.organizationId
                ? sql``
                : sql`JOIN organizations o ON o.id = n.organization_id AND o.status = 'active'`
            }
            WHERE (
                  n.status = 'pending'
                  OR (n.status = 'processing' AND n.lease_expires_at <= now())
                )
              AND n.next_retry_at <= now()
              ${args.organizationId ? sql`AND n.organization_id = ${args.organizationId}` : sql``}
            ORDER BY n.next_retry_at ASC
            LIMIT ${args.limit}
          )
          UPDATE notification_outbox
          SET status = 'processing',
              attempt_count = attempt_count + 1,
              claimed_at = now(),
              lease_token = ${leaseToken},
              lease_expires_at = now() + (${LEASE_TTL_SECONDS} * interval '1 second'),
              next_retry_at = now() + (
                    least(power(2, attempt_count + 1) * interval '30 seconds',
                          ${MAX_RETRY_DELAY_SECONDS} * interval '1 second')
                  ),
              updated_at = now()
          WHERE id IN (SELECT id FROM to_claim)
          RETURNING *
        `),
      );
      return rows.map(outboxEventFromRow);
    },

    async resolveOutboxEvent(args) {
      const rows = rowsOf(
        await db.execute(sql`
          UPDATE notification_outbox
          SET status = CASE
                WHEN ${args.outcome} = 'delivered' THEN 'delivered'
                WHEN attempt_count >= max_attempts THEN 'permanently_failed'
                ELSE 'failed'
              END,
              last_error = ${args.error ?? null},
              delivered_at = CASE WHEN ${args.outcome} = 'delivered' THEN now() ELSE delivered_at END,
              next_retry_at = CASE
                WHEN ${args.outcome} = 'delivered' THEN next_retry_at
                WHEN attempt_count >= max_attempts THEN next_retry_at
                ELSE now() + (
                      least(power(2, attempt_count + 1) * interval '30 seconds',
                            ${MAX_RETRY_DELAY_SECONDS} * interval '1 second')
                    )
              END,
              lease_token = null,
              lease_expires_at = null,
              claimed_at = null,
              updated_at = now()
          WHERE event_id = ${args.eventId}
            AND organization_id = ${args.organizationId}
            AND (lease_token IS NULL OR lease_token = ${args.leaseToken ?? null})
          RETURNING *
        `),
      );
      if (rows.length === 0) return { result: 'not_found' };
      return { result: 'updated' };
    },

    async createBackgroundJob(args) {
      const rows = rowsOf(
        await db.execute(sql`
          INSERT INTO background_jobs
            (id, job_type, organization_id, payload, status, attempt_count, max_attempts,
             next_run_at, created_at, updated_at)
          VALUES
            (gen_random_uuid(), ${args.jobType}, ${args.organizationId ?? null},
             ${JSON.stringify(args.payload)}::jsonb, 'pending', 0, 3, now(), now(), now())
          RETURNING *
        `),
      );
      const first = rows[0];
      if (!first) throw new Error('create_background_job_failed');
      return backgroundJobFromRow(first);
    },

    async claimDueBackgroundJobs(args) {
      const rows = rowsOf(
        await db.execute(sql`
          WITH to_claim AS (
            SELECT id FROM background_jobs
            WHERE status = 'pending'
              AND next_run_at <= now()
            ORDER BY next_run_at ASC
            LIMIT ${args.limit}
          )
          UPDATE background_jobs
          SET status = 'processing',
              attempt_count = attempt_count + 1,
              next_run_at = now() + ((attempt_count + 1) * interval '30 seconds'),
              started_at = now(),
              updated_at = now()
          WHERE id IN (SELECT id FROM to_claim)
          RETURNING *
        `),
      );
      return rows.map(backgroundJobFromRow);
    },

    async resolveBackgroundJob(args) {
      const rows = rowsOf(
        await db.execute(sql`
          UPDATE background_jobs
          SET status = CASE
                WHEN ${args.outcome} = 'completed' THEN 'completed'
                WHEN attempt_count >= max_attempts THEN 'failed'
                ELSE 'pending'
              END,
              last_error = ${args.error ?? null},
              completed_at = CASE WHEN ${args.outcome} = 'completed' THEN now() ELSE completed_at END,
              next_run_at = CASE
                WHEN ${args.outcome} = 'completed' THEN next_run_at
                WHEN attempt_count >= max_attempts THEN next_run_at
                ELSE now() + ((attempt_count + 1) * interval '30 seconds')
              END,
              updated_at = now()
          WHERE id = ${args.jobId}
          RETURNING *
        `),
      );
      if (rows.length === 0) return { result: 'not_found' };
      return { result: 'updated' };
    },

    async listBackgroundJobs(args) {
      const conditions = [];
      if (args.organizationId) {
        conditions.push(eq(backgroundJobs.organizationId, args.organizationId));
      }
      if (args.jobType) {
        conditions.push(eq(backgroundJobs.jobType, args.jobType));
      }
      if (args.status) {
        conditions.push(eq(backgroundJobs.status, args.status));
      }

      let cursorCreatedAt: Date | undefined;
      if (args.cursor) {
        const [cursorRow] = await db
          .select({ createdAt: backgroundJobs.createdAt })
          .from(backgroundJobs)
          .where(eq(backgroundJobs.id, args.cursor))
          .limit(1);
        if (cursorRow) cursorCreatedAt = cursorRow.createdAt;
      }
      if (cursorCreatedAt) {
        conditions.push(sql`background_jobs.created_at < ${cursorCreatedAt}`);
      }

      const where = conditions.length ? and(...conditions) : undefined;

      const base = db.select({ job: backgroundJobs }).from(backgroundJobs);
      const query = where
        ? base.where(where).orderBy(desc(backgroundJobs.createdAt)).limit(args.limit)
        : base.orderBy(desc(backgroundJobs.createdAt)).limit(args.limit);
      const rows = await query;

      const [totalRow] = await db.select({ value: count() }).from(backgroundJobs).where(where);
      const total = Number(totalRow?.value ?? 0);

      const items = rows.map((r) => backgroundJobFromRow(r.job));
      return { items, total };
    },
  };
}

/**
 * Phase 10: Outbox processor.
 *
 * Claims due outbox events in batches and attempts delivery via the supplied
 * `deliver` callback. Each event is resolved as delivered or failed (with
 * exponential backoff retries, then permanently_failed). The deliver callback
 * is responsible for idempotent delivery keyed by event_id, so redelivery
 * after a transient failure is safe. Organization-scoped processing is
 * supported by passing `organizationId`; omit it to process all orgs.
 */
export interface OutboxDeliver {
  (args: {
    eventType: string;
    payload: Record<string, unknown>;
    recipientMembershipId: string | null;
  }): Promise<void>;
}

export async function processOutbox(
  store: NotificationsStore,
  deliver: OutboxDeliver,
  options: { organizationId?: string | null; limitPerBatch?: number } = {},
): Promise<{ processed: number; delivered: number; failed: number }> {
  const limit = Math.max(1, Math.min(100, options.limitPerBatch ?? 25));
  let processed = 0;
  let delivered = 0;
  let failed = 0;
  while (true) {
    const claimed = await store.claimDueOutboxEvents({
      organizationId: options.organizationId ?? null,
      limit,
    });
    if (claimed.length === 0) {
      break;
    }
    processed += claimed.length;
    for (const event of claimed) {
      try {
        await deliver({
          eventType: event.eventType,
          payload: event.payload,
          recipientMembershipId: event.recipientMembershipId,
        });
        await store.resolveOutboxEvent({
          eventId: event.eventId,
          organizationId: event.organizationId,
          outcome: 'delivered',
          leaseToken: event.leaseToken ?? null,
        });
        delivered += 1;
      } catch (err) {
        await store.resolveOutboxEvent({
          eventId: event.eventId,
          organizationId: event.organizationId,
          outcome: 'failed',
          error: err instanceof Error ? err.message : String(err),
          leaseToken: event.leaseToken ?? null,
        });
        failed += 1;
      }
    }
  }
  return { processed, delivered, failed };
}
