import { PERMISSIONS, type PermissionKey } from './permissions.js';
import type {
  AutomationAction,
  AutomationTrigger,
  RuleAction,
  RuleCondition,
  RuleSubjectRequest,
  RuleSubjectSchedule,
  RuleSubjectWorkOrder,
  SlaBreachKind,
  SlaPolicySnapshot,
} from './schemas/automation.js';

/**
 * Phase 7 automation engine lifecycle (docs/DEVELOPMENT_ROADMAP.md Phase 7).
 * Pure, deterministic rule evaluation over plain data — unit-testable without
 * a database. The API re-checks visibility, persistence state, and optimistic
 * concurrency per request; rule evaluation never mutates persisted state by
 * itself.
 */

/** Who may manage automation rules. */
export function canManageAutomationRules(actor: {
  readonly permissions: ReadonlySet<PermissionKey> | readonly PermissionKey[];
}): boolean {
  return has(PERMISSIONS.automationRulesManage, actor);
}

/** Who may dry-run (test) an automation rule. */
export function canTestAutomationRule(actor: {
  readonly permissions: ReadonlySet<PermissionKey> | readonly PermissionKey[];
}): boolean {
  return has(PERMISSIONS.automationRulesTest, actor);
}

function has(
  permission: PermissionKey,
  actor: { readonly permissions: ReadonlySet<PermissionKey> | readonly PermissionKey[] },
): boolean {
  return 'has' in actor.permissions
    ? actor.permissions.has(permission)
    : actor.permissions.includes(permission);
}

/** Result of evaluating a single condition against a subject. */
export type ConditionResult = { matched: boolean; reason?: string };

/** Evaluate a rule condition against a flat subject record. Supports field
 * comparisons and AND/OR compounds. Unknown fields never match (safe default). */
export function evaluateCondition(
  condition: RuleCondition,
  subject: Record<string, unknown>,
): ConditionResult {
  const v = condition as { and?: unknown; or?: unknown; field?: unknown };
  if ('and' in v || 'or' in v) {
    const andList = Array.isArray(v.and) ? (v.and as unknown[]) : [];
    const orList = Array.isArray(v.or) ? (v.or as unknown[]) : [];
    const andResults = andList.map((c) => evaluateCondition(c as RuleCondition, subject));
    const orResults = orList.map((c) => evaluateCondition(c as RuleCondition, subject));
    if (andList.length > 0 && andResults.some((r: ConditionResult) => !r.matched)) {
      return { matched: false, reason: 'AND condition failed' };
    }
    if (orList.length > 0 && orResults.every((r: ConditionResult) => !r.matched)) {
      return { matched: false, reason: 'OR condition failed' };
    }
    return { matched: true };
  }

  const fieldCond = condition as { field: string; operator: string; value: unknown };
  const actual = subject[fieldCond.field];
  return compareValues(actual, fieldCond.operator, fieldCond.value);
}

function compareValues(actual: unknown, operator: string, expected: unknown): ConditionResult {
  switch (operator) {
    case 'equals':
      return { matched: actual === expected };
    case 'not_equals':
      return { matched: actual !== expected };
    case 'in':
      return { matched: Array.isArray(expected) && expected.includes(actual as never) };
    case 'not_in':
      return { matched: !Array.isArray(expected) || !expected.includes(actual as never) };
    case 'gt':
      return { matched: compareNumeric(actual, expected) > 0 };
    case 'gte':
      return { matched: compareNumeric(actual, expected) >= 0 };
    case 'lt':
      return { matched: compareNumeric(actual, expected) < 0 };
    case 'lte':
      return { matched: compareNumeric(actual, expected) <= 0 };
    default:
      return { matched: false, reason: `unknown operator ${operator}` };
  }
}

function compareNumeric(actual: unknown, expected: unknown): number {
  const a = Number(actual);
  const b = Number(expected);
  if (Number.isNaN(a) || Number.isNaN(b)) return -1;
  return a - b;
}

/** Result of evaluating a rule: whether it matched and which actions fire. */
export interface RuleEvaluationResult {
  readonly ruleId: string;
  readonly ruleName: string;
  readonly trigger: AutomationTrigger;
  readonly matched: boolean;
  readonly actions: readonly RuleAction[];
  readonly reason: string | undefined;
}

/** Evaluate a single rule against a subject for a given trigger. */
export function evaluateRule(
  rule: {
    readonly id: string;
    readonly name: string;
    readonly trigger: AutomationTrigger;
    readonly condition: RuleCondition;
    readonly actions: readonly RuleAction[];
    readonly isActive: boolean;
    readonly priority: number;
  },
  subject: Record<string, unknown>,
  trigger: AutomationTrigger,
): RuleEvaluationResult {
  if (!rule.isActive) {
    return {
      ruleId: rule.id,
      ruleName: rule.name,
      trigger: rule.trigger,
      matched: false,
      actions: [],
      reason: 'rule inactive',
    };
  }
  if (rule.trigger !== trigger) {
    return {
      ruleId: rule.id,
      ruleName: rule.name,
      trigger: rule.trigger,
      matched: false,
      actions: [],
      reason: 'trigger mismatch',
    };
  }
  const result = evaluateCondition(rule.condition, subject);
  return {
    ruleId: rule.id,
    ruleName: rule.name,
    trigger: rule.trigger,
    matched: result.matched,
    actions: result.matched ? rule.actions : [],
    reason: result.matched ? undefined : result.reason,
  };
}

/** Evaluate all rules for a trigger, sorted by priority (ascending = first). */
export function evaluateRules(
  rules: readonly {
    readonly id: string;
    readonly name: string;
    readonly trigger: AutomationTrigger;
    readonly condition: RuleCondition;
    readonly actions: readonly RuleAction[];
    readonly isActive: boolean;
    readonly priority: number;
  }[],
  subject: Record<string, unknown>,
  trigger: AutomationTrigger,
): readonly RuleEvaluationResult[] {
  return [...rules]
    .filter((r) => r.trigger === trigger)
    .sort((a, b) => a.priority - b.priority)
    .map((r) => evaluateRule(r, subject, trigger));
}

/** Matched rules only, with their actions, in evaluation order. */
export function matchedRuleActions(
  results: readonly RuleEvaluationResult[],
): readonly { ruleId: string; ruleName: string; actions: readonly RuleAction[] }[] {
  return results
    .filter((r) => r.matched)
    .map((r) => ({ ruleId: r.ruleId, ruleName: r.ruleName, actions: r.actions }));
}

/** --- SLA breach detection --- */

/** Compute hours elapsed between two ISO timestamps. Returns null if either
 * is missing or unparseable. */
export function hoursBetween(startIso: string | null, endIso: string | null): number | null {
  if (!startIso || !endIso) return null;
  const start = new Date(startIso).getTime();
  const end = new Date(endIso).getTime();
  if (Number.isNaN(start) || Number.isNaN(end)) return null;
  return (end - start) / (1000 * 60 * 60);
}

/** Determine whether a request has breached its SLA policy, and by how many
 * hours. Applies the most-specific SLA policy: policy matching both
 * priority and category wins over priority-only over category-only over none. */
export interface SlaBreachResult {
  readonly breached: boolean;
  readonly kind: SlaBreachKind | null;
  readonly hoursOverdue: number | null;
  readonly policyId: string | null;
  readonly policyName: string | null;
  readonly responseDeadline: string | null;
  readonly resolutionDeadline: string | null;
}

export function detectSlaBreach(
  request: RuleSubjectRequest,
  nowIso: string,
  policies: readonly SlaPolicySnapshot[],
): SlaBreachResult {
  const now = new Date(nowIso).getTime();
  const applicable = selectSlaPolicy(request, policies);
  if (!applicable) {
    return {
      breached: false,
      kind: null,
      hoursOverdue: null,
      policyId: null,
      policyName: null,
      responseDeadline: null,
      resolutionDeadline: null,
    };
  }

  const created = new Date(request.createdAt).getTime();
  const responseDeadlineMs =
    applicable.responseHours != null ? created + applicable.responseHours * 60 * 60 * 1000 : null;
  const resolutionDeadlineMs =
    applicable.resolutionHours != null
      ? created + applicable.resolutionHours * 60 * 60 * 1000
      : null;

  const responseBreached =
    responseDeadlineMs != null &&
    now > responseDeadlineMs &&
    request.status !== 'verified_closed' &&
    request.firstResponseAt == null; // response not yet made: response SLA still open
  const resolutionBreached =
    resolutionDeadlineMs != null &&
    now > resolutionDeadlineMs &&
    request.status !== 'verified_closed';

  const responseHoursOverdue =
    responseBreached && responseDeadlineMs != null
      ? (now - responseDeadlineMs) / (1000 * 60 * 60)
      : null;
  const resolutionHoursOverdue =
    resolutionBreached && resolutionDeadlineMs != null
      ? (now - resolutionDeadlineMs) / (1000 * 60 * 60)
      : null;

  // Resolution breach takes priority for escalation; response breach for warning.
  if (resolutionBreached) {
    return {
      breached: true,
      kind: 'resolution',
      hoursOverdue: resolutionHoursOverdue ?? 0,
      policyId: applicable.id,
      policyName: applicable.name,
      responseDeadline:
        responseDeadlineMs != null ? new Date(responseDeadlineMs).toISOString() : null,
      resolutionDeadline: new Date(resolutionDeadlineMs).toISOString(),
    };
  }
  if (responseBreached) {
    return {
      breached: true,
      kind: 'response',
      hoursOverdue: responseHoursOverdue ?? 0,
      policyId: applicable.id,
      policyName: applicable.name,
      responseDeadline:
        responseDeadlineMs != null ? new Date(responseDeadlineMs).toISOString() : null,
      resolutionDeadline:
        resolutionDeadlineMs != null ? new Date(resolutionDeadlineMs).toISOString() : null,
    };
  }
  return {
    breached: false,
    kind: null,
    hoursOverdue: null,
    policyId: applicable.id,
    policyName: applicable.name,
    responseDeadline:
      responseDeadlineMs != null ? new Date(responseDeadlineMs).toISOString() : null,
    resolutionDeadline:
      resolutionDeadlineMs != null ? new Date(resolutionDeadlineMs).toISOString() : null,
  };
}

/** Select the most-specific applicable SLA policy for a request:
 *  priority+category > priority-only > category-only > none. */
function selectSlaPolicy(
  request: RuleSubjectRequest,
  policies: readonly SlaPolicySnapshot[],
): SlaPolicySnapshot | null {
  const active = policies.filter((p) => p.isActive);
  if (active.length === 0) return null;

  const matchScore = (p: SlaPolicySnapshot): number => {
    let score = 0;
    if (p.priority && p.priority === request.priority) score += 2;
    if (p.categoryId) {
      const reqCategoryId = (request as { categoryId?: string | null }).categoryId;
      if (reqCategoryId && p.categoryId === reqCategoryId) score += 1;
    }
    return score;
  };

  let best: SlaPolicySnapshot | null = null;
  let bestScore = 0;
  for (const p of active) {
    const score = matchScore(p);
    if (score > bestScore) {
      best = p;
      bestScore = score;
    }
  }
  return bestScore > 0 ? best : null;
}

/** --- Schedule due detection --- */

export interface ScheduleDueResult {
  readonly due: boolean;
  readonly hoursOverdue: number | null;
}

export function detectScheduleDue(
  schedule: RuleSubjectSchedule,
  nowIso: string,
): ScheduleDueResult {
  if (!schedule.isActive) return { due: false, hoursOverdue: null };
  const nextDue = new Date(schedule.nextDueAt).getTime();
  const now = new Date(nowIso).getTime();
  if (now <= nextDue) return { due: false, hoursOverdue: null };
  return { due: true, hoursOverdue: (now - nextDue) / (1000 * 60 * 60) };
}

/** --- Action application helpers (pure, no persistence) --- */

/** Apply set_category / set_priority actions to a request subject, returning
 * a shallow copy with the new values. Does not persist. */
export function applyTriageActions(
  request: RuleSubjectRequest,
  actions: readonly RuleAction[],
): RuleSubjectRequest {
  let result = request;
  for (const action of actions) {
    if (action.action === 'set_category') {
      result = { ...result, category: action.category, prioritySource: 'automated' };
    } else if (action.action === 'set_priority') {
      result = { ...result, priority: action.priority, prioritySource: 'automated' };
    }
  }
  return result;
}

/** Extract suggest_technician actions from matched rules. */
export function extractTechnicianSuggestions(
  actions: readonly RuleAction[],
): readonly { reason: string | undefined }[] {
  return actions
    .filter(
      (a): a is Extract<RuleAction, { action: 'suggest_technician' }> =>
        a.action === 'suggest_technician',
    )
    .map((a) => ({ reason: a.reason }));
}

/** Extract notify actions from matched rules. */
export function extractNotifyActions(actions: readonly RuleAction[]): readonly {
  readonly type: string;
  readonly title: string;
  readonly body: string | null;
  readonly recipientRole: string | undefined;
}[] {
  return actions
    .filter((a): a is Extract<RuleAction, { action: 'notify' }> => a.action === 'notify')
    .map((a) => ({
      type: a.type,
      title: a.title,
      body: a.body ?? null,
      recipientRole: a.recipientRole,
    }));
}

/** Extract escalate actions from matched rules. */
export function extractEscalateActions(
  actions: readonly RuleAction[],
): readonly { readonly toRole: string; readonly reason: string | undefined }[] {
  return actions
    .filter((a): a is Extract<RuleAction, { action: 'escalate' }> => a.action === 'escalate')
    .map((a) => ({ toRole: a.toRole, reason: a.reason }));
}

export type { AutomationTrigger, AutomationAction };
