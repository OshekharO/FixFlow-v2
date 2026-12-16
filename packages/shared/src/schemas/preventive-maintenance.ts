import { z } from 'zod';
import { pmCadenceSchema, prioritySchema } from './enums.js';

/**
 * Phase 6 preventive maintenance contracts (docs/PHASE_6_DOMAIN_DESIGN.md).
 * Shared by API validators and the web client. Maintenance schedules
 * define recurring maintenance for an asset; generation creates work
 * orders on demand (Phase 6) or by cron (Phase 7).
 */

export const createMaintenanceCategoryRequestSchema = z
  .object({
    name: z.string().trim().min(1, 'Name is required').max(200),
    description: z.string().trim().max(1000).optional().nullable(),
    defaultPriority: prioritySchema.optional().nullable(),
    slaPolicyId: z.uuid('slaPolicyId must be a UUID').nullable().optional(),
    sortOrder: z.coerce.number().int().min(0).default(0),
  })
  .strict();
export type CreateMaintenanceCategoryRequest = z.infer<
  typeof createMaintenanceCategoryRequestSchema
>;

export const updateMaintenanceCategoryRequestSchema = z
  .object({
    name: z.string().trim().min(1, 'Name is required').max(200).optional(),
    description: z.string().trim().max(1000).optional().nullable(),
    defaultPriority: prioritySchema.optional().nullable(),
    slaPolicyId: z.uuid('slaPolicyId must be a UUID').nullable().optional(),
    isActive: z.boolean().optional(),
    sortOrder: z.coerce.number().int().min(0).optional(),
    expectedVersion: z.number().int().positive(),
  })
  .strict();
export type UpdateMaintenanceCategoryRequest = z.infer<
  typeof updateMaintenanceCategoryRequestSchema
>;

export const maintenanceCategoryResponseSchema = z.object({
  id: z.uuid(),
  organizationId: z.uuid(),
  name: z.string(),
  description: z.string().nullable(),
  defaultPriority: prioritySchema.nullable(),
  slaPolicyId: z.uuid().nullable(),
  isActive: z.boolean(),
  sortOrder: z.number().int(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type MaintenanceCategoryResponse = z.infer<typeof maintenanceCategoryResponseSchema>;

export const maintenanceCategoryListResponseSchema = z.object({
  items: z.array(maintenanceCategoryResponseSchema),
  total: z.number().int().nonnegative(),
});
export type MaintenanceCategoryListResponse = z.infer<typeof maintenanceCategoryListResponseSchema>;

export const createSlaPolicyRequestSchema = z
  .object({
    name: z.string().trim().min(1, 'Name is required').max(200),
    priority: prioritySchema.optional().nullable(),
    categoryId: z.uuid('categoryId must be a UUID').nullable().optional(),
    responseHours: z.coerce.number().nonnegative().optional().nullable(),
    resolutionHours: z.coerce.number().nonnegative().optional().nullable(),
    escalationHours: z.coerce.number().nonnegative().optional().nullable(),
    isActive: z.boolean().default(true),
  })
  .strict();
export type CreateSlaPolicyRequest = z.infer<typeof createSlaPolicyRequestSchema>;

export const updateSlaPolicyRequestSchema = z
  .object({
    name: z.string().trim().min(1, 'Name is required').max(200).optional(),
    priority: prioritySchema.optional().nullable(),
    categoryId: z.uuid('categoryId must be a UUID').nullable().optional(),
    responseHours: z.coerce.number().nonnegative().optional().nullable(),
    resolutionHours: z.coerce.number().nonnegative().optional().nullable(),
    escalationHours: z.coerce.number().nonnegative().optional().nullable(),
    isActive: z.boolean().optional(),
    expectedVersion: z.number().int().positive(),
  })
  .strict();
export type UpdateSlaPolicyRequest = z.infer<typeof updateSlaPolicyRequestSchema>;

export const slaPolicyResponseSchema = z.object({
  id: z.uuid(),
  organizationId: z.uuid(),
  name: z.string(),
  priority: prioritySchema.nullable(),
  categoryId: z.uuid().nullable(),
  categoryName: z.string().nullable(),
  responseHours: z.number().nullable(),
  resolutionHours: z.number().nullable(),
  escalationHours: z.number().nullable(),
  isActive: z.boolean(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type SlaPolicyResponse = z.infer<typeof slaPolicyResponseSchema>;

export const slaPolicyListResponseSchema = z.object({
  items: z.array(slaPolicyResponseSchema),
  total: z.number().int().nonnegative(),
});
export type SlaPolicyListResponse = z.infer<typeof slaPolicyListResponseSchema>;

export const createPreventiveMaintenanceRequestSchema = z
  .object({
    assetId: z.uuid('assetId must be a UUID'),
    name: z.string().trim().min(1, 'Name is required').max(200),
    cadence: pmCadenceSchema,
    intervalDays: z.coerce.number().int().min(1).optional().nullable(),
    nextDueAt: z.iso.datetime(),
    categoryId: z.uuid('categoryId must be a UUID').nullable().optional(),
    slaPolicyId: z.uuid('slaPolicyId must be a UUID').nullable().optional(),
  })
  .strict();
export type CreatePreventiveMaintenanceRequest = z.infer<
  typeof createPreventiveMaintenanceRequestSchema
>;

export const updatePreventiveMaintenanceRequestSchema = z
  .object({
    assetId: z.uuid('assetId must be a UUID').optional(),
    name: z.string().trim().min(1, 'Name is required').max(200).optional(),
    cadence: pmCadenceSchema.optional(),
    intervalDays: z.coerce.number().int().min(1).optional().nullable(),
    nextDueAt: z.iso.datetime().optional(),
    categoryId: z.uuid('categoryId must be a UUID').nullable().optional(),
    slaPolicyId: z.uuid('slaPolicyId must be a UUID').nullable().optional(),
    isActive: z.boolean().optional(),
    expectedVersion: z.number().int().positive(),
  })
  .strict();
export type UpdatePreventiveMaintenanceRequest = z.infer<
  typeof updatePreventiveMaintenanceRequestSchema
>;

export const preventiveMaintenanceResponseSchema = z.object({
  id: z.uuid(),
  organizationId: z.uuid(),
  assetId: z.uuid(),
  assetTag: z.string().nullable(),
  assetName: z.string().nullable(),
  name: z.string(),
  cadence: pmCadenceSchema,
  intervalDays: z.number().int().nullable(),
  nextDueAt: z.iso.datetime(),
  lastGeneratedAt: z.iso.datetime().nullable(),
  categoryId: z.uuid().nullable(),
  categoryName: z.string().nullable(),
  slaPolicyId: z.uuid().nullable(),
  slaPolicyName: z.string().nullable(),
  isActive: z.boolean(),
  version: z.number().int().positive(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type PreventiveMaintenanceResponse = z.infer<typeof preventiveMaintenanceResponseSchema>;

export const preventiveMaintenanceListResponseSchema = z.object({
  items: z.array(preventiveMaintenanceResponseSchema),
  total: z.number().int().nonnegative(),
  limit: z.number().int().positive(),
  offset: z.number().int().nonnegative(),
});
export type PreventiveMaintenanceListResponse = z.infer<
  typeof preventiveMaintenanceListResponseSchema
>;

export const listPreventiveMaintenanceQuerySchema = z.object({
  assetId: z.uuid().optional(),
  cadence: pmCadenceSchema.optional(),
  isActive: z.coerce.boolean().optional(),
  q: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});
export type ListPreventiveMaintenanceQuery = z.infer<typeof listPreventiveMaintenanceQuerySchema>;

export const generateOccurrenceRequestSchema = z
  .object({
    expectedVersion: z.number().int().positive(),
    workOrderTitle: z.string().trim().min(1, 'Work order title is required').max(200).optional(),
    idempotencyKey: z
      .string()
      .trim()
      .min(1, 'Idempotency key must not be empty')
      .max(255)
      .optional()
      .nullable(),
  })
  .strict();
export type GenerateOccurrenceRequest = z.infer<typeof generateOccurrenceRequestSchema>;

export const generateOccurrenceResponseSchema = z.object({
  workOrderId: z.uuid(),
  workOrderNumber: z.string(),
  scheduleId: z.uuid(),
  generatedAt: z.iso.datetime(),
});
export type GenerateOccurrenceResponse = z.infer<typeof generateOccurrenceResponseSchema>;

/** Cadence → default interval days (non-custom cadences). */
export const CADENCE_DEFAULT_INTERVAL_DAYS: Record<string, number> = {
  weekly: 7,
  monthly: 30,
  quarterly: 90,
  yearly: 365,
};
