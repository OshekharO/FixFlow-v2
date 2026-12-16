import {
  boolean,
  index,
  integer,
  numeric,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { assets } from './assets.js';
import { organizations } from './tenancy.js';

/**
 * Phase 6 preventive maintenance tables (docs/DATABASE_DESIGN.md §11-12, §24,
 * docs/PHASE_6_DOMAIN_DESIGN.md).
 *
 * maintenance_categories and sla_policies support preventive maintenance
 * plans. maintenance_schedules defines a recurring maintenance cadence for
 * an asset; occurrence generation creates work orders (Phase 6 manual,
 * Phase 7 cron).
 */

export const maintenanceCategories = pgTable(
  'maintenance_categories',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description'),
    defaultPriority: text('default_priority'),
    slaPolicyId: uuid('sla_policy_id'),
    isActive: boolean('is_active').notNull().default(true),
    sortOrder: integer('sort_order').notNull().default(0),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    index('maintenance_categories_org_name_idx').on(table.organizationId, table.name),
    index('maintenance_categories_org_is_active_idx').on(table.organizationId, table.isActive),
  ],
);

export const slaPolicies = pgTable(
  'sla_policies',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    priority: text('priority'),
    categoryId: uuid('category_id').references(() => maintenanceCategories.id, {
      onDelete: 'set null',
    }),
    responseHours: numeric('response_hours'),
    resolutionHours: numeric('resolution_hours'),
    escalationHours: numeric('escalation_hours'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    index('sla_policies_org_name_idx').on(table.organizationId, table.name),
    index('sla_policies_org_is_active_idx').on(table.organizationId, table.isActive),
  ],
);

export const maintenanceSchedules = pgTable(
  'maintenance_schedules',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    assetId: uuid('asset_id')
      .notNull()
      .references(() => assets.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    cadence: text('cadence').notNull(),
    intervalDays: integer('interval_days'),
    nextDueAt: timestamp('next_due_at', { withTimezone: true }).notNull(),
    lastGeneratedAt: timestamp('last_generated_at', { withTimezone: true }),
    categoryId: uuid('category_id').references(() => maintenanceCategories.id, {
      onDelete: 'set null',
    }),
    slaPolicyId: uuid('sla_policy_id').references(() => slaPolicies.id, { onDelete: 'set null' }),
    isActive: boolean('is_active').notNull().default(true),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    index('maintenance_schedules_org_asset_idx').on(table.organizationId, table.assetId),
    index('maintenance_schedules_org_next_due_idx').on(table.organizationId, table.nextDueAt),
    index('maintenance_schedules_org_is_active_idx').on(table.organizationId, table.isActive),
  ],
);

export type MaintenanceCategoryRow = typeof maintenanceCategories.$inferSelect;
export type NewMaintenanceCategoryRow = typeof maintenanceCategories.$inferInsert;
export type SlaPolicyRow = typeof slaPolicies.$inferSelect;
export type NewSlaPolicyRow = typeof slaPolicies.$inferInsert;
export type MaintenanceScheduleRow = typeof maintenanceSchedules.$inferSelect;
export type NewMaintenanceScheduleRow = typeof maintenanceSchedules.$inferInsert;
