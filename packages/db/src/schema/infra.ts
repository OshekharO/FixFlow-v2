import { pgTable, text, timestamp } from 'drizzle-orm/pg-core';

/**
 * Phase 1 infrastructure-only table.
 * Proves the Drizzle migration chain end-to-end. Business tables
 * (docs/DATABASE_DESIGN.md) arrive starting Phase 2.
 */
export const appMeta = pgTable('app_meta', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export type AppMetaRow = typeof appMeta.$inferSelect;
export type NewAppMetaRow = typeof appMeta.$inferInsert;
