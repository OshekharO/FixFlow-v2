import { z } from 'zod';
import { assetStatusSchema } from './enums.js';

/**
 * Phase 6 asset contracts (docs/PHASE_6_DOMAIN_DESIGN.md).
 * Shared by API validators and the web client. Assets belong to an
 * organization, optionally a category and a location. Asset tags are
 * unique per organization.
 */

export const createAssetCategoryRequestSchema = z
  .object({
    name: z.string().trim().min(1, 'Name is required').max(200),
    description: z.string().trim().max(1000).optional().nullable(),
    sortOrder: z.coerce.number().int().min(0).default(0),
  })
  .strict();
export type CreateAssetCategoryRequest = z.infer<typeof createAssetCategoryRequestSchema>;

export const updateAssetCategoryRequestSchema = z
  .object({
    name: z.string().trim().min(1, 'Name is required').max(200).optional(),
    description: z.string().trim().max(1000).optional().nullable(),
    isActive: z.boolean().optional(),
    sortOrder: z.coerce.number().int().min(0).optional(),
  })
  .strict();
export type UpdateAssetCategoryRequest = z.infer<typeof updateAssetCategoryRequestSchema>;

export const assetCategoryResponseSchema = z.object({
  id: z.uuid(),
  organizationId: z.uuid(),
  name: z.string(),
  description: z.string().nullable(),
  isActive: z.boolean(),
  sortOrder: z.number().int(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type AssetCategoryResponse = z.infer<typeof assetCategoryResponseSchema>;

export const assetCategoryListResponseSchema = z.object({
  items: z.array(assetCategoryResponseSchema),
  total: z.number().int().nonnegative(),
});
export type AssetCategoryListResponse = z.infer<typeof assetCategoryListResponseSchema>;

export const createAssetRequestSchema = z
  .object({
    categoryId: z.uuid('categoryId must be a UUID').nullable().optional(),
    locationId: z.uuid('locationId must be a UUID').nullable().optional(),
    name: z.string().trim().min(1, 'Name is required').max(200),
    assetTag: z.string().trim().min(1, 'Asset tag is required').max(100),
    serialNumber: z.string().trim().max(100).optional().nullable(),
    manufacturer: z.string().trim().max(200).optional().nullable(),
    model: z.string().trim().max(200).optional().nullable(),
    purchaseDate: z.iso.date().optional().nullable(),
    purchaseCost: z.coerce.number().nonnegative().optional().nullable(),
    warrantyExpiresAt: z.iso.datetime().optional().nullable(),
    status: assetStatusSchema.default('active'),
    notes: z.string().trim().max(2000).optional().nullable(),
  })
  .strict();
export type CreateAssetRequest = z.infer<typeof createAssetRequestSchema>;

export const updateAssetRequestSchema = z
  .object({
    categoryId: z.uuid('categoryId must be a UUID').nullable().optional(),
    locationId: z.uuid('locationId must be a UUID').nullable().optional(),
    name: z.string().trim().min(1, 'Name is required').max(200).optional(),
    assetTag: z.string().trim().min(1, 'Asset tag is required').max(100).optional(),
    serialNumber: z.string().trim().max(100).optional().nullable(),
    manufacturer: z.string().trim().max(200).optional().nullable(),
    model: z.string().trim().max(200).optional().nullable(),
    purchaseDate: z.iso.date().optional().nullable(),
    purchaseCost: z.coerce.number().nonnegative().optional().nullable(),
    warrantyExpiresAt: z.iso.datetime().optional().nullable(),
    status: assetStatusSchema.optional(),
    notes: z.string().trim().max(2000).optional().nullable(),
    expectedVersion: z.number().int().positive(),
  })
  .strict();
export type UpdateAssetRequest = z.infer<typeof updateAssetRequestSchema>;

export const assetResponseSchema = z.object({
  id: z.uuid(),
  organizationId: z.uuid(),
  categoryId: z.uuid().nullable(),
  categoryName: z.string().nullable(),
  locationId: z.uuid().nullable(),
  locationName: z.string().nullable(),
  name: z.string(),
  assetTag: z.string(),
  serialNumber: z.string().nullable(),
  manufacturer: z.string().nullable(),
  model: z.string().nullable(),
  purchaseDate: z.iso.date().nullable(),
  purchaseCost: z.number().nullable(),
  warrantyExpiresAt: z.iso.datetime().nullable(),
  status: assetStatusSchema,
  notes: z.string().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type AssetResponse = z.infer<typeof assetResponseSchema>;

export const assetListResponseSchema = z.object({
  items: z.array(assetResponseSchema),
  total: z.number().int().nonnegative(),
  limit: z.number().int().positive(),
  offset: z.number().int().nonnegative(),
});
export type AssetListResponse = z.infer<typeof assetListResponseSchema>;

export const listAssetsQuerySchema = z.object({
  status: assetStatusSchema.optional(),
  categoryId: z.uuid().optional(),
  locationId: z.uuid().optional(),
  q: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});
export type ListAssetsQuery = z.infer<typeof listAssetsQuerySchema>;
