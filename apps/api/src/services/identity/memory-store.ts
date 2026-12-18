import type { OrganizationRole } from '@fixflow/shared';
import type {
  AuditEntryInput,
  AuditLogView,
  IdentityStore,
  MembershipView,
  MembershipWithOrganization,
  OrganizationView,
  UserProfile,
} from './store.js';

/**
 * In-process IdentityStore for tests and local spikes ONLY.
 * Production wiring (createApp defaults) never selects this store:
 * without DATABASE_URL the API fails closed instead of faking data.
 * Mutations below are check-then-write with no awaits in between, which
 * is atomic within a single JS isolate — mirroring the single-statement
 * semantics of the Drizzle implementation (ADR-0015).
 */
export class MemoryIdentityStore implements IdentityStore {
  readonly users = new Map<string, UserProfile>();
  readonly organizations = new Map<string, OrganizationView>();
  readonly memberships = new Map<string, MembershipView>();
  readonly settings = new Map<
    string,
    { timezone: string; currency: string; createdAt: Date; updatedAt: Date }
  >();
  readonly invitations = new Map<
    string,
    {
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
  >();
  readonly audits: Array<AuditLogView & { actorMembershipId: string | null }> = [];

  seedUser(profile: UserProfile): void {
    this.users.set(profile.id, profile);
  }

  async getUserProfile(userId: string): Promise<UserProfile | null> {
    return this.users.get(userId) ?? null;
  }

  async getOrganizationById(organizationId: string): Promise<OrganizationView | null> {
    return this.organizations.get(organizationId) ?? null;
  }

  async getMembership(organizationId: string, userId: string): Promise<MembershipView | null> {
    for (const m of this.memberships.values()) {
      if (m.organizationId === organizationId && m.userId === userId) return m;
    }
    return null;
  }

  async listMembershipsForUser(userId: string): Promise<MembershipWithOrganization[]> {
    const out: MembershipWithOrganization[] = [];
    for (const m of this.memberships.values()) {
      if (m.userId !== userId) continue;
      const organization = this.organizations.get(m.organizationId);
      if (organization) out.push({ membership: m, organization });
    }
    return out.sort((a, b) => a.organization.name.localeCompare(b.organization.name));
  }

  async slugExists(slug: string): Promise<boolean> {
    for (const o of this.organizations.values()) if (o.slug === slug) return true;
    return false;
  }

  async createOrganizationWithOwner(args: {
    organizationId: string;
    name: string;
    slug: string;
    userId: string;
    ipAddress?: string | null;
  }): Promise<MembershipWithOrganization> {
    // Validate everything before mutating anything = rollback on failure.
    if (this.organizations.has(args.organizationId)) throw new Error('org_id_conflict');
    for (const o of this.organizations.values()) {
      if (o.slug === args.slug) throw new Error('slug_conflict');
    }
    const now = new Date();
    const organization: OrganizationView = {
      id: args.organizationId,
      name: args.name,
      slug: args.slug,
      status: 'active',
      suspendedAt: null,
      suspensionReason: null,
      createdAt: now,
      updatedAt: now,
    };
    const membership: MembershipView = {
      id: crypto.randomUUID(),
      organizationId: args.organizationId,
      userId: args.userId,
      role: 'org_admin',
      status: 'active',
      joinedAt: now,
      createdAt: now,
      updatedAt: now,
    };
    this.organizations.set(organization.id, organization);
    this.memberships.set(membership.id, membership);
    this.audits.push({
      id: crypto.randomUUID(),
      organizationId: organization.id,
      actorUserId: args.userId,
      actorMembershipId: membership.id,
      action: 'organization.created',
      entityType: 'organization',
      entityId: organization.id,
      metadata: { role: 'org_admin' },
      createdAt: now,
    });
    return { membership, organization };
  }

  async listMembers(organizationId: string): Promise<MembershipView[]> {
    const out: MembershipView[] = [];
    for (const m of this.memberships.values()) {
      if (m.organizationId !== organizationId) continue;
      const profile = this.users.get(m.userId);
      out.push({
        ...m,
        ...(profile ? { email: profile.email, name: profile.name } : {}),
      });
    }
    return out.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  }

  async updateOrganization(args: {
    organizationId: string;
    name: string;
    actorUserId: string;
    actorMembershipId: string | null;
    ipAddress?: string | null;
  }): Promise<boolean> {
    const org = this.organizations.get(args.organizationId);
    if (!org) return false;
    org.name = args.name;
    org.updatedAt = new Date();
    this.audits.push({
      id: crypto.randomUUID(),
      organizationId: org.id,
      actorUserId: args.actorUserId,
      actorMembershipId: args.actorMembershipId,
      action: 'organization.updated',
      entityType: 'organization',
      entityId: org.id,
      metadata: { name: args.name },
      createdAt: new Date(),
    });
    return true;
  }

  async getMembershipById(
    organizationId: string,
    membershipId: string,
  ): Promise<MembershipView | null> {
    const m = this.memberships.get(membershipId);
    if (!m || m.organizationId !== organizationId) return null;
    const profile = this.users.get(m.userId);
    return { ...m, ...(profile ? { email: profile.email, name: profile.name } : {}) };
  }

  private activeAdminsExcluding(organizationId: string, excludeId: string): number {
    let n = 0;
    for (const m of this.memberships.values()) {
      if (
        m.organizationId === organizationId &&
        m.id !== excludeId &&
        m.role === 'org_admin' &&
        m.status === 'active'
      ) {
        n += 1;
      }
    }
    return n;
  }

  async updateMemberRole(args: {
    organizationId: string;
    membershipId: string;
    role: OrganizationRole;
    actorUserId: string;
    actorMembershipId: string | null;
    ipAddress?: string | null;
  }) {
    const m = this.memberships.get(args.membershipId);
    if (!m || m.organizationId !== args.organizationId) return 'not_found' as const;
    const demotingSoleAdmin =
      m.role === 'org_admin' &&
      args.role !== 'org_admin' &&
      m.status === 'active' &&
      this.activeAdminsExcluding(args.organizationId, m.id) === 0;
    if (demotingSoleAdmin) return 'last_owner_protected' as const;
    m.role = args.role;
    m.updatedAt = new Date();
    this.audits.push({
      id: crypto.randomUUID(),
      organizationId: args.organizationId,
      actorUserId: args.actorUserId,
      actorMembershipId: args.actorMembershipId,
      action: 'organization.member_role_updated',
      entityType: 'organization_membership',
      entityId: m.id,
      metadata: { role: args.role },
      createdAt: new Date(),
    });
    return 'updated' as const;
  }

  async setMembershipStatus(args: {
    organizationId: string;
    membershipId: string;
    status: 'active' | 'suspended';
    actorUserId: string;
    actorMembershipId: string | null;
    ipAddress?: string | null;
  }) {
    const m = this.memberships.get(args.membershipId);
    if (!m || m.organizationId !== args.organizationId) return 'not_found' as const;
    const disablingSoleAdmin =
      args.status === 'suspended' &&
      m.role === 'org_admin' &&
      m.status === 'active' &&
      this.activeAdminsExcluding(args.organizationId, m.id) === 0;
    if (disablingSoleAdmin) return 'last_owner_protected' as const;
    m.status = args.status;
    m.updatedAt = new Date();
    this.audits.push({
      id: crypto.randomUUID(),
      organizationId: args.organizationId,
      actorUserId: args.actorUserId,
      actorMembershipId: args.actorMembershipId,
      action:
        args.status === 'suspended'
          ? 'organization.member_deactivated'
          : 'organization.member_reactivated',
      entityType: 'organization_membership',
      entityId: m.id,
      metadata: { status: args.status },
      createdAt: new Date(),
    });
    return 'updated' as const;
  }

  async appendAudit(entry: AuditEntryInput): Promise<void> {
    this.audits.push({
      id: crypto.randomUUID(),
      organizationId: entry.organizationId ?? null,
      actorUserId: entry.actorUserId ?? null,
      actorMembershipId: entry.actorMembershipId ?? null,
      action: entry.action,
      entityType: entry.entityType ?? null,
      entityId: entry.entityId ?? null,
      metadata: entry.metadata ?? {},
      createdAt: new Date(),
    });
  }

  async listAuditLogs(organizationId: string, page: { limit: number; offset: number }) {
    const mine = this.audits
      .filter((a) => a.organizationId === organizationId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    return {
      total: mine.length,
      rows: mine.slice(page.offset, page.offset + page.limit),
    };
  }

  async listAllAuditLogs(page: { limit: number; offset: number }) {
    const rows = this.audits
      .slice()
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    return {
      total: rows.length,
      rows: rows.slice(page.offset, page.offset + page.limit),
    };
  }

  async listOrganizations(): Promise<OrganizationView[]> {
    return Array.from(this.organizations.values()).sort((a, b) => a.name.localeCompare(b.name));
  }

  async getOrganizationSettings(organizationId: string) {
    const s = this.settings.get(organizationId);
    if (!s) return null;
    return {
      id: organizationId,
      organizationId,
      timezone: s.timezone,
      currency: s.currency,
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
    };
  }

  async updateOrganizationSettings(args: {
    organizationId: string;
    timezone?: string;
    currency?: string;
    actorUserId: string;
    actorMembershipId: string | null;
    ipAddress?: string | null;
  }): Promise<boolean> {
    const existing = this.settings.get(args.organizationId);
    if (!existing) return false;
    this.settings.set(args.organizationId, {
      timezone: args.timezone ?? existing.timezone,
      currency: args.currency ?? existing.currency,
      createdAt: existing.createdAt,
      updatedAt: new Date(),
    });
    this.audits.push({
      id: crypto.randomUUID(),
      organizationId: args.organizationId,
      actorUserId: args.actorUserId,
      actorMembershipId: args.actorMembershipId,
      action: 'organization.settings_updated',
      entityType: 'organization_settings',
      entityId: args.organizationId,
      metadata: { timezone: args.timezone, currency: args.currency },
      createdAt: new Date(),
    });
    return true;
  }

  async suspendOrganization(args: {
    organizationId: string;
    reason?: string | null;
    actorUserId: string;
    actorMembershipId: string | null;
    ipAddress?: string | null;
  }): Promise<boolean> {
    const org = this.organizations.get(args.organizationId);
    if (!org) return false;
    org.status = 'suspended';
    org.suspendedAt = new Date();
    org.suspensionReason = args.reason ?? null;
    org.updatedAt = new Date();
    this.audits.push({
      id: crypto.randomUUID(),
      organizationId: org.id,
      actorUserId: args.actorUserId,
      actorMembershipId: args.actorMembershipId,
      action: 'organization.suspended',
      entityType: 'organization',
      entityId: org.id,
      metadata: { reason: args.reason ?? null },
      createdAt: new Date(),
    });
    return true;
  }

  async reactivateOrganization(args: {
    organizationId: string;
    actorUserId: string;
    actorMembershipId: string | null;
    ipAddress?: string | null;
  }): Promise<boolean> {
    const org = this.organizations.get(args.organizationId);
    if (!org) return false;
    org.status = 'active';
    org.suspendedAt = null;
    org.suspensionReason = null;
    org.updatedAt = new Date();
    this.audits.push({
      id: crypto.randomUUID(),
      organizationId: org.id,
      actorUserId: args.actorUserId,
      actorMembershipId: args.actorMembershipId,
      action: 'organization.reactivated',
      entityType: 'organization',
      entityId: org.id,
      metadata: {},
      createdAt: new Date(),
    });
    return true;
  }

  async listInvitations(organizationId: string) {
    return Array.from(this.invitations.values())
      .filter((i) => i.organizationId === organizationId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  async getInvitationById(invitationId: string) {
    return this.invitations.get(invitationId) ?? null;
  }

  async createInvitation(args: {
    organizationId: string;
    email: string;
    role: string;
    expiresAt: Date;
    createdByMembershipId: string;
    ipAddress?: string | null;
  }) {
    const id = crypto.randomUUID();
    const invitation = {
      id,
      organizationId: args.organizationId,
      email: args.email,
      role: args.role,
      status: 'pending',
      expiresAt: args.expiresAt,
      createdByMembershipId: args.createdByMembershipId,
      createdAt: new Date(),
      usedAt: null,
    };
    this.invitations.set(id, invitation);
    this.audits.push({
      id: crypto.randomUUID(),
      organizationId: args.organizationId,
      actorUserId: this.memberships.get(args.createdByMembershipId)?.userId ?? null,
      actorMembershipId: args.createdByMembershipId,
      action: 'organization.invitation_created',
      entityType: 'organization_invitation',
      entityId: id,
      metadata: { email: args.email, role: args.role },
      createdAt: new Date(),
    });
    return invitation;
  }

  async revokeInvitation(args: {
    organizationId: string;
    invitationId: string;
    actorUserId: string;
    actorMembershipId: string | null;
    ipAddress?: string | null;
  }): Promise<boolean> {
    const invitation = this.invitations.get(args.invitationId);
    if (!invitation || invitation.organizationId !== args.organizationId) return false;
    if (invitation.status !== 'pending') return false;
    invitation.status = 'revoked';
    this.audits.push({
      id: crypto.randomUUID(),
      organizationId: args.organizationId,
      actorUserId: args.actorUserId,
      actorMembershipId: args.actorMembershipId,
      action: 'organization.invitation_revoked',
      entityType: 'organization_invitation',
      entityId: args.invitationId,
      metadata: {},
      createdAt: new Date(),
    });
    return true;
  }

  async getInvitationByToken(_tokenHash: string) {
    for (const inv of this.invitations.values()) {
      // Memory store doesn't store tokenHash; return null (tests use Drizzle store)
      return null;
    }
    return null;
  }

  async acceptInvitation(args: {
    invitationId: string;
    organizationId: string;
    userId: string;
  }): Promise<boolean> {
    const invitation = this.invitations.get(args.invitationId);
    if (!invitation || invitation.organizationId !== args.organizationId) return false;
    if (invitation.status !== 'pending') return false;
    if (invitation.expiresAt < new Date()) return false;
    invitation.status = 'used';
    invitation.usedAt = new Date();
    this.audits.push({
      id: crypto.randomUUID(),
      organizationId: args.organizationId,
      actorUserId: args.userId,
      actorMembershipId: null,
      action: 'organization.invitation_accepted',
      entityType: 'organization_invitation',
      entityId: args.invitationId,
      metadata: {},
      createdAt: new Date(),
    });
    return true;
  }
}
