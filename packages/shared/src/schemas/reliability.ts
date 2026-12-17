import { z } from 'zod';

/**
 * Phase 10: System Reliability, Notifications & Operational Hardening.
 * Shared Zod contracts consumed by API validators and the web client.
 */

/** Mandatory notification types that cannot be disabled by a user. */
export const mandatoryNotificationTypeValues = [
  'auth.security',
  'system.maintenance',
  'billing.alert',
] as const;
export type MandatoryNotificationType = (typeof mandatoryNotificationTypeValues)[number];

/** All optional notification types (user-togglable). */
export const optionalNotificationTypeValues = [
  'request.status_changed',
  'request.assigned',
  'request.priority_changed',
  'work_order.assigned',
  'work_order.completion_submitted',
  'work_order.completion_verified',
  'work_order.completion_rejected',
  'sla.breach_warning',
  'sla.breached',
  'sla.escalated',
  'schedule.due',
  'schedule.occurrence_generated',
] as const;
export type OptionalNotificationType = (typeof optionalNotificationTypeValues)[number];

/** All notification type keys (mandatory + optional). */
export const notificationPreferenceTypeSchema = z.enum([
  ...mandatoryNotificationTypeValues,
  ...optionalNotificationTypeValues,
]);
export type NotificationPreferenceType = z.infer<typeof notificationPreferenceTypeSchema>;

export const notificationPreferenceSchema = z.object({
  notificationType: notificationPreferenceTypeSchema,
  enabled: z.boolean(),
});
export type NotificationPreference = z.infer<typeof notificationPreferenceSchema>;

export const notificationPreferencesResponseSchema = z.object({
  preferences: z.array(notificationPreferenceSchema),
});
export type NotificationPreferencesResponse = z.infer<typeof notificationPreferencesResponseSchema>;

export const updateNotificationPreferencesRequestSchema = z
  .object({
    preferences: z.array(notificationPreferenceSchema).min(1).max(50),
  })
  .strict();
export type UpdateNotificationPreferencesRequest = z.infer<
  typeof updateNotificationPreferencesRequestSchema
>;

export const updateNotificationPreferenceResponseSchema = z.object({
  preferences: z.array(notificationPreferenceSchema),
});
export type UpdateNotificationPreferenceResponse = z.infer<
  typeof updateNotificationPreferenceResponseSchema
>;

/** --- Notification outbox --- */

export const outboxStatusSchema = z.enum([
  'pending',
  'processing',
  'delivered',
  'failed',
  'permanently_failed',
]);
export type OutboxStatus = z.infer<typeof outboxStatusSchema>;

export const notificationOutboxResponseSchema = z.object({
  id: z.uuid(),
  organizationId: z.uuid(),
  eventId: z.string(),
  eventType: z.string(),
  recipientMembershipId: z.uuid().nullable(),
  payload: z.record(z.string(), z.unknown()),
  status: outboxStatusSchema,
  attemptCount: z.number().int().nonnegative(),
  maxAttempts: z.number().int().positive(),
  nextRetryAt: z.iso.datetime(),
  lastError: z.string().nullable(),
  deliveredAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type NotificationOutboxResponse = z.infer<typeof notificationOutboxResponseSchema>;

export const notificationOutboxListResponseSchema = z.object({
  items: z.array(notificationOutboxResponseSchema),
  total: z.number().int().nonnegative(),
});
export type NotificationOutboxListResponse = z.infer<typeof notificationOutboxListResponseSchema>;

export const listNotificationOutboxQuerySchema = z.object({
  status: outboxStatusSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().uuid().optional(),
});
export type ListNotificationOutboxQuery = z.infer<typeof listNotificationOutboxQuerySchema>;

/** --- Background jobs --- */

export const backgroundJobStatusSchema = z.enum(['pending', 'processing', 'completed', 'failed']);
export type BackgroundJobStatus = z.infer<typeof backgroundJobStatusSchema>;

export const backgroundJobResponseSchema = z.object({
  id: z.uuid(),
  jobType: z.string(),
  organizationId: z.uuid().nullable(),
  status: backgroundJobStatusSchema,
  payload: z.record(z.string(), z.unknown()),
  attemptCount: z.number().int().nonnegative(),
  maxAttempts: z.number().int().positive(),
  nextRunAt: z.iso.datetime(),
  lastError: z.string().nullable(),
  startedAt: z.iso.datetime().nullable(),
  completedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type BackgroundJobResponse = z.infer<typeof backgroundJobResponseSchema>;

export const backgroundJobListResponseSchema = z.object({
  items: z.array(backgroundJobResponseSchema),
  total: z.number().int().nonnegative(),
});
export type BackgroundJobListResponse = z.infer<typeof backgroundJobListResponseSchema>;

export const listBackgroundJobsQuerySchema = z.object({
  jobType: z.string().trim().max(100).optional(),
  status: backgroundJobStatusSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().uuid().optional(),
});
export type ListBackgroundJobsQuery = z.infer<typeof listBackgroundJobsQuerySchema>;

/** --- Health checks --- */

export const healthDependencyStatusSchema = z.enum(['ok', 'degraded', 'error', 'not_configured']);
export type HealthDependencyStatus = z.infer<typeof healthDependencyStatusSchema>;

export const liveResponseSchema = z.object({
  status: z.literal('ok'),
  service: z.string(),
  version: z.string(),
  timestamp: z.string(),
});
export type LiveResponse = z.infer<typeof liveResponseSchema>;
