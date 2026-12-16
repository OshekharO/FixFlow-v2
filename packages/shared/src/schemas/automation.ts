import { z } from 'zod';
import { prioritySchema } from './enums.js';
import { requestCategorySchema } from './requests.js';

/**
 * Phase 7 automation engine contracts (docs/DEVELOPMENT_ROADMAP.md Phase 7).
 * Deterministic rules + notifications, shared by API validators and the web
 * client. No AI/LLM — rules are configured conditions + actions evaluated
 * against plain data.
 */

/** Automation rule trigger kinds. */
export const automationTriggerValues = [
  'request_submitted',
  'request_created',
  'sla_breach',
  'schedule_due',
  'manual_test',
] as const;
export const automationTriggerSchema = z.enum(automationTriggerValues);
export type AutomationTrigger = z.infer<typeof automationTriggerSchema>;

/** Automation rule action kinds. */
export const automationActionValues = [
  'set_category',
  'set_priority',
  'suggest_technician',
  'notify',
  'escalate',
] as const;
export const automationActionSchema = z.enum(automationActionValues);
export type AutomationAction = z.infer<typeof automationActionSchema>;

/** SLA breach kinds for the sla_breach trigger. */
export const slaBreachKindValues = ['response', 'resolution'] as const;
export const slaBreachKindSchema = z.enum(slaBreachKindValues);
export type SlaBreachKind = z.infer<typeof slaBreachKindSchema>;

/** Notification type keys. */
export const notificationTypeValues = [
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
export const notificationTypeSchema = z.enum(notificationTypeValues);
export type NotificationType = z.infer<typeof notificationTypeSchema>;

/** --- Rule condition DSL (typed JSONB) --- */

const fieldConditionSchema = z.object({
  field: z.string().min(1),
  operator: z.enum(['equals', 'not_equals', 'in', 'not_in', 'gt', 'gte', 'lt', 'lte']),
  value: z.unknown(),
});

type RawCompoundCondition = {
  and?: Array<RuleCondition>;
  or?: Array<RuleCondition>;
};

export type RuleCondition = z.infer<typeof fieldConditionSchema> | RawCompoundCondition;

export const ruleConditionSchema = z.custom<RuleCondition>((val): val is RuleCondition => {
  if (Array.isArray(val) || val === null || typeof val !== 'object') return false;
  const v = val as Record<string, unknown>;
  if ('field' in v && typeof v.field === 'string') {
    return fieldConditionSchema.safeParse(v).success;
  }
  if ('and' in v || 'or' in v) {
    const andOk =
      !('and' in v) ||
      (Array.isArray(v.and) &&
        v.and.every((c): c is RuleCondition => ruleConditionSchema.safeParse(c).success));
    const orOk =
      !('or' in v) ||
      (Array.isArray(v.or) &&
        v.or.every((c): c is RuleCondition => ruleConditionSchema.safeParse(c).success));
    return andOk && orOk;
  }
  return false;
});

/** Rule action payloads (typed JSONB). Each object is strict individually. */

export const setCategoryActionSchema = z
  .object({
    action: z.literal('set_category'),
    category: requestCategorySchema,
  })
  .strict();
export const setPriorityActionSchema = z
  .object({
    action: z.literal('set_priority'),
    priority: prioritySchema,
    source: z.literal('automated').default('automated'),
  })
  .strict();
export const suggestTechnicianActionSchema = z
  .object({
    action: z.literal('suggest_technician'),
    reason: z.string().trim().max(500).optional(),
  })
  .strict();
export const notifyActionSchema = z
  .object({
    action: z.literal('notify'),
    type: notificationTypeSchema,
    title: z.string().trim().min(1).max(200),
    body: z.string().trim().max(2000).optional().nullable(),
    recipientRole: z
      .enum(['requester', 'assignee', 'org_admin', 'facility_manager', 'technician'])
      .optional(),
  })
  .strict();
export const escalateActionSchema = z
  .object({
    action: z.literal('escalate'),
    toRole: z.enum(['facility_manager', 'org_admin']),
    reason: z.string().trim().max(500).optional(),
  })
  .strict();

export const ruleActionSchema = z.union([
  setCategoryActionSchema,
  setPriorityActionSchema,
  suggestTechnicianActionSchema,
  notifyActionSchema,
  escalateActionSchema,
]);
export type RuleAction = z.infer<typeof ruleActionSchema>;

/** --- Automation rule contracts --- */

export const createAutomationRuleRequestSchema = z
  .object({
    name: z.string().trim().min(1, 'Name is required').max(200),
    trigger: automationTriggerSchema,
    condition: ruleConditionSchema,
    actions: z.array(ruleActionSchema).min(1, 'At least one action is required').max(10),
    priority: z.coerce.number().int().min(0).max(1000).default(100),
    isActive: z.boolean().default(true),
  })
  .strict();
export type CreateAutomationRuleRequest = z.infer<typeof createAutomationRuleRequestSchema>;

export const updateAutomationRuleRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(200).optional(),
    trigger: automationTriggerSchema.optional(),
    condition: ruleConditionSchema.optional(),
    actions: z.array(ruleActionSchema).min(1).max(10).optional(),
    priority: z.coerce.number().int().min(0).max(1000).optional(),
    isActive: z.boolean().optional(),
    expectedVersion: z.number().int().positive(),
  })
  .strict();
export type UpdateAutomationRuleRequest = z.infer<typeof updateAutomationRuleRequestSchema>;

export const automationRuleResponseSchema = z.object({
  id: z.uuid(),
  organizationId: z.uuid(),
  name: z.string(),
  trigger: automationTriggerSchema,
  condition: z.record(z.string(), z.unknown()),
  actions: z.array(z.record(z.string(), z.unknown())),
  priority: z.number().int(),
  isActive: z.boolean(),
  createdBy: z.uuid().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type AutomationRuleResponse = z.infer<typeof automationRuleResponseSchema>;

export const automationRuleListResponseSchema = z.object({
  items: z.array(automationRuleResponseSchema),
  total: z.number().int().nonnegative(),
});
export type AutomationRuleListResponse = z.infer<typeof automationRuleListResponseSchema>;

export const listAutomationRulesQuerySchema = z.object({
  trigger: automationTriggerSchema.optional(),
  isActive: z.coerce.boolean().optional(),
  q: z.string().trim().max(100).optional(),
});
export type ListAutomationRulesQuery = z.infer<typeof listAutomationRulesQuerySchema>;

/** --- Rule test (dry-run) contract --- */

export const testAutomationRuleRequestSchema = z
  .object({
    trigger: automationTriggerSchema,
    condition: ruleConditionSchema,
    subject: z.record(z.string(), z.unknown()),
  })
  .strict();
export type TestAutomationRuleRequest = z.infer<typeof testAutomationRuleRequestSchema>;

export const testAutomationRuleResponseSchema = z.object({
  matched: z.boolean(),
  matchedActions: z.array(z.record(z.string(), z.unknown())),
});
export type TestAutomationRuleResponse = z.infer<typeof testAutomationRuleResponseSchema>;

/** --- Notification contracts --- */

export const notificationResponseSchema = z.object({
  id: z.uuid(),
  organizationId: z.uuid(),
  recipientMembershipId: z.uuid(),
  type: notificationTypeSchema,
  title: z.string(),
  body: z.string().nullable(),
  entityType: z.string().nullable(),
  entityId: z.string().nullable(),
  readAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});
export type NotificationResponse = z.infer<typeof notificationResponseSchema>;

export const notificationListResponseSchema = z.object({
  items: z.array(notificationResponseSchema),
  total: z.number().int().nonnegative(),
  unreadCount: z.number().int().nonnegative(),
});
export type NotificationListResponse = z.infer<typeof notificationListResponseSchema>;

export const markNotificationReadRequestSchema = z
  .object({
    notificationId: z.uuid(),
  })
  .strict();
export type MarkNotificationReadRequest = z.infer<typeof markNotificationReadRequestSchema>;

/** --- Rule evaluation subject shapes (typed plain data) --- */

export interface RuleSubjectRequest {
  readonly id: string;
  readonly organizationId: string;
  readonly requesterMembershipId: string | null;
  readonly assigneeMembershipId: string | null;
  readonly category: string;
  readonly priority: string;
  readonly prioritySource: string | null;
  readonly status: string;
  readonly source: string | null;
  readonly slaPolicyId: string | null;
  readonly slaDueAt: string | null;
  readonly slaState: string;
  readonly firstResponseAt: string | null;
  readonly requestedDueAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface RuleSubjectWorkOrder {
  readonly id: string;
  readonly organizationId: string;
  readonly requestId: string | null;
  readonly assetId: string | null;
  readonly locationId: string | null;
  readonly maintenanceScheduleId: string | null;
  readonly source: string | null;
  readonly title: string;
  readonly category: string;
  readonly priority: string;
  readonly status: string;
  readonly assigneeMembershipId: string | null;
  readonly requesterMembershipId: string;
  readonly dueDate: string | null;
  readonly slaState: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface RuleSubjectSchedule {
  readonly id: string;
  readonly organizationId: string;
  readonly assetId: string;
  readonly name: string;
  readonly cadence: string;
  readonly intervalDays: number | null;
  readonly nextDueAt: string;
  readonly lastGeneratedAt: string | null;
  readonly categoryId: string | null;
  readonly slaPolicyId: string | null;
  readonly isActive: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface SlaPolicySnapshot {
  readonly id: string;
  readonly organizationId: string;
  readonly name: string;
  readonly priority: string | null;
  readonly categoryId: string | null;
  readonly responseHours: number | null;
  readonly resolutionHours: number | null;
  readonly escalationHours: number | null;
  readonly isActive: boolean;
}
