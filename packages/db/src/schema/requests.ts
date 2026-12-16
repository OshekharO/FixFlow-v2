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
import { organizations, organizationMemberships } from './tenancy.js';
import { slaPolicies } from './preventive-maintenance.js';

/**
 * Phase 4 maintenance-request tables (docs/MAINTENANCE_REQUESTS.md).
 * Enum values mirror packages/shared (single source of truth). Activity
 * history reuses audit_logs (ADR-0017); there is no status-history table.
 */

export const requestPriorityEnum = pgEnum('request_priority', [
  'low',
  'medium',
  'high',
  'critical',
]);

export const requestStatusEnum = pgEnum('request_status', [
  'draft',
  'submitted',
  'under_review',
  'approved',
  'rejected',
  'cancelled',
  'work_order_created',
  'in_progress',
  'completed_pending_verification',
  'verified_closed',
]);

export const requestCategoryEnum = pgEnum('request_category', [
  'general',
  'plumbing',
  'electrical',
  'hvac',
  'appliance',
  'building',
  'cleaning',
  'safety',
  'grounds',
  'other',
]);

export const commentVisibilityEnum = pgEnum('comment_visibility', ['public', 'internal']);

export const maintenanceRequests = pgTable(
  'maintenance_requests',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    number: text('number').notNull(),
    requesterMembershipId: uuid('requester_membership_id')
      .notNull()
      .references(() => organizationMemberships.id, { onDelete: 'restrict' }),
    assigneeMembershipId: uuid('assignee_membership_id').references(
      () => organizationMemberships.id,
      { onDelete: 'set null' },
    ),
    category: requestCategoryEnum('category').notNull(),
    locationId: uuid('location_id').references(() => locations.id, { onDelete: 'set null' }),
    assetId: uuid('asset_id').references(() => assets.id, { onDelete: 'set null' }),
    title: text('title').notNull(),
    description: text('description').notNull(),
    priority: requestPriorityEnum('priority').notNull().default('medium'),
    status: requestStatusEnum('status').notNull().default('submitted'),
    version: integer('version').notNull().default(1),
    slaPolicyId: uuid('sla_policy_id').references(() => slaPolicies.id, {
      onDelete: 'set null',
    }),
    slaDueAt: timestamp('sla_due_at', { withTimezone: true }),
    slaState: text('sla_state').notNull().default('on_track'),
    firstResponseAt: timestamp('first_response_at', { withTimezone: true }),
    prioritySource: text('priority_source'),
    requestedDueAt: timestamp('requested_due_at', { withTimezone: true }),
    source: text('source'),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex('maintenance_requests_org_number_unique').on(table.organizationId, table.number),
    index('maintenance_requests_org_status_created_idx').on(
      table.organizationId,
      table.status,
      table.createdAt,
    ),
    index('maintenance_requests_org_requester_idx').on(
      table.organizationId,
      table.requesterMembershipId,
    ),
    index('maintenance_requests_org_assignee_idx').on(
      table.organizationId,
      table.assigneeMembershipId,
    ),
    index('maintenance_requests_org_location_idx').on(table.organizationId, table.locationId),
    index('maintenance_requests_org_asset_idx').on(table.organizationId, table.assetId),
    index('maintenance_requests_org_sla_state_idx').on(table.organizationId, table.slaState),
  ],
);

export const maintenanceRequestComments = pgTable(
  'maintenance_request_comments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    requestId: uuid('request_id')
      .notNull()
      .references(() => maintenanceRequests.id, { onDelete: 'cascade' }),
    authorMembershipId: uuid('author_membership_id')
      .notNull()
      .references(() => organizationMemberships.id, { onDelete: 'restrict' }),
    visibility: commentVisibilityEnum('visibility').notNull().default('public'),
    body: text('body').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('maintenance_request_comments_org_request_created_idx').on(
      table.organizationId,
      table.requestId,
      table.createdAt,
    ),
  ],
);

/** Per-organization REQ sequence allocator (atomic upsert, ADR-0017). */
export const organizationRequestCounters = pgTable('organization_request_counters', {
  organizationId: uuid('organization_id')
    .primaryKey()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  nextSequence: integer('next_sequence').notNull().default(0),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export type MaintenanceRequestRow = typeof maintenanceRequests.$inferSelect;
export type MaintenanceRequestCommentRow = typeof maintenanceRequestComments.$inferSelect;
export type OrganizationRequestCounterRow = typeof organizationRequestCounters.$inferSelect;
