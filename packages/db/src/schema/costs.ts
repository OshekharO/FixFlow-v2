import {
  index,
  integer,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { organizations } from './tenancy.js';
import { organizationMemberships } from './tenancy.js';
import { workOrders } from './work-orders.js';

/**
 * Phase 8 maintenance cost recording (docs/IMPLEMENTATION_STATUS.md Phase 8).
 * Auditable per-work-order actual cost records. Cost analytics reports only
 * persisted amounts; missing cost information is reported as "unavailable",
 * never zeroed or estimated.
 *
 * Amounts use numeric(12,2) for decimal-safe monetary handling (no float
 * arithmetic). Currency is stored per-record because organizations are not
 * assumed to share one currency.
 *
 * Corrections insert a new versioned row rather than overwriting history.
 */

export const costCategoryEnum = pgEnum('cost_category', [
  'labor',
  'parts',
  'materials',
  'external_service',
  'other',
]);

export const workOrderCostEntries = pgTable(
  'work_order_cost_entries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    workOrderId: uuid('work_order_id')
      .notNull()
      .references(() => workOrders.id, { onDelete: 'cascade' }),
    category: costCategoryEnum('category').notNull(),
    amount: numeric('amount', { precision: 12, scale: 2 }).notNull(),
    currency: text('currency').notNull().default('USD'),
    description: text('description'),
    recordedByMembershipId: uuid('recorded_by_membership_id')
      .notNull()
      .references(() => organizationMemberships.id, { onDelete: 'restrict' }),
    recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow(),
    attachmentReference: text('attachment_reference'),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    index('work_order_cost_entries_org_work_order_idx').on(table.organizationId, table.workOrderId),
    index('work_order_cost_entries_org_category_idx').on(table.organizationId, table.category),
    index('work_order_cost_entries_org_recorded_at_idx').on(table.organizationId, table.recordedAt),
  ],
);

export type WorkOrderCostEntryRow = typeof workOrderCostEntries.$inferSelect;
export type NewWorkOrderCostEntryRow = typeof workOrderCostEntries.$inferInsert;
