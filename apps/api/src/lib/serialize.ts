import type { AuditLogView, MembershipView, OrganizationView } from '../services/identity/store.js';

export function organizationToJson(org: OrganizationView) {
  return {
    id: org.id,
    name: org.name,
    slug: org.slug,
    status: org.status,
    createdAt: org.createdAt.toISOString(),
    updatedAt: org.updatedAt.toISOString(),
  };
}

export function membershipToJson(m: MembershipView) {
  return {
    id: m.id,
    organizationId: m.organizationId,
    userId: m.userId,
    role: m.role,
    status: m.status,
    ...(m.email !== undefined ? { email: m.email } : {}),
    ...(m.name !== undefined ? { name: m.name } : {}),
    joinedAt: m.joinedAt ? m.joinedAt.toISOString() : null,
    createdAt: m.createdAt.toISOString(),
    updatedAt: m.updatedAt.toISOString(),
  };
}

export function auditLogToJson(a: AuditLogView) {
  return {
    id: a.id,
    organizationId: a.organizationId,
    actorUserId: a.actorUserId,
    action: a.action,
    entityType: a.entityType,
    entityId: a.entityId,
    metadata: a.metadata,
    createdAt: a.createdAt.toISOString(),
  };
}
