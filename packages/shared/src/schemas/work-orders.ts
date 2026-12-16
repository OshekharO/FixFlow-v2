import { z } from 'zod';
import { prioritySchema, workOrderStatusSchema } from './enums.js';
import { commentVisibilitySchema } from './requests.js';
import { requestCategorySchema } from './requests.js';
import { WORK_ORDER_TRANSITION_ACTIONS } from '../work-order-lifecycle.js';

/**
 * Phase 5 work-order contracts (docs/WORK_ORDERS.md): conversion,
 * assignment, transitions, completion, comments, activity, and the
 * technician directory, shared by API validators and the web client.
 */

export const convertRequestToWorkOrderRequestSchema = z
  .object({
    expectedVersion: z.number().int().positive(),
    instructions: z.string().trim().min(1).max(5000).optional(),
    dueDate: z.iso.datetime().optional(),
  })
  .strict();
export type ConvertRequestToWorkOrderRequest = z.infer<
  typeof convertRequestToWorkOrderRequestSchema
>;

export const assignWorkOrderRequestSchema = z
  .object({
    assigneeMembershipId: z.uuid('assigneeMembershipId must be a UUID').nullable(),
    expectedVersion: z.number().int().positive(),
  })
  .strict();
export type AssignWorkOrderRequest = z.infer<typeof assignWorkOrderRequestSchema>;

export const workOrderTransitionRequestSchema = z
  .object({
    action: z.enum(WORK_ORDER_TRANSITION_ACTIONS),
    expectedVersion: z.number().int().positive(),
    reason: z.string().trim().max(500).optional(),
  })
  .strict();
export type WorkOrderTransitionRequest = z.infer<typeof workOrderTransitionRequestSchema>;

export const submitWorkOrderCompletionRequestSchema = z
  .object({
    summary: z.string().trim().min(1, 'Completion summary is required').max(5000),
    expectedVersion: z.number().int().positive(),
  })
  .strict();
export type SubmitWorkOrderCompletionRequest = z.infer<
  typeof submitWorkOrderCompletionRequestSchema
>;

export const createWorkOrderCommentRequestSchema = z
  .object({
    body: z.string().trim().min(1, 'Comment body is required').max(2000),
    visibility: commentVisibilitySchema.default('public'),
  })
  .strict();
export type CreateWorkOrderCommentRequest = z.infer<typeof createWorkOrderCommentRequestSchema>;

export const workOrderScopeValues = ['unassigned', 'pending_verification'] as const;
export const workOrderScopeSchema = z.enum(workOrderScopeValues);
export type WorkOrderScope = z.infer<typeof workOrderScopeSchema>;

export const listWorkOrdersQuerySchema = z.object({
  status: workOrderStatusSchema.optional(),
  priority: prioritySchema.optional(),
  category: requestCategorySchema.optional(),
  assigneeMembershipId: z.uuid().optional(),
  requesterMembershipId: z.uuid().optional(),
  /** Presence (`mine=true`) restricts to work orders assigned to the caller. */
  mine: z.literal('true').optional(),
  scope: workOrderScopeSchema.optional(),
  q: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});
export type ListWorkOrdersQuery = z.infer<typeof listWorkOrdersQuerySchema>;

export const workOrderResponseSchema = z.object({
  id: z.uuid(),
  organizationId: z.uuid(),
  number: z.string(),
  requestId: z.uuid(),
  requestNumber: z.string(),
  assetId: z.uuid().nullable(),
  locationId: z.uuid().nullable(),
  maintenanceScheduleId: z.uuid().nullable(),
  source: z.string().nullable(),
  title: z.string(),
  description: z.string(),
  category: requestCategorySchema,
  priority: prioritySchema,
  status: workOrderStatusSchema,
  version: z.number().int().positive(),
  assigneeMembershipId: z.uuid().nullable(),
  assigneeName: z.string().nullable(),
  requesterMembershipId: z.uuid().nullable(),
  requesterName: z.string().nullable(),
  createdByMembershipId: z.uuid(),
  createdByName: z.string().nullable(),
  dueDate: z.iso.datetime().nullable(),
  startedAt: z.iso.datetime().nullable(),
  completionSubmittedAt: z.iso.datetime().nullable(),
  completionSummary: z.string().nullable(),
  verifiedAt: z.iso.datetime().nullable(),
  closedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type WorkOrderResponse = z.infer<typeof workOrderResponseSchema>;

export const workOrderListResponseSchema = z.object({
  items: z.array(workOrderResponseSchema),
  total: z.number().int().nonnegative(),
  limit: z.number().int().positive(),
  offset: z.number().int().nonnegative(),
});
export type WorkOrderListResponse = z.infer<typeof workOrderListResponseSchema>;

export const workOrderCompletionResponseSchema = z.object({
  id: z.uuid(),
  organizationId: z.uuid(),
  workOrderId: z.uuid(),
  submittedByMembershipId: z.uuid(),
  submittedByName: z.string().nullable(),
  summary: z.string(),
  submittedAt: z.iso.datetime(),
  reviewedByMembershipId: z.uuid().nullable(),
  reviewedAt: z.iso.datetime().nullable(),
  reviewOutcome: z.enum(['verified', 'rejected']).nullable(),
  rejectionReason: z.string().nullable(),
});
export type WorkOrderCompletionResponse = z.infer<typeof workOrderCompletionResponseSchema>;

export const workOrderCommentResponseSchema = z.object({
  id: z.uuid(),
  organizationId: z.uuid(),
  workOrderId: z.uuid(),
  authorMembershipId: z.uuid(),
  authorName: z.string().nullable(),
  visibility: commentVisibilitySchema,
  body: z.string(),
  createdAt: z.iso.datetime(),
});
export type WorkOrderCommentResponse = z.infer<typeof workOrderCommentResponseSchema>;

export const workOrderActivityResponseSchema = z.object({
  id: z.uuid(),
  action: z.string(),
  actorMembershipId: z.uuid().nullable(),
  actorName: z.string().nullable(),
  metadata: z.record(z.string(), z.unknown()),
  createdAt: z.iso.datetime(),
});
export type WorkOrderActivityResponse = z.infer<typeof workOrderActivityResponseSchema>;

/** Derived technician directory entry (memberships with role=technician). */
export const technicianDirectoryEntrySchema = z.object({
  membershipId: z.uuid(),
  userId: z.uuid(),
  name: z.string().nullable(),
  email: z.string().nullable(),
  role: z.literal('technician'),
  status: z.string(),
  eligible: z.boolean(),
  activeWorkOrders: z.number().int().nonnegative(),
  inProgressWorkOrders: z.number().int().nonnegative(),
});
export type TechnicianDirectoryEntry = z.infer<typeof technicianDirectoryEntrySchema>;

export const technicianDirectoryResponseSchema = z.object({
  items: z.array(technicianDirectoryEntrySchema),
});
export type TechnicianDirectoryResponse = z.infer<typeof technicianDirectoryResponseSchema>;
