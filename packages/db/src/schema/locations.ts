import {
  boolean,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { organizations } from './tenancy.js';

/**
 * Phase 6 location tables (docs/DATABASE_DESIGN.md §8, docs/PHASE_6_DOMAIN_DESIGN.md).
 * Self-referencing hierarchy per organization. parent_id must reference a
 * location in the same organization (enforced by application logic).
 * Delete: RESTRICT if children exist; deactivate (is_active = false)
 * instead of hard delete.
 *
 * The partial unique index UNIQUE(organization_id, code) WHERE code IS NOT NULL
 * is created in the migration SQL (drizzle-orm table builder does not express
 * partial indexes directly).
 *
 * parent_id foreign key to locations(id) is defined in migration 0004 SQL
 * (self-referencing FK cannot be expressed in Drizzle schema without
 * circular type inference issues).
 */

export const locationTypeEnum = pgEnum('location_type', [
  'organization',
  'building',
  'floor',
  'department',
  'room',
  'area',
]);

export const locations = pgTable(
  'locations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    parentId: uuid('parent_id'),
    type: locationTypeEnum('type').notNull(),
    name: text('name').notNull(),
    code: text('code'),
    description: text('description'),
    isActive: boolean('is_active').notNull().default(true),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex('locations_org_code_unique').on(table.organizationId, table.code),
    index('locations_org_parent_idx').on(table.organizationId, table.parentId),
    index('locations_org_type_idx').on(table.organizationId, table.type),
    index('locations_org_is_active_idx').on(table.organizationId, table.isActive),
  ],
);

export type LocationRow = typeof locations.$inferSelect;
export type NewLocationRow = typeof locations.$inferInsert;
