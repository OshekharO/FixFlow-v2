/**
 * Domain enumerations from docs/DATABASE_DESIGN.md.
 * Single source of truth: DB enums (later phases) mirror these values;
 * API transitions validate against them. Business tables arrive in
 * Phase 2+ — exporting the contracts now prevents drift later.
 */
import { z } from 'zod';

export const priorityValues = ['low', 'medium', 'high', 'critical'] as const;
export const prioritySchema = z.enum(priorityValues);
export type Priority = z.infer<typeof prioritySchema>;

export const requestStatusValues = [
  'draft',
  'submitted',
  'under_review',
  'approved',
  'rejected',
  'cancelled',
  'work_order_created',
  'in_progress',
  'completed_pending_verification',
  'verified_closed',
] as const;
export const requestStatusSchema = z.enum(requestStatusValues);
export type RequestStatus = z.infer<typeof requestStatusSchema>;

/**
 * Phase 5 work-order statuses (docs/WORK_ORDERS.md). The Phase 1 values
 * (`draft`, `scheduled`, `accepted`) were never used by any code and are
 * replaced: `open` is the unassigned starting state, `assigned` follows
 * a technician assignment, and `scheduled/accepted` remain unimplemented
 * future states rather than speculative enum entries.
 */
export const workOrderStatusValues = [
  'open',
  'assigned',
  'in_progress',
  'on_hold',
  'completed_pending_verification',
  'verified_closed',
  'cancelled',
] as const;
export const workOrderStatusSchema = z.enum(workOrderStatusValues);
export type WorkOrderStatus = z.infer<typeof workOrderStatusSchema>;

export const organizationStatusValues = ['active', 'suspended', 'archived'] as const;
export const organizationStatusSchema = z.enum(organizationStatusValues);
export type OrganizationStatus = z.infer<typeof organizationStatusSchema>;
