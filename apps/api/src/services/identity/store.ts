import { and, count, desc, eq } from 'drizzle-orm';
import { sql } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import type { FixFlowDb } from '@fixflow/db';
import {
  auditLogs,
  organizationInvitations,
  organizationMemberships,
  organizationSettings,
  organizations,
  user,
} from '@fixflow/db';
import type { OrganizationRole } from '@fixflow/shared';

/**
 * Identity persistence port (organizations, memberships, audit).
 * Production implementation talks to Neon via Drizzle. Multi-table writes
 * are SINGLE SQL STATEMENTS with data-modifying CTEs (ADR-0015): Postgres
 * executes one statement atomically, which is the rollback guarantee the
 * neon-http driver can honestly provide (no interactive transactions).
 */

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  emailVerified: boolean;
  platformRole: string;
  deactivatedAt: Date | null;
}

export interface OrganizationView {
  id: string;
  name: string;
  slug: string;
  status: string;
  suspendedAt: Date | null;
  suspensionReason: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface MembershipView {
  id: string;
  organizationId: string;
  userId: string;
  role: OrganizationRole;
  status: string;
  email?: string;
  name?: string;
  joinedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface MembershipWithOrganization {
  membership: MembershipView;
  organization: OrganizationView;
}

export interface OrganizationSettingsView {
  id: string;
  organizationId: string;
  timezone: string;
  currency: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface OrganizationInvitationView {
  id: string;
  organizationId: string;
  email: string;
  role: string;
  status: string;
  expiresAt: Date;
  createdByMembershipId: string;
  createdAt: Date;
  usedAt: Date | null;
}

export interface AuditEntryInput {
  actorUserId?: string | null;
  organizationId?: string | null;
  actorMembershipId?: string | null;
  action: string;
  entityType?: string | null;
  entityId?: string | null;
  metadata?: Record<string, unknown>;
  ipAddress?: string | null;
}

export interface AuditLogView {
  id: string;
  organizationId: string | null;
  actorUserId: string | null;
  action: string;
  entityType: string | null;
  entityId: string | null;
  metadata: Record<string, unknown>;
  createdAt: Date;
}

export type MemberMutationResult = 'updated' | 'not_found' | 'last_owner_protected';

export interface IdentityStore {
  getUserProfile(userId: string): Promise<UserProfile | null>;
  getOrganizationById(organizationId: string): Promise<OrganizationView | null>;
  listOrganizations(): Promise<OrganizationView[]>;
  getOrganizationSettings(organizationId: string): Promise<OrganizationSettingsView | null>;
  updateOrganizationSettings(args: {
    organizationId: string;
    timezone?: string;
    currency?: string;
    actorUserId: string;
    actorMembershipId: string | null;
    ipAddress?: string | null;
  }): Promise<boolean>;
  getMembership(organizationId: string, userId: string): Promise<MembershipView | null>;
  listMembershipsForUser(userId: string): Promise<MembershipWithOrganization[]>;
  slugExists(slug: string): Promise<boolean>;
  createOrganizationWithOwner(args: {
    organizationId: string;
    name: string;
    slug: string;
    userId: string;
    ipAddress?: string | null;
  }): Promise<MembershipWithOrganization>;
  listMembers(organizationId: string): Promise<MembershipView[]>;
  updateOrganization(args: {
    organizationId: string;
    name: string;
    actorUserId: string;
    actorMembershipId: string | null;
    ipAddress?: string | null;
  }): Promise<boolean>;
  suspendOrganization(args: {
    organizationId: string;
    reason: string | null;
    actorUserId: string;
    actorMembershipId: string | null;
    ipAddress?: string | null;
  }): Promise<boolean>;
  reactivateOrganization(args: {
    organizationId: string;
    actorUserId: string;
    actorMembershipId: string | null;
    ipAddress?: string | null;
  }): Promise<boolean>;
  getMembershipById(organizationId: string, membershipId: string): Promise<MembershipView | null>;
  updateMemberRole(args: {
    organizationId: string;
    membershipId: string;
    role: OrganizationRole;
    actorUserId: string;
    actorMembershipId: string | null;
    ipAddress?: string | null;
  }): Promise<MemberMutationResult>;
  setMembershipStatus(args: {
    organizationId: string;
    membershipId: string;
    status: 'active' | 'suspended';
    actorUserId: string;
    actorMembershipId: string | null;
    ipAddress?: string | null;
  }): Promise<MemberMutationResult>;
  listInvitations(organizationId: string): Promise<OrganizationInvitationView[]>;
  getInvitationById(invitationId: string): Promise<OrganizationInvitationView | null>;
  createInvitation(args: {
    organizationId: string;
    email: string;
    role: string;
    expiresAt: Date;
    createdByMembershipId: string;
    ipAddress?: string | null;
  }): Promise<OrganizationInvitationView>;
  revokeInvitation(args: {
    organizationId: string;
    invitationId: string;
    actorUserId: string;
    actorMembershipId: string | null;
    ipAddress?: string | null;
  }): Promise<boolean>;
  getInvitationByToken(tokenHash: string): Promise<OrganizationInvitationView | null>;
  acceptInvitation(args: {
    organizationId: string;
    invitationId: string;
    userId: string;
    actorUserId: string;
    ipAddress?: string | null;
  }): Promise<boolean>;
  appendAudit(entry: AuditEntryInput): Promise<void>;
  listAuditLogs(
    organizationId: string,
    page: { limit: number; offset: number },
  ): Promise<{ rows: AuditLogView[]; total: number }>;
  listAllAuditLogs(page: { limit: number; offset: number }): Promise<{
    rows: AuditLogView[];
    total: number;
  }>;
}

function rowsOf(result: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(result)) return result as Array<Record<string, unknown>>;
  const rows = (result as { rows?: unknown })?.rows;
  return Array.isArray(rows) ? (rows as Array<Record<string, unknown>>) : [];
}

function toOrganizationView(row: typeof organizations.$inferSelect): OrganizationView {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    status: row.status,
    suspendedAt: row.suspendedAt ?? null,
    suspensionReason: row.suspensionReason ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toMembershipView(
  row: typeof organizationMemberships.$inferSelect,
  email?: string,
  name?: string,
): MembershipView {
  return {
    id: row.id,
    organizationId: row.organizationId,
    userId: row.userId,
    role: row.role,
    status: row.status,
    ...(email !== undefined ? { email } : {}),
    ...(name !== undefined ? { name } : {}),
    joinedAt: row.joinedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * SQL text for the atomic organization bootstrap. Exported so the PGlite
 * integration test can execute the identical statement shape.
 * One statement => org + owner membership + settings + audit commit or
 * roll back together (statement-level atomicity in Postgres).
 */
export const CREATE_ORG_WITH_OWNER_SQL = `
WITH org AS (
  INSERT INTO organizations (id, name, slug, status, created_at, updated_at)
  VALUES ($1, $2, $3, 'active', now(), now())
  RETURNING id, name, slug, status, created_at, updated_at
),
membership AS (
  INSERT INTO organization_memberships
    (id, organization_id, user_id, role, status, joined_at, created_at, updated_at)
  SELECT gen_random_uuid(), org.id, $4, 'org_admin', 'active', now(), now(), now()
  FROM org
  RETURNING id, organization_id, user_id, role, status, joined_at, created_at, updated_at
),
settings AS (
  INSERT INTO organization_settings (id, organization_id, timezone, created_at, updated_at)
  SELECT gen_random_uuid(), org.id, 'UTC', now(), now() FROM org
  RETURNING id
),
audit AS (
  INSERT INTO audit_logs
    (id, organization_id, actor_user_id, actor_membership_id, action, entity_type, entity_id, metadata, ip_address, created_at)
  SELECT gen_random_uuid(), membership.organization_id, $4, membership.id,
         'organization.created', 'organization', org.id::text,
         '{"role":"org_admin"}'::jsonb, $5, now()
  FROM org, membership
  RETURNING id
)
SELECT
  org.id AS org_id, org.name AS org_name, org.slug AS org_slug,
  org.status AS org_status, org.created_at AS org_created_at, org.updated_at AS org_updated_at,
  membership.id AS membership_id, membership.organization_id AS membership_organization_id,
  membership.user_id AS membership_user_id, membership.role AS membership_role,
  membership.status AS membership_status, membership.joined_at AS membership_joined_at,
  membership.created_at AS membership_created_at, membership.updated_at AS membership_updated_at
FROM org, membership
`;

export function createDrizzleIdentityStore(db: FixFlowDb): IdentityStore {
  return {
    async getUserProfile(userId) {
      const [row] = await db.select().from(user).where(eq(user.id, userId)).limit(1);
      if (!row) return null;
      return {
        id: row.id,
        email: row.email,
        name: row.name,
        emailVerified: row.emailVerified,
        platformRole: row.platformRole,
        deactivatedAt: row.deactivatedAt,
      };
    },

    async getOrganizationById(organizationId) {
      const [row] = await db
        .select()
        .from(organizations)
        .where(eq(organizations.id, organizationId))
        .limit(1);
      return row ? toOrganizationView(row) : null;
    },

    async getMembership(organizationId, userId) {
      const [row] = await db
        .select()
        .from(organizationMemberships)
        .where(
          and(
            eq(organizationMemberships.organizationId, organizationId),
            eq(organizationMemberships.userId, userId),
          ),
        )
        .limit(1);
      return row ? toMembershipView(row) : null;
    },

    async listMembershipsForUser(userId) {
      const rows = await db
        .select({ membership: organizationMemberships, organization: organizations })
        .from(organizationMemberships)
        .innerJoin(organizations, eq(organizationMemberships.organizationId, organizations.id))
        .where(eq(organizationMemberships.userId, userId))
        .orderBy(organizations.name);
      return rows.map((r) => ({
        membership: toMembershipView(r.membership),
        organization: toOrganizationView(r.organization),
      }));
    },

    async slugExists(slug) {
      const [row] = await db
        .select({ id: organizations.id })
        .from(organizations)
        .where(eq(organizations.slug, slug))
        .limit(1);
      return Boolean(row);
    },

    async createOrganizationWithOwner(args) {
      const rows = rowsOf(
        await db.execute(sql`
          WITH org AS (
            INSERT INTO organizations (id, name, slug, status, created_at, updated_at)
            VALUES (${args.organizationId}, ${args.name}, ${args.slug}, 'active', now(), now())
            RETURNING id, name, slug, status, suspended_at, suspension_reason, created_at, updated_at
          ),
          membership AS (
            INSERT INTO organization_memberships
              (id, organization_id, user_id, role, status, joined_at, created_at, updated_at)
            SELECT gen_random_uuid(), org.id, ${args.userId}, 'org_admin', 'active', now(), now(), now()
            FROM org
            RETURNING id, organization_id, user_id, role, status, joined_at, created_at, updated_at
          ),
          settings AS (
            INSERT INTO organization_settings (id, organization_id, timezone, created_at, updated_at)
            SELECT gen_random_uuid(), org.id, 'UTC', now(), now() FROM org
            RETURNING id
          ),
          audit AS (
            INSERT INTO audit_logs
              (id, organization_id, actor_user_id, actor_membership_id, action, entity_type, entity_id, metadata, ip_address, created_at)
            SELECT gen_random_uuid(), membership.organization_id, ${args.userId}, membership.id,
                   'organization.created', 'organization', org.id::text,
                   ${JSON.stringify({ role: 'org_admin' })}::jsonb, ${args.ipAddress ?? null}, now()
            FROM org, membership
            RETURNING id
          )
          SELECT
            org.id AS org_id, org.name AS org_name, org.slug AS org_slug,
            org.status AS org_status, org.suspended_at AS org_suspended_at,
            org.suspension_reason AS org_suspension_reason,
            org.created_at AS org_created_at, org.updated_at AS org_updated_at,
            membership.id AS membership_id, membership.organization_id AS membership_organization_id,
            membership.user_id AS membership_user_id, membership.role AS membership_role,
            membership.status AS membership_status, membership.joined_at AS membership_joined_at,
            membership.created_at AS membership_created_at, membership.updated_at AS membership_updated_at
          FROM org, membership
        `),
      );
      const first = rows[0];
      if (!first) throw new Error('create_org_failed');
      const organization: OrganizationView = {
        id: String(first.org_id),
        name: String(first.org_name),
        slug: String(first.org_slug),
        status: String(first.org_status),
        suspendedAt: first.org_suspended_at ? new Date(String(first.org_suspended_at)) : null,
        suspensionReason: first.org_suspension_reason ? String(first.org_suspension_reason) : null,
        createdAt: new Date(String(first.org_created_at)),
        updatedAt: new Date(String(first.org_updated_at)),
      };
      const membership: MembershipView = {
        id: String(first.membership_id),
        organizationId: String(first.membership_organization_id),
        userId: String(first.membership_user_id),
        role: String(first.membership_role) as OrganizationRole,
        status: String(first.membership_status),
        joinedAt: first.membership_joined_at ? new Date(String(first.membership_joined_at)) : null,
        createdAt: new Date(String(first.membership_created_at)),
        updatedAt: new Date(String(first.membership_updated_at)),
      };
      return { membership, organization };
    },

    async listMembers(organizationId) {
      const rows = await db
        .select({ membership: organizationMemberships, email: user.email, name: user.name })
        .from(organizationMemberships)
        .innerJoin(user, eq(organizationMemberships.userId, user.id))
        .where(eq(organizationMemberships.organizationId, organizationId))
        .orderBy(organizationMemberships.createdAt);
      return rows.map((r) => toMembershipView(r.membership, r.email, r.name));
    },

    async updateOrganization(args) {
      const rows = rowsOf(
        await db.execute(sql`
          WITH updated AS (
            UPDATE organizations SET name = ${args.name}, updated_at = now()
            WHERE id = ${args.organizationId}
            RETURNING id
          ),
          audit AS (
            INSERT INTO audit_logs
              (id, organization_id, actor_user_id, actor_membership_id, action, entity_type, entity_id, metadata, ip_address, created_at)
            SELECT gen_random_uuid(), ${args.organizationId}, ${args.actorUserId},
                   ${args.actorMembershipId}, 'organization.updated',
                   'organization', updated.id::text,
                   ${JSON.stringify({ name: args.name })}::jsonb, ${args.ipAddress ?? null}, now()
            FROM updated
            RETURNING id
          )
          SELECT id FROM updated
        `),
      );
      return rows.length > 0;
    },

    async getMembershipById(organizationId, membershipId) {
      const [row] = await db
        .select({ membership: organizationMemberships, email: user.email, name: user.name })
        .from(organizationMemberships)
        .innerJoin(user, eq(organizationMemberships.userId, user.id))
        .where(
          and(
            eq(organizationMemberships.organizationId, organizationId),
            eq(organizationMemberships.id, membershipId),
          ),
        )
        .limit(1);
      return row ? toMembershipView(row.membership, row.email, row.name) : null;
    },

    async updateMemberRole(args) {
      const rows = rowsOf(
        await db.execute(sql`
          WITH guard AS (
            SELECT EXISTS (
              SELECT 1 FROM organization_memberships m
              WHERE m.organization_id = ${args.organizationId}
                AND m.id <> ${args.membershipId}
                AND m.role = 'org_admin' AND m.status = 'active'
            ) AS others_remain,
            EXISTS (
              SELECT 1 FROM organization_memberships m
              WHERE m.organization_id = ${args.organizationId}
                AND m.id = ${args.membershipId}
                AND m.role <> 'org_admin'
            ) AS not_demoting_admin
          ),
          updated AS (
            UPDATE organization_memberships m
            SET role = ${args.role}, updated_at = now()
            FROM guard
            WHERE m.organization_id = ${args.organizationId}
              AND m.id = ${args.membershipId}
              AND (guard.others_remain OR guard.not_demoting_admin)
            RETURNING m.id, m.user_id, m.role
          ),
          audit AS (
            INSERT INTO audit_logs
              (id, organization_id, actor_user_id, actor_membership_id, action, entity_type, entity_id, metadata, ip_address, created_at)
            SELECT gen_random_uuid(), ${args.organizationId}, ${args.actorUserId},
                   ${args.actorMembershipId}, 'organization.member_role_updated',
                   'organization_membership', updated.id::text,
                   ${JSON.stringify({ role: args.role })}::jsonb, ${args.ipAddress ?? null}, now()
            FROM updated
            RETURNING id
          )
          SELECT id FROM updated
        `),
      );
      if (rows.length > 0) return 'updated';
      const existing = await db
        .select({ id: organizationMemberships.id })
        .from(organizationMemberships)
        .where(
          and(
            eq(organizationMemberships.organizationId, args.organizationId),
            eq(organizationMemberships.id, args.membershipId),
          ),
        )
        .limit(1);
      return existing.length > 0 ? 'last_owner_protected' : 'not_found';
    },

    async setMembershipStatus(args) {
      const rows = rowsOf(
        await db.execute(sql`
          WITH guard AS (
            SELECT EXISTS (
              SELECT 1 FROM organization_memberships m
              WHERE m.organization_id = ${args.organizationId}
                AND m.id <> ${args.membershipId}
                AND m.role = 'org_admin' AND m.status = 'active'
            ) AS others_remain,
            EXISTS (
              SELECT 1 FROM organization_memberships m
              WHERE m.organization_id = ${args.organizationId}
                AND m.id = ${args.membershipId}
                AND NOT (m.role = 'org_admin' AND m.status = 'active')
            ) AS not_disabling_sole_admin
          ),
          updated AS (
            UPDATE organization_memberships m
            SET status = ${args.status}, updated_at = now()
            FROM guard
            WHERE m.organization_id = ${args.organizationId}
              AND m.id = ${args.membershipId}
              AND (guard.others_remain OR guard.not_disabling_sole_admin)
            RETURNING m.id
          ),
          audit AS (
            INSERT INTO audit_logs
              (id, organization_id, actor_user_id, actor_membership_id, action, entity_type, entity_id, metadata, ip_address, created_at)
            SELECT gen_random_uuid(), ${args.organizationId}, ${args.actorUserId},
                   ${args.actorMembershipId},
                   ${args.status === 'suspended' ? 'organization.member_deactivated' : 'organization.member_reactivated'},
                   'organization_membership', updated.id::text,
                   ${JSON.stringify({ status: args.status })}::jsonb, ${args.ipAddress ?? null}, now()
            FROM updated
            RETURNING id
          )
          SELECT id FROM updated
        `),
      );
      if (rows.length > 0) return 'updated';
      const existing = await db
        .select({ id: organizationMemberships.id })
        .from(organizationMemberships)
        .where(
          and(
            eq(organizationMemberships.organizationId, args.organizationId),
            eq(organizationMemberships.id, args.membershipId),
          ),
        )
        .limit(1);
      return existing.length > 0 ? 'last_owner_protected' : 'not_found';
    },

    async appendAudit(entry) {
      await db.insert(auditLogs).values({
        organizationId: entry.organizationId ?? null,
        actorUserId: entry.actorUserId ?? null,
        actorMembershipId: entry.actorMembershipId ?? null,
        action: entry.action,
        entityType: entry.entityType ?? null,
        entityId: entry.entityId ?? null,
        metadata: entry.metadata ?? {},
        ipAddress: entry.ipAddress ?? null,
      });
    },

    async listAuditLogs(organizationId, page) {
      const [totalRow] = await db
        .select({ value: count() })
        .from(auditLogs)
        .where(eq(auditLogs.organizationId, organizationId));
      const rows = await db
        .select()
        .from(auditLogs)
        .where(eq(auditLogs.organizationId, organizationId))
        .orderBy(desc(auditLogs.createdAt))
        .limit(page.limit)
        .offset(page.offset);
      return {
        total: totalRow?.value ?? 0,
        rows: rows.map((r) => ({
          id: r.id,
          organizationId: r.organizationId,
          actorUserId: r.actorUserId,
          action: r.action,
          entityType: r.entityType,
          entityId: r.entityId,
          metadata: r.metadata ?? {},
          createdAt: r.createdAt,
        })),
      };
    },

    async listAllAuditLogs(page) {
      const [totalRow] = await db.select({ value: count() }).from(auditLogs);
      const rows = await db
        .select()
        .from(auditLogs)
        .orderBy(desc(auditLogs.createdAt))
        .limit(page.limit)
        .offset(page.offset);
      const total = Number(totalRow?.value ?? 0);
      return {
        total,
        rows: rows.map((r) => ({
          id: r.id,
          organizationId: r.organizationId,
          actorUserId: r.actorUserId,
          action: r.action,
          entityType: r.entityType,
          entityId: r.entityId,
          metadata: r.metadata ?? {},
          createdAt: r.createdAt,
        })),
      };
    },

    // ---- Phase 9: platform organization listing ---------------------------------
    async listOrganizations() {
      const rows = await db.select().from(organizations).orderBy(organizations.name);
      return rows.map(toOrganizationView);
    },

    // ---- Phase 9: organization settings -----------------------------------------
    async getOrganizationSettings(organizationId) {
      const [row] = await db
        .select()
        .from(organizationSettings)
        .where(eq(organizationSettings.organizationId, organizationId))
        .limit(1);
      if (!row) return null;
      return {
        id: row.id,
        organizationId: row.organizationId,
        timezone: row.timezone,
        currency: row.currency,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      };
    },

    async updateOrganizationSettings(args) {
      const rows = rowsOf(
        await db.execute(sql`
          WITH updated AS (
            UPDATE organization_settings
            SET
              timezone = COALESCE(${args.timezone}, timezone),
              currency = COALESCE(${args.currency}, currency),
              updated_at = now()
            WHERE organization_id = ${args.organizationId}
            RETURNING id
          ),
          audit AS (
            INSERT INTO audit_logs
              (id, organization_id, actor_user_id, actor_membership_id, action, entity_type, entity_id, metadata, ip_address, created_at)
            SELECT gen_random_uuid(), ${args.organizationId}, ${args.actorUserId},
                   ${args.actorMembershipId}, 'organization.settings_updated',
                   'organization_settings', updated.id::text,
                   ${JSON.stringify({
                     timezone: args.timezone,
                     currency: args.currency,
                   })}::jsonb, ${args.ipAddress ?? null}, now()
            FROM updated
            RETURNING id
          )
          SELECT id FROM updated
        `),
      );
      return rows.length > 0;
    },

    async suspendOrganization(args) {
      const rows = rowsOf(
        await db.execute(sql`
          WITH updated AS (
            UPDATE organizations
            SET
              status = 'suspended',
              suspended_at = now(),
              suspended_by_membership_id = ${args.actorMembershipId ?? null},
              suspension_reason = ${args.reason ?? null},
              updated_at = now()
            WHERE id = ${args.organizationId}
              AND status <> 'suspended'
            RETURNING id
          ),
          audit AS (
            INSERT INTO audit_logs
              (id, organization_id, actor_user_id, actor_membership_id, action, entity_type, entity_id, metadata, ip_address, created_at)
            SELECT gen_random_uuid(), ${args.organizationId}, ${args.actorUserId},
                   ${args.actorMembershipId}, 'organization.suspended',
                   'organization', updated.id::text,
                   ${JSON.stringify({ reason: args.reason })}::jsonb, ${args.ipAddress ?? null}, now()
            FROM updated
            RETURNING id
          )
          SELECT id FROM updated
        `),
      );
      return rows.length > 0;
    },

    async reactivateOrganization(args) {
      const rows = rowsOf(
        await db.execute(sql`
          WITH updated AS (
            UPDATE organizations
            SET
              status = 'active',
              suspended_at = null,
              suspended_by_membership_id = null,
              suspension_reason = null,
              updated_at = now()
            WHERE id = ${args.organizationId}
              AND status <> 'active'
            RETURNING id
          ),
          audit AS (
            INSERT INTO audit_logs
              (id, organization_id, actor_user_id, actor_membership_id, action, entity_type, entity_id, metadata, ip_address, created_at)
            SELECT gen_random_uuid(), ${args.organizationId}, ${args.actorUserId},
                   ${args.actorMembershipId}, 'organization.reactivated',
                   'organization', updated.id::text,
                   '{}'::jsonb, ${args.ipAddress ?? null}, now()
            FROM updated
            RETURNING id
          )
          SELECT id FROM updated
        `),
      );
      return rows.length > 0;
    },

    // ---- Phase 9: invitations ---------------------------------------------------
    async listInvitations(organizationId) {
      const rows = await db
        .select()
        .from(organizationInvitations)
        .where(eq(organizationInvitations.organizationId, organizationId))
        .orderBy(desc(organizationInvitations.createdAt));
      return rows.map(toOrganizationInvitationView);
    },

    async getInvitationById(invitationId) {
      const [row] = await db
        .select()
        .from(organizationInvitations)
        .where(eq(organizationInvitations.id, invitationId))
        .limit(1);
      if (!row) return null;
      return toOrganizationInvitationView(row);
    },

    async createInvitation(args) {
      const token = crypto.randomUUID();
      const tokenHash = createHash('sha256').update(token).digest('hex');
      const [row] = await db
        .insert(organizationInvitations)
        .values({
          id: crypto.randomUUID(),
          organizationId: args.organizationId,
          email: args.email,
          tokenHash,
          role: args.role,
          status: 'pending',
          expiresAt: args.expiresAt,
          createdByMembershipId: args.createdByMembershipId,
        })
        .returning();
      if (!row) throw new Error('invitation_create_failed');
      // Resolve the actor userId from the membership for the audit log FK.
      const [membership] = await db
        .select({ userId: organizationMemberships.userId })
        .from(organizationMemberships)
        .where(eq(organizationMemberships.id, args.createdByMembershipId));
      await db.insert(auditLogs).values({
        organizationId: args.organizationId,
        actorUserId: membership?.userId ?? null,
        actorMembershipId: args.createdByMembershipId,
        action: 'organization.invitation_created',
        entityType: 'organization_invitation',
        entityId: row.id,
        metadata: { email: args.email, role: args.role },
        ipAddress: args.ipAddress ?? null,
      });
      return toOrganizationInvitationView(row);
    },

    async revokeInvitation(args) {
      const [row] = await db
        .update(organizationInvitations)
        .set({ status: 'revoked' })
        .where(
          and(
            eq(organizationInvitations.id, args.invitationId),
            eq(organizationInvitations.organizationId, args.organizationId),
            eq(organizationInvitations.status, 'pending'),
          ),
        )
        .returning();
      if (!row) return false;
      await db.insert(auditLogs).values({
        organizationId: args.organizationId,
        actorUserId: args.actorUserId,
        actorMembershipId: args.actorMembershipId,
        action: 'organization.invitation_revoked',
        entityType: 'organization_invitation',
        entityId: args.invitationId,
        metadata: {},
        ipAddress: args.ipAddress ?? null,
      });
      return true;
    },

    async getInvitationByToken(tokenHash) {
      const [row] = await db
        .select()
        .from(organizationInvitations)
        .where(eq(organizationInvitations.tokenHash, tokenHash))
        .limit(1);
      if (!row) return null;
      return toOrganizationInvitationView(row);
    },

    async acceptInvitation(args) {
      const [row] = await db
        .select()
        .from(organizationInvitations)
        .where(
          and(
            eq(organizationInvitations.id, args.invitationId),
            eq(organizationInvitations.organizationId, args.organizationId),
            eq(organizationInvitations.status, 'pending'),
          ),
        )
        .limit(1);
      if (!row) return false;
      if (row.expiresAt < new Date()) return false;

      // Mark invitation as used
      await db
        .update(organizationInvitations)
        .set({ status: 'used', usedAt: new Date() })
        .where(eq(organizationInvitations.id, args.invitationId));

      // Create membership for the accepting user
      await db.insert(organizationMemberships).values({
        id: crypto.randomUUID(),
        organizationId: args.organizationId,
        userId: args.userId,
        role: row.role as OrganizationRole,
        status: 'active',
        joinedAt: new Date(),
      });

      await db.insert(auditLogs).values({
        organizationId: args.organizationId,
        actorUserId: args.userId,
        actorMembershipId: null,
        action: 'organization.invitation_accepted',
        entityType: 'organization_invitation',
        entityId: args.invitationId,
        metadata: { email: row.email, role: row.role },
        ipAddress: args.ipAddress ?? null,
      });
      return true;
    },
  };
}

function toOrganizationInvitationView(
  row: typeof organizationInvitations.$inferSelect,
): OrganizationInvitationView {
  return {
    id: row.id,
    organizationId: row.organizationId,
    email: row.email,
    role: row.role,
    status: row.status,
    expiresAt: row.expiresAt,
    createdByMembershipId: row.createdByMembershipId,
    createdAt: row.createdAt,
    usedAt: row.usedAt,
  };
}
