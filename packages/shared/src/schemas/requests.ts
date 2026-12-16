import { z } from 'zod';
import { prioritySchema, requestStatusSchema } from './enums.js';
import { REQUEST_TRANSITION_ACTIONS } from '../request-lifecycle.js';

/**
 * Phase 4 maintenance-request contracts (docs/MAINTENANCE_REQUESTS.md).
 * Request/response shapes shared by the API validators and the web client.
 */

export const requestCategoryValues = [
  'general',
  'plumbing',
  'electrical',
  'hvac',
  'appliance',
  'building',
  'cleaning',
  'safety',
  'grounds',
  'other',
] as const;
export const requestCategorySchema = z.enum(requestCategoryValues);
export type RequestCategory = z.infer<typeof requestCategorySchema>;

const titleSchema = z.string().trim().min(1, 'Title is required').max(120);
const descriptionSchema = z.string().trim().min(1, 'Description is required').max(5000);

export const createMaintenanceRequestRequestSchema = z
  .object({
    title: titleSchema,
    description: descriptionSchema,
    category: requestCategorySchema,
    priority: prioritySchema.default('medium'),
  })
  .strict();
export type CreateMaintenanceRequestRequest = z.infer<typeof createMaintenanceRequestRequestSchema>;

export const updateMaintenanceRequestRequestSchema = z
  .object({
    title: titleSchema.optional(),
    description: descriptionSchema.optional(),
    category: requestCategorySchema.optional(),
    priority: prioritySchema.optional(),
    expectedVersion: z.number().int().positive(),
  })
  .strict()
  .refine(
    (value) =>
      value.title !== undefined ||
      value.description !== undefined ||
      value.category !== undefined ||
      value.priority !== undefined,
    { message: 'At least one field must be provided' },
  );
export type UpdateMaintenanceRequestRequest = z.infer<typeof updateMaintenanceRequestRequestSchema>;

export const requestTransitionRequestSchema = z
  .object({
    action: z.enum(REQUEST_TRANSITION_ACTIONS),
    expectedVersion: z.number().int().positive(),
    reason: z.string().trim().max(500).optional(),
  })
  .strict();
export type RequestTransitionRequest = z.infer<typeof requestTransitionRequestSchema>;

export const assignMaintenanceRequestRequestSchema = z
  .object({
    assigneeMembershipId: z.uuid('assigneeMembershipId must be a UUID').nullable(),
    expectedVersion: z.number().int().positive(),
  })
  .strict();
export type AssignMaintenanceRequestRequest = z.infer<typeof assignMaintenanceRequestRequestSchema>;

export const commentVisibilityValues = ['public', 'internal'] as const;
export const commentVisibilitySchema = z.enum(commentVisibilityValues);
export type CommentVisibility = z.infer<typeof commentVisibilitySchema>;

export const createRequestCommentRequestSchema = z
  .object({
    body: z.string().trim().min(1, 'Comment body is required').max(2000),
    visibility: commentVisibilitySchema.default('public'),
  })
  .strict();
export type CreateRequestCommentRequest = z.infer<typeof createRequestCommentRequestSchema>;

export const listMaintenanceRequestsQuerySchema = z.object({
  status: requestStatusSchema.optional(),
  priority: prioritySchema.optional(),
  category: requestCategorySchema.optional(),
  q: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});
export type ListMaintenanceRequestsQuery = z.infer<typeof listMaintenanceRequestsQuerySchema>;

export const maintenanceRequestResponseSchema = z.object({
  id: z.uuid(),
  organizationId: z.uuid(),
  number: z.string(),
  title: z.string(),
  description: z.string(),
  category: requestCategorySchema,
  priority: prioritySchema,
  status: requestStatusSchema,
  version: z.number().int().positive(),
  requesterMembershipId: z.uuid(),
  assigneeMembershipId: z.uuid().nullable(),
  /** Phase 5: the work order converted from this request, if any. */
  workOrderId: z.uuid().nullable(),
  requesterName: z.string().nullable(),
  assigneeName: z.string().nullable(),
  completedAt: z.iso.datetime().nullable(),
  verifiedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type MaintenanceRequestResponse = z.infer<typeof maintenanceRequestResponseSchema>;

export const maintenanceRequestListResponseSchema = z.object({
  items: z.array(maintenanceRequestResponseSchema),
  total: z.number().int().nonnegative(),
  limit: z.number().int().positive(),
  offset: z.number().int().nonnegative(),
});
export type MaintenanceRequestListResponse = z.infer<typeof maintenanceRequestListResponseSchema>;

export const requestCommentResponseSchema = z.object({
  id: z.uuid(),
  organizationId: z.uuid(),
  requestId: z.uuid(),
  authorMembershipId: z.uuid(),
  authorName: z.string().nullable(),
  visibility: commentVisibilitySchema,
  body: z.string(),
  createdAt: z.iso.datetime(),
});
export type RequestCommentResponse = z.infer<typeof requestCommentResponseSchema>;

export const requestActivityResponseSchema = z.object({
  id: z.uuid(),
  action: z.string(),
  actorMembershipId: z.uuid().nullable(),
  actorName: z.string().nullable(),
  metadata: z.record(z.string(), z.unknown()),
  createdAt: z.iso.datetime(),
});
export type RequestActivityResponse = z.infer<typeof requestActivityResponseSchema>;
