import {
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { assets } from './assets.js';
import { locations } from './locations.js';
import { maintenanceSchedules } from './preventive-maintenance.js';
import { organizations, organizationMemberships } from './tenancy.js';
import {
  commentVisibilityEnum,
  maintenanceRequests,
  requestCategoryEnum,
  requestPriorityEnum,
} from './requests.js';

/**
 * Phase 5 work-order tables (docs/WORK_ORDERS.md, ADR-0018).
 * One work order per source request (`UNIQUE(organization_id,
 * request_id)`); category/priority reuse the Phase 4 PG enums.
 * Activity history reuses audit_logs with entity_type='work_order'.
 */

export const workOrderStatusEnum = pgEnum('work_order_status', [
  'open',
  'assigned',
  'in_progress',
  'on_hold',
  'completed_pending_verification',
  'verified_closed',
  'cancelled',
]);

export const workOrderReviewOutcomeEnum = pgEnum('work_order_review_outcome', [
  'verified',
  'rejected',
]);

export const workOrders = pgTable(
  'work_orders',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    number: text('number').notNull(),
    requestId: uuid('request_id')
      .notNull()
      .references(() => maintenanceRequests.id, { onDelete: 'restrict' }),
    assetId: uuid('asset_id').references(() => assets.id, {
      onDelete: 'set null',
    }),
    locationId: uuid('location_id').references(() => locations.id, {
      onDelete: 'set null',
    }),
    maintenanceScheduleId: uuid('maintenance_schedule_id').references(
      () => maintenanceSchedules.id,
      { onDelete: 'set null' },
    ),
    source: text('source'),
    requesterMembershipId: uuid('requester_membership_id')
      .notNull()
      .references(() => organizationMemberships.id, { onDelete: 'restrict' }),
    assigneeMembershipId: uuid('assignee_membership_id').references(
      () => organizationMemberships.id,
      { onDelete: 'set null' },
    ),
    createdByMembershipId: uuid('created_by_membership_id')
      .notNull()
      .references(() => organizationMemberships.id, { onDelete: 'restrict' }),
    title: text('title').notNull(),
    description: text('description').notNull(),
    category: requestCategoryEnum('category').notNull(),
    priority: requestPriorityEnum('priority').notNull().default('medium'),
    status: workOrderStatusEnum('status').notNull().default('open'),
    version: integer('version').notNull().default(1),
    dueDate: timestamp('due_date', { withTimezone: true }),
    slaDueAt: timestamp('sla_due_at', { withTimezone: true }),
    slaState: text('sla_state').notNull().default('on_track'),
    startedAt: timestamp('started_at', { withTimezone: true }),
    completionSubmittedAt: timestamp('completion_submitted_at', { withTimezone: true }),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex('work_orders_org_number_unique').on(table.organizationId, table.number),
    uniqueIndex('work_orders_org_request_unique').on(table.organizationId, table.requestId),
    index('work_orders_org_status_created_idx').on(
      table.organizationId,
      table.status,
      table.createdAt,
    ),
    index('work_orders_org_assignee_idx').on(table.organizationId, table.assigneeMembershipId),
    index('work_orders_org_requester_idx').on(table.organizationId, table.requesterMembershipId),
    index('work_orders_org_asset_idx').on(table.organizationId, table.assetId),
    index('work_orders_org_location_idx').on(table.organizationId, table.locationId),
    index('work_orders_org_maintenance_schedule_idx').on(
      table.organizationId,
      table.maintenanceScheduleId,
    ),
    index('work_orders_org_source_idx').on(table.organizationId, table.source),
    index('work_orders_org_sla_state_idx').on(table.organizationId, table.slaState),
  ],
);

/**
 * Append-only completion submissions. A rejection records its outcome
 * and reason on the submission row (evidence preserved); a
 * resubmission inserts a new row instead of overwriting.
 */
export const workOrderCompletions = pgTable(
  'work_order_completions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    workOrderId: uuid('work_order_id')
      .notNull()
      .references(() => workOrders.id, { onDelete: 'cascade' }),
    submittedByMembershipId: uuid('submitted_by_membership_id')
      .notNull()
      .references(() => organizationMemberships.id, { onDelete: 'restrict' }),
    summary: text('summary').notNull(),
    submittedAt: timestamp('submitted_at', { withTimezone: true }).notNull().defaultNow(),
    reviewedByMembershipId: uuid('reviewed_by_membership_id').references(
      () => organizationMemberships.id,
      { onDelete: 'set null' },
    ),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    reviewOutcome: workOrderReviewOutcomeEnum('review_outcome'),
    rejectionReason: text('rejection_reason'),
  },
  (table) => [
    index('work_order_completions_org_wo_submitted_idx').on(
      table.organizationId,
      table.workOrderId,
      table.submittedAt,
    ),
  ],
);

export const workOrderComments = pgTable(
  'work_order_comments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    workOrderId: uuid('work_order_id')
      .notNull()
      .references(() => workOrders.id, { onDelete: 'cascade' }),
    authorMembershipId: uuid('author_membership_id')
      .notNull()
      .references(() => organizationMemberships.id, { onDelete: 'restrict' }),
    visibility: commentVisibilityEnum('visibility').notNull().default('public'),
    body: text('body').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('work_order_comments_org_wo_created_idx').on(
      table.organizationId,
      table.workOrderId,
      table.createdAt,
    ),
  ],
);

/** Per-organization WO sequence allocator (atomic upsert, ADR-0018). */
export const organizationWorkOrderCounters = pgTable('organization_work_order_counters', {
  organizationId: uuid('organization_id')
    .primaryKey()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  nextSequence: integer('next_sequence').notNull().default(0),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export type WorkOrderRow = typeof workOrders.$inferSelect;
export type WorkOrderCompletionRow = typeof workOrderCompletions.$inferSelect;
export type WorkOrderCommentRow = typeof workOrderComments.$inferSelect;
export type OrganizationWorkOrderCounterRow = typeof organizationWorkOrderCounters.$inferSelect;
