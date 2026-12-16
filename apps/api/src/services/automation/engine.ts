import {
  applyTriageActions,
  evaluateRules,
  extractEscalateActions,
  extractNotifyActions,
  extractTechnicianSuggestions,
  type RuleAction,
  type RuleSubjectRequest,
  type RuleSubjectWorkOrder,
} from '@fixflow/shared';
import type { AutomationRulesStore } from './store.js';

/**
 * Phase 7 automation engine (docs/DEVELOPMENT_ROADMAP.md Phase 7).
 *
 * Evaluates automation rules against a request or work-order subject,
 * applies triage actions (set_category, set_priority), and extracts
 * notify/escalate actions for the caller to persist. Pure except for
 * store interactions (rule lookup).
 *
 * All operations are tenant-scoped: rules are filtered by organization_id.
 */

export interface EngineEvaluateResult {
  matchedRules: Array<{
    id: string;
    name: string;
    actions: RuleAction[];
  }>;
  triageApplied: RuleSubjectRequest | RuleSubjectWorkOrder;
  notifyActions: ReadonlyArray<{
    type: string;
    title: string;
    body: string | null;
    recipientRole: string | undefined;
  }>;
  escalateActions: ReadonlyArray<{
    toRole: string;
    reason: string | undefined;
  }>;
  technicianSuggestions: ReadonlyArray<{ reason: string | undefined }>;
}

export interface AutomationEngine {
  evaluateRequestRules(args: {
    organizationId: string;
    subject: RuleSubjectRequest;
    trigger: 'request_submitted' | 'request_created';
  }): Promise<EngineEvaluateResult>;
  evaluateWorkOrderRules(args: {
    organizationId: string;
    subject: RuleSubjectWorkOrder;
    trigger: 'request_created' | 'schedule_due';
  }): Promise<EngineEvaluateResult>;
}

type EvaluatableRule = {
  readonly id: string;
  readonly name: string;
  readonly trigger: string;
  readonly condition: unknown;
  readonly actions: unknown[];
  readonly isActive: boolean;
  readonly priority: number;
};

export function createAutomationEngine(rulesStore: AutomationRulesStore): AutomationEngine {
  async function evaluateRulesForSubject(
    organizationId: string,
    subject: Record<string, unknown>,
    trigger: string,
  ): Promise<EngineEvaluateResult> {
    const { items } = await rulesStore.listRules({
      organizationId,
      filters: { trigger: trigger as never, isActive: true },
    });

    const rules = items as unknown as EvaluatableRule[];
    const results = evaluateRules(rules as never, subject, trigger as never);

    const matched = results.filter((r) => r.matched);
    const matchedRules = matched.map((r) => ({
      id: r.ruleId,
      name: r.ruleName,
      actions: r.actions as RuleAction[],
    }));

    // Collect all actions from matched rules (in priority order)
    const allActions: RuleAction[] = [];
    for (const m of matched) {
      allActions.push(...(m.actions as RuleAction[]));
    }

    // Apply triage actions
    let triageApplied: Record<string, unknown> = subject;
    const triageActions = allActions.filter(
      (a) => a.action === 'set_category' || a.action === 'set_priority',
    );
    if (triageActions.length > 0) {
      triageApplied = applyTriageActions(
        subject as unknown as RuleSubjectRequest,
        triageActions,
      ) as unknown as Record<string, unknown>;
    }

    // Extract actions for the caller to persist
    const notifyActions = extractNotifyActions(allActions);
    const escalateActions = extractEscalateActions(allActions);
    const technicianSuggestions = extractTechnicianSuggestions(allActions);

    return {
      matchedRules,
      triageApplied: triageApplied as unknown as RuleSubjectRequest | RuleSubjectWorkOrder,
      notifyActions,
      escalateActions,
      technicianSuggestions,
    };
  }

  return {
    async evaluateRequestRules(args) {
      const subject = { ...args.subject } as Record<string, unknown>;
      return evaluateRulesForSubject(args.organizationId, subject, args.trigger);
    },

    async evaluateWorkOrderRules(args) {
      const subject = { ...args.subject } as Record<string, unknown>;
      return evaluateRulesForSubject(args.organizationId, subject, args.trigger);
    },
  };
}
