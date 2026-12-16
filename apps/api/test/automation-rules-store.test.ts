import { describe, expect, it } from 'vitest';
import { MemoryAutomationRulesStore } from '../src/services/automation/memory-store.js';
import type {
  AutomationRuleActor,
  AutomationRuleListFilters,
} from '../src/services/automation/store.js';

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const ACTOR: AutomationRuleActor = {
  userId: 'user-1',
  membershipId: 'membership-1',
  name: 'Test User',
};

function baseFilters(): Partial<AutomationRuleListFilters> {
  return {};
}

describe('MemoryAutomationRulesStore', () => {
  it('createRule returns rule with version 1', async () => {
    const store = new MemoryAutomationRulesStore();
    const result = await store.createRule({
      organizationId: ORG_ID,
      name: 'Auto-assign HVAC requests',
      trigger: 'request_submitted',
      condition: { field: 'category', operator: 'equals', value: 'hvac' },
      actions: [{ action: 'set_priority', priority: 'high', source: 'automated' }],
      priority: 50,
      isActive: true,
      actor: ACTOR,
    });

    expect(result.result).toBe('updated');
    if (result.result !== 'updated') throw new Error('unreachable');
    expect(result.rule.name).toBe('Auto-assign HVAC requests');
    expect(result.rule.trigger).toBe('request_submitted');
    expect(result.rule.priority).toBe(50);
    expect(result.rule.isActive).toBe(true);
    expect(result.rule.createdBy).toBe('user-1');
  });

  it('getRule returns null for unknown rule', async () => {
    const store = new MemoryAutomationRulesStore();
    const found = await store.getRule(ORG_ID, 'unknown-id');
    expect(found).toBeNull();
  });

  it('getRule returns null for rule in different org', async () => {
    const store = new MemoryAutomationRulesStore();
    const created = await store.createRule({
      organizationId: ORG_ID,
      name: 'Rule A',
      trigger: 'request_submitted',
      condition: { field: 'category', operator: 'equals', value: 'hvac' },
      actions: [{ action: 'notify', type: 'request.status_changed', title: 'x' }],
      priority: 100,
      isActive: true,
      actor: ACTOR,
    });

    const found = await store.getRule('other-org-id', created.rule.id);
    expect(found).toBeNull();
  });

  it('listRules returns created rule', async () => {
    const store = new MemoryAutomationRulesStore();
    await store.createRule({
      organizationId: ORG_ID,
      name: 'Rule A',
      trigger: 'request_submitted',
      condition: { field: 'category', operator: 'equals', value: 'hvac' },
      actions: [{ action: 'notify', type: 'request.status_changed', title: 'x' }],
      priority: 50,
      isActive: true,
      actor: ACTOR,
    });

    const { items, total } = await store.listRules({
      organizationId: ORG_ID,
      filters: baseFilters(),
    });
    expect(total).toBe(1);
    expect(items).toHaveLength(1);
    expect(items[0]!.name).toBe('Rule A');
  });

  it('listRules filters by trigger', async () => {
    const store = new MemoryAutomationRulesStore();
    await store.createRule({
      organizationId: ORG_ID,
      name: 'Rule A',
      trigger: 'request_submitted',
      condition: { field: 'category', operator: 'equals', value: 'hvac' },
      actions: [{ action: 'notify', type: 'request.status_changed', title: 'x' }],
      priority: 100,
      isActive: true,
      actor: ACTOR,
    });
    await store.createRule({
      organizationId: ORG_ID,
      name: 'Rule B',
      trigger: 'sla_breach',
      condition: { field: 'priority', operator: 'equals', value: 'high' },
      actions: [{ action: 'escalate', toRole: 'facility_manager' }],
      priority: 100,
      isActive: true,
      actor: ACTOR,
    });

    const { items } = await store.listRules({
      organizationId: ORG_ID,
      filters: { trigger: 'sla_breach', ...baseFilters() },
    });
    expect(items).toHaveLength(1);
    expect(items[0]!.trigger).toBe('sla_breach');
  });

  it('listRules filters by isActive', async () => {
    const store = new MemoryAutomationRulesStore();
    await store.createRule({
      organizationId: ORG_ID,
      name: 'Active Rule',
      trigger: 'request_submitted',
      condition: { field: 'category', operator: 'equals', value: 'hvac' },
      actions: [{ action: 'notify', type: 'request.status_changed', title: 'x' }],
      priority: 100,
      isActive: true,
      actor: ACTOR,
    });
    await store.createRule({
      organizationId: ORG_ID,
      name: 'Inactive Rule',
      trigger: 'request_submitted',
      condition: { field: 'category', operator: 'equals', value: 'hvac' },
      actions: [{ action: 'notify', type: 'request.status_changed', title: 'x' }],
      priority: 100,
      isActive: false,
      actor: ACTOR,
    });

    const { items } = await store.listRules({
      organizationId: ORG_ID,
      filters: { isActive: true, ...baseFilters() },
    });
    expect(items).toHaveLength(1);
    expect(items[0]!.name).toBe('Active Rule');
  });

  it('listRules searches by name', async () => {
    const store = new MemoryAutomationRulesStore();
    await store.createRule({
      organizationId: ORG_ID,
      name: 'HVAC Auto-assign',
      trigger: 'request_submitted',
      condition: { field: 'category', operator: 'equals', value: 'hvac' },
      actions: [{ action: 'notify', type: 'request.status_changed', title: 'x' }],
      priority: 100,
      isActive: true,
      actor: ACTOR,
    });
    await store.createRule({
      organizationId: ORG_ID,
      name: 'Plumbing Escalate',
      trigger: 'request_submitted',
      condition: { field: 'category', operator: 'equals', value: 'plumbing' },
      actions: [{ action: 'escalate', toRole: 'org_admin' }],
      priority: 100,
      isActive: true,
      actor: ACTOR,
    });

    const { items } = await store.listRules({
      organizationId: ORG_ID,
      filters: { q: 'HVAC', ...baseFilters() },
    });
    expect(items).toHaveLength(1);
    expect(items[0]!.name).toBe('HVAC Auto-assign');
  });

  it('updateRule applies changes and bumps version', async () => {
    const store = new MemoryAutomationRulesStore();
    const created = await store.createRule({
      organizationId: ORG_ID,
      name: 'Original Name',
      trigger: 'request_submitted',
      condition: { field: 'category', operator: 'equals', value: 'hvac' },
      actions: [{ action: 'notify', type: 'request.status_changed', title: 'x' }],
      priority: 100,
      isActive: true,
      actor: ACTOR,
    });

    const updated = await store.updateRule({
      organizationId: ORG_ID,
      ruleId: created.rule.id,
      name: 'Renamed Rule',
      priority: 200,
      expectedVersion: 1,
      actor: ACTOR,
    });

    expect(updated.result).toBe('updated');
    if (updated.result !== 'updated') throw new Error('unreachable');
    expect(updated.rule.name).toBe('Renamed Rule');
    expect(updated.rule.priority).toBe(200);
  });

  it('updateRule returns version_conflict on stale version', async () => {
    const store = new MemoryAutomationRulesStore();
    const created = await store.createRule({
      organizationId: ORG_ID,
      name: 'Rule',
      trigger: 'request_submitted',
      condition: { field: 'category', operator: 'equals', value: 'hvac' },
      actions: [{ action: 'notify', type: 'request.status_changed', title: 'x' }],
      priority: 100,
      isActive: true,
      actor: ACTOR,
    });

    // First update bumps version to 2
    await store.updateRule({
      organizationId: ORG_ID,
      ruleId: created.rule.id,
      name: 'First Update',
      expectedVersion: 1,
      actor: ACTOR,
    });

    // Second update with stale version 1 should conflict
    const conflict = await store.updateRule({
      organizationId: ORG_ID,
      ruleId: created.rule.id,
      name: 'Stale Update',
      expectedVersion: 1,
      actor: ACTOR,
    });
    expect(conflict.result).toBe('version_conflict');
  });

  it('updateRule returns not_found for unknown rule', async () => {
    const store = new MemoryAutomationRulesStore();
    const result = await store.updateRule({
      organizationId: ORG_ID,
      ruleId: 'unknown-id',
      name: 'New Name',
      expectedVersion: 1,
      actor: ACTOR,
    });
    expect(result.result).toBe('not_found');
  });

  it('deleteRule soft-deletes (isActive = false)', async () => {
    const store = new MemoryAutomationRulesStore();
    const created = await store.createRule({
      organizationId: ORG_ID,
      name: 'To Delete',
      trigger: 'request_submitted',
      condition: { field: 'category', operator: 'equals', value: 'hvac' },
      actions: [{ action: 'notify', type: 'request.status_changed', title: 'x' }],
      priority: 100,
      isActive: true,
      actor: ACTOR,
    });

    const result = await store.deleteRule(ORG_ID, created.rule.id);
    expect(result.result).toBe('updated');
    if (result.result !== 'updated') throw new Error('unreachable');
    expect(result.rule.isActive).toBe(false);
  });

  it('deleteRule returns not_found for unknown rule', async () => {
    const store = new MemoryAutomationRulesStore();
    const result = await store.deleteRule(ORG_ID, 'unknown-id');
    expect(result.result).toBe('not_found');
  });

  it('rules are isolated by organization', async () => {
    const store = new MemoryAutomationRulesStore();
    await store.createRule({
      organizationId: ORG_ID,
      name: 'Org A Rule',
      trigger: 'request_submitted',
      condition: { field: 'category', operator: 'equals', value: 'hvac' },
      actions: [{ action: 'notify', type: 'request.status_changed', title: 'x' }],
      priority: 100,
      isActive: true,
      actor: ACTOR,
    });

    const { items, total } = await store.listRules({
      organizationId: 'other-org-id',
      filters: baseFilters(),
    });
    expect(total).toBe(0);
    expect(items).toHaveLength(0);
  });
});
