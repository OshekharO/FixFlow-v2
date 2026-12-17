import { eq } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { organizationMemberships } from './tenancy.js';
import { organizations } from './tenancy.js';

/**
 * Phase 10: System Reliability, Notifications & Operational Hardening.
 *
 * notification_preferences: per-membership opt-in/out for each notification
 *   type. Mandatory types (auth/security/system) are always on and cannot
 *   be disabled by users.
 *
 * notification_outbox: reliable, idempotent notification delivery queue.
 *   event_id uniqueness prevents duplicate processing. Status + attempt
 *   counters bound retry; next_retry_at enables ordered batch processing.
 *   Designed for single-statement CTE writes alongside business mutations
 *   (ADR-0015) and for outbox processor claims.
 *
 * background_jobs: scheduled/background job execution history with atomic
 *   claim semantics for concurrency control across Cloudflare Worker
 *   isolates. status + next_run_at index enables bounded batch processing.
 *   last_error is sanitized (no secrets/PII).
 */

export const notificationPreferences = pgTable(
  'notification_preferences',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    membershipId: uuid('membership_id')
      .notNull()
      .references(() => organizationMemberships.id, { onDelete: 'cascade' }),
    notificationType: text('notification_type').notNull(),
    enabled: boolean('enabled').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex('notification_preferences_membership_type_unique').on(
      table.membershipId,
      table.notificationType,
    ),
    index('notification_preferences_org_membership_idx').on(
      table.organizationId,
      table.membershipId,
    ),
  ],
);

export const notificationOutbox = pgTable(
  'notification_outbox',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    eventId: text('event_id').notNull().unique(),
    eventType: text('event_type').notNull(),
    recipientMembershipId: uuid('recipient_membership_id').references(
      () => organizationMemberships.id,
      { onDelete: 'set null' },
    ),
    payload: jsonb('payload').notNull().default({}),
    status: text('status')
      .notNull()
      .default('pending')
      .$type<'pending' | 'processing' | 'delivered' | 'failed' | 'permanently_failed'>(),
    attemptCount: integer('attempt_count').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(5),
    nextRetryAt: timestamp('next_retry_at', { withTimezone: true }).notNull().defaultNow(),
    lastError: text('last_error'),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    claimedAt: timestamp('claimed_at', { withTimezone: true }),
    leaseToken: text('lease_token'),
    leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    index('notification_outbox_status_next_retry_idx').on(table.status, table.nextRetryAt),
    index('notification_outbox_org_status_idx').on(table.organizationId, table.status),
    index('notification_outbox_event_id_idx').on(table.eventId),
    index('notification_outbox_lease_expires_idx')
      .on(table.leaseExpiresAt)
      .where(eq(table.status, 'processing')),
  ],
);

export const backgroundJobs = pgTable(
  'background_jobs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    jobType: text('job_type').notNull(),
    organizationId: uuid('organization_id').references(() => organizations.id, {
      onDelete: 'set null',
    }),
    status: text('status')
      .notNull()
      .default('pending')
      .$type<'pending' | 'processing' | 'completed' | 'failed'>(),
    payload: jsonb('payload').notNull().default({}),
    attemptCount: integer('attempt_count').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(3),
    nextRunAt: timestamp('next_run_at', { withTimezone: true }).notNull().defaultNow(),
    lastError: text('last_error'),
    startedAt: timestamp('started_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    index('background_jobs_status_next_run_idx').on(table.status, table.nextRunAt),
    index('background_jobs_type_status_idx').on(table.jobType, table.status),
    index('background_jobs_org_status_idx').on(table.organizationId, table.status),
  ],
);

export type NotificationPreferenceRow = typeof notificationPreferences.$inferSelect;
export type NewNotificationPreferenceRow = typeof notificationPreferences.$inferInsert;

export type NotificationOutboxRow = typeof notificationOutbox.$inferSelect;
export type NewNotificationOutboxRow = typeof notificationOutbox.$inferInsert;

export type BackgroundJobRow = typeof backgroundJobs.$inferSelect;
export type NewBackgroundJobRow = typeof backgroundJobs.$inferInsert;
