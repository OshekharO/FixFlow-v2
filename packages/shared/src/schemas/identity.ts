import { z } from 'zod';
import { ORGANIZATION_ROLES } from '../permissions.js';

export const organizationRoleSchema = z.enum(ORGANIZATION_ROLES);

export const createOrganizationRequestSchema = z
  .object({
    name: z.string().trim().min(2, 'Organization name must be at least 2 characters').max(120),
  })
  .strict();

export const updateOrganizationRequestSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
  })
  .strict();

export const switchOrganizationRequestSchema = z
  .object({
    organizationId: z.uuid('organizationId must be a UUID'),
  })
  .strict();

export const updateMemberRoleRequestSchema = z
  .object({
    role: organizationRoleSchema,
  })
  .strict();

export const organizationResponseSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  slug: z.string(),
  status: z.enum(['active', 'suspended', 'archived']),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export const membershipResponseSchema = z.object({
  id: z.uuid(),
  organizationId: z.uuid(),
  userId: z.uuid(),
  role: organizationRoleSchema,
  status: z.enum(['active', 'invited', 'suspended']),
  email: z.email().optional(),
  name: z.string().optional(),
  joinedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export const currentUserResponseSchema = z.object({
  user: z.object({
    id: z.uuid(),
    email: z.email(),
    name: z.string(),
    emailVerified: z.boolean(),
    platformRole: z.enum(['user', 'super_admin']),
    deactivated: z.boolean(),
  }),
  organizations: z.array(
    z.object({
      id: z.uuid(),
      name: z.string(),
      slug: z.string(),
      role: organizationRoleSchema,
      status: z.enum(['active', 'invited', 'suspended']),
    }),
  ),
});

/** GET /organization — tenant resolved server-side from the org header. */
export const tenantOrganizationResponseSchema = z.object({
  organization: organizationResponseSchema,
  membership: membershipResponseSchema.nullable(),
  permissions: z.array(z.string()),
  superAdminView: z.boolean(),
});

export const createOrganizationResponseSchema = z.object({
  organization: organizationResponseSchema,
  membership: membershipResponseSchema,
  permissions: z.array(z.string()),
});

export const switchOrganizationResponseSchema = z.object({
  organization: organizationResponseSchema.nullable(),
  membership: membershipResponseSchema.nullable(),
  superAdminView: z.boolean().optional(),
});

export const updateOrganizationResponseSchema = z.object({
  organization: organizationResponseSchema,
});

export const memberMutationResponseSchema = z.object({
  membership: membershipResponseSchema.nullable(),
});

export const auditLogResponseSchema = z.object({
  id: z.uuid(),
  // Platform-level audit rows (auth.*) have no organization.
  organizationId: z.uuid().nullable(),
  actorUserId: z.uuid().nullable(),
  action: z.string(),
  entityType: z.string().nullable(),
  entityId: z.string().nullable(),
  metadata: z.record(z.string(), z.unknown()),
  createdAt: z.iso.datetime(),
});

export type OrganizationResponse = z.infer<typeof organizationResponseSchema>;
export type MembershipResponse = z.infer<typeof membershipResponseSchema>;
export type CurrentUserResponse = z.infer<typeof currentUserResponseSchema>;
export type TenantOrganizationResponse = z.infer<typeof tenantOrganizationResponseSchema>;
export type CreateOrganizationResponse = z.infer<typeof createOrganizationResponseSchema>;
export type AuditLogResponse = z.infer<typeof auditLogResponseSchema>;
