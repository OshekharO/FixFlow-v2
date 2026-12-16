import {
  boolean,
  index,
  integer,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { locations } from './locations.js';
import { organizations } from './tenancy.js';

/**
 * Phase 6 asset tables (docs/DATABASE_DESIGN.md §9-10, docs/PHASE_6_DOMAIN_DESIGN.md).
 * Asset categories and assets per organization. Asset tags are unique per
 * organization. Status lifecycle: active → out_of_service → retired
 * (terminal).
 */

export const assetStatusEnum = pgEnum('asset_status', ['active', 'out_of_service', 'retired']);

export const assetCategories = pgTable(
  'asset_categories',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description'),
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
    index('asset_categories_org_name_idx').on(table.organizationId, table.name),
    index('asset_categories_org_is_active_idx').on(table.organizationId, table.isActive),
  ],
);

export const assets = pgTable(
  'assets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    categoryId: uuid('category_id').references(() => assetCategories.id, {
      onDelete: 'set null',
    }),
    locationId: uuid('location_id').references(() => locations.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    assetTag: text('asset_tag').notNull(),
    serialNumber: text('serial_number'),
    manufacturer: text('manufacturer'),
    model: text('model'),
    purchaseDate: timestamp('purchase_date', { withTimezone: true }),
    purchaseCost: numeric('purchase_cost'),
    warrantyExpiresAt: timestamp('warranty_expires_at', { withTimezone: true }),
    status: assetStatusEnum('status').notNull().default('active'),
    notes: text('notes'),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex('assets_org_tag_unique').on(table.organizationId, table.assetTag),
    index('assets_org_category_idx').on(table.organizationId, table.categoryId),
    index('assets_org_location_idx').on(table.organizationId, table.locationId),
    index('assets_org_status_idx').on(table.organizationId, table.status),
  ],
);

export type AssetCategoryRow = typeof assetCategories.$inferSelect;
export type NewAssetCategoryRow = typeof assetCategories.$inferInsert;
export type AssetRow = typeof assets.$inferSelect;
export type NewAssetRow = typeof assets.$inferInsert;
