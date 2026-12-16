import type {
  AutomationRuleActor,
  AutomationRuleListFilters,
  AutomationRulesStore,
  AutomationRuleView,
} from './store.js';

/**
 * In-process AutomationRulesStore for tests and local spikes ONLY.
 * Production wiring never selects this store: without DATABASE_URL the API
 * fails closed instead of faking data. Mutations are check-then-write with
 * no awaits in between, atomic within a single JS isolate (ADR-0015 semantics).
 */
export class MemoryAutomationRulesStore implements AutomationRulesStore {
  readonly rules = new Map<string, AutomationRuleView>();
  private versions = new Map<string, number>();

  private ruleOwned(organizationId: string, ruleId: string): AutomationRuleView | null {
    const r = this.rules.get(ruleId);
    return r && r.organizationId === organizationId ? r : null;
  }

  async getRule(organizationId: string, ruleId: string): Promise<AutomationRuleView | null> {
    return this.ruleOwned(organizationId, ruleId);
  }

  async listRules(args: {
    organizationId: string;
    filters: AutomationRuleListFilters;
  }): Promise<{ items: AutomationRuleView[]; total: number }> {
    let items = Array.from(this.rules.values()).filter(
      (r) => r.organizationId === args.organizationId,
    );
    if (args.filters.trigger) {
      items = items.filter((r) => r.trigger === args.filters.trigger);
    }
    if (args.filters.isActive !== undefined) {
      items = items.filter((r) => r.isActive === args.filters.isActive);
    }
    if (args.filters.q) {
      const q = args.filters.q.toLowerCase();
      items = items.filter((r) => r.name.toLowerCase().includes(q));
    }
    const total = items.length;
    items = items.sort(
      (a, b) => a.priority - b.priority || b.createdAt.getTime() - a.createdAt.getTime(),
    );
    return { items, total };
  }

  async createRule(args: {
    organizationId: string;
    name: string;
    trigger: string;
    condition: Record<string, unknown>;
    actions: Array<Record<string, unknown>>;
    priority: number;
    isActive: boolean;
    actor: AutomationRuleActor;
  }): Promise<{ result: 'updated'; rule: AutomationRuleView }> {
    const id = crypto.randomUUID();
    const now = new Date();
    const rule: AutomationRuleView = {
      id,
      organizationId: args.organizationId,
      name: args.name,
      trigger: args.trigger,
      condition: args.condition,
      actions: args.actions,
      priority: args.priority,
      isActive: args.isActive,
      createdBy: args.actor.userId,
      createdAt: now,
      updatedAt: now,
    };
    this.rules.set(id, rule);
    this.versions.set(id, 1);
    return { result: 'updated', rule };
  }

  async updateRule(args: {
    organizationId: string;
    ruleId: string;
    name?: string | undefined;
    trigger?: string | undefined;
    condition?: Record<string, unknown> | undefined;
    actions?: Array<Record<string, unknown>> | undefined;
    priority?: number | undefined;
    isActive?: boolean | undefined;
    expectedVersion: number;
    actor: AutomationRuleActor;
  }): Promise<
    | { result: 'updated'; rule: AutomationRuleView }
    | { result: 'not_found' }
    | { result: 'version_conflict' }
  > {
    const existing = this.ruleOwned(args.organizationId, args.ruleId);
    if (!existing) return { result: 'not_found' };
    const currentVersion = this.versions.get(args.ruleId) ?? 1;
    if (currentVersion !== args.expectedVersion) {
      return { result: 'version_conflict' };
    }
    const updated: AutomationRuleView = {
      ...existing,
      ...(args.name !== undefined ? { name: args.name } : {}),
      ...(args.trigger !== undefined ? { trigger: args.trigger } : {}),
      ...(args.condition !== undefined ? { condition: args.condition } : {}),
      ...(args.actions !== undefined ? { actions: args.actions } : {}),
      ...(args.priority !== undefined ? { priority: args.priority } : {}),
      ...(args.isActive !== undefined ? { isActive: args.isActive } : {}),
      updatedAt: new Date(),
    };
    this.rules.set(args.ruleId, updated);
    this.versions.set(args.ruleId, currentVersion + 1);
    return { result: 'updated', rule: updated };
  }

  async deleteRule(
    organizationId: string,
    ruleId: string,
  ): Promise<
    | {
        result: 'updated';
        rule: AutomationRuleView;
      }
    | { result: 'not_found' }
    | { result: 'version_conflict' }
  > {
    const existing = this.ruleOwned(organizationId, ruleId);
    if (!existing) return { result: 'not_found' };
    const updated: AutomationRuleView = {
      ...existing,
      isActive: false,
      updatedAt: new Date(),
    };
    this.rules.set(ruleId, updated);
    return { result: 'updated', rule: updated };
  }
}
