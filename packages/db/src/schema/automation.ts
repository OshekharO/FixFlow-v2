import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { organizations, organizationMemberships } from './tenancy.js';
import { user } from './auth.js';

/**
 * Phase 7 automation engine tables (docs/DEVELOPMENT_ROADMAP.md Phase 7,
 * docs/DATABASE_DESIGN.md §13-14).
 *
 * automation_rules stores tenant-scoped, condition/action rules evaluated
 * against maintenance requests, work orders, and schedules. notifications
 * stores tenant-scoped in-app notifications addressed to a membership.
 * Both are soft-deleted via is_active / read_at rather than hard deletes.
 */

export const automationRules = pgTable(
  'automation_rules',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    trigger: text('trigger').notNull(),
    condition: jsonb('condition').notNull().default({}),
    actions: jsonb('actions').notNull().default([]),
    priority: integer('priority').notNull().default(100),
    isActive: boolean('is_active').notNull().default(true),
    version: integer('version').notNull().default(1),
    createdBy: uuid('created_by').references(() => user.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    index('automation_rules_org_trigger_idx').on(table.organizationId, table.trigger),
    index('automation_rules_org_is_active_idx').on(table.organizationId, table.isActive),
  ],
);

export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    recipientMembershipId: uuid('recipient_membership_id')
      .notNull()
      .references(() => organizationMemberships.id, { onDelete: 'cascade' }),
    type: text('type').notNull(),
    title: text('title').notNull(),
    body: text('body'),
    entityType: text('entity_type'),
    entityId: text('entity_id'),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('notifications_org_recipient_read_idx').on(
      table.organizationId,
      table.recipientMembershipId,
      table.readAt,
    ),
    index('notifications_org_created_idx').on(table.organizationId, table.createdAt),
  ],
);
