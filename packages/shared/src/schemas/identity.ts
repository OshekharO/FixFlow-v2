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
