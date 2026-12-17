import { index, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { organizationMemberships } from './tenancy.js';
import { organizations } from './tenancy.js';

/**
 * Phase 9: Organization invitations.
 *
 * Secure, single-use, expiring invitation records bound to an organization
 * and a role. Only the token *hash* is stored; the plaintext token is
 * delivered out-of-band (email) and validated at acceptance time.
 *
 * Email delivery is intentionally not implemented in Phase 9 — pending
 * invitations can be created, listed, and revoked, but acceptance requires
 * a configured email provider (documented as unavailable until then).
 */

export const organizationInvitations = pgTable(
  'organization_invitations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    tokenHash: text('token_hash').notNull(),
    role: text('role').notNull(),
    status: text('status').notNull().default('pending'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdByMembershipId: uuid('created_by_membership_id')
      .notNull()
      .references(() => organizationMemberships.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    usedAt: timestamp('used_at', { withTimezone: true }),
  },
  (table) => [
    index('organization_invitations_org_status_idx').on(table.organizationId, table.status),
    index('organization_invitations_token_hash_idx').on(table.tokenHash),
    uniqueIndex('organization_invitations_org_email_pending_unique').on(
      table.organizationId,
      table.email,
    ),
  ],
);

export type OrganizationInvitationRow = typeof organizationInvitations.$inferSelect;
export type NewOrganizationInvitationRow = typeof organizationInvitations.$inferInsert;
