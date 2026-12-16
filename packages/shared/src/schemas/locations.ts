import { z } from 'zod';
import { locationTypeSchema } from './enums.js';

/**
 * Phase 6 location contracts (docs/PHASE_6_DOMAIN_DOMAIN_DESIGN.md).
 * Shared by API validators and the web client. Locations form a
 * self-referencing tree per organization; all mutations carry
 * expectedVersion for optimistic concurrency.
 */

export const createLocationRequestSchema = z
  .object({
    parentId: z.uuid('parentId must be a UUID').nullable().optional(),
    type: locationTypeSchema,
    name: z.string().trim().min(1, 'Name is required').max(200),
    code: z.string().trim().max(50).optional().nullable(),
    description: z.string().trim().max(1000).optional().nullable(),
    expectedVersion: z.number().int().positive(),
  })
  .strict();
export type CreateLocationRequest = z.infer<typeof createLocationRequestSchema>;

export const updateLocationRequestSchema = z
  .object({
    parentId: z.uuid('parentId must be a UUID').nullable().optional(),
    type: locationTypeSchema.optional(),
    name: z.string().trim().min(1, 'Name is required').max(200).optional(),
    code: z.string().trim().max(50).optional().nullable(),
    description: z.string().trim().max(1000).optional().nullable(),
    isActive: z.boolean().optional(),
    expectedVersion: z.number().int().positive(),
  })
  .strict();
export type UpdateLocationRequest = z.infer<typeof updateLocationRequestSchema>;

export const locationResponseSchema = z.object({
  id: z.uuid(),
  organizationId: z.uuid(),
  parentId: z.uuid().nullable(),
  type: locationTypeSchema,
  name: z.string(),
  code: z.string().nullable(),
  description: z.string().nullable(),
  isActive: z.boolean(),
  version: z.number().int().positive(),
  childCount: z.number().int().nonnegative(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type LocationResponse = z.infer<typeof locationResponseSchema>;

export const locationListResponseSchema = z.object({
  items: z.array(locationResponseSchema),
  total: z.number().int().nonnegative(),
  limit: z.number().int().positive(),
  offset: z.number().int().nonnegative(),
});
export type LocationListResponse = z.infer<typeof locationListResponseSchema>;

interface LocationTreeNodeShape {
  id: string;
  type: z.infer<typeof locationTypeSchema>;
  name: string;
  code: string | null;
  isActive: boolean;
  childCount: number;
  children: LocationTreeNodeShape[];
}

export const locationTreeNodeSchema: z.ZodType<LocationTreeNodeShape> = z.object({
  id: z.uuid(),
  type: locationTypeSchema,
  name: z.string(),
  code: z.string().nullable(),
  isActive: z.boolean(),
  childCount: z.number().int().nonnegative(),
  children: z.lazy(() => z.array(locationTreeNodeSchema)),
});
export type LocationTreeNode = z.infer<typeof locationTreeNodeSchema>;

export const locationTreeResponseSchema = z.object({
  roots: z.array(locationTreeNodeSchema),
  total: z.number().int().nonnegative(),
});
export type LocationTreeResponse = z.infer<typeof locationTreeResponseSchema>;

export const listLocationsQuerySchema = z.object({
  type: locationTypeSchema.optional(),
  isActive: z.coerce.boolean().optional(),
  q: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});
export type ListLocationsQuery = z.infer<typeof listLocationsQuerySchema>;
