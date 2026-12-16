import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Plus,
  Trash2,
  Edit3,
  Play,
  ToggleRight,
  ToggleLeft,
  ChevronDown,
  AlertTriangle,
  Info,
  ClipboardList,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import {
  PERMISSIONS,
  automationTriggerValues,
  createAutomationRuleRequestSchema,
  updateAutomationRuleRequestSchema,
  testAutomationRuleRequestSchema,
  type AutomationRuleResponse,
} from '@fixflow/shared';
import { EmptyState } from '@/components/EmptyState';
import { PageHeader } from '@/components/PageHeader';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, selectClassName } from '@/components/ui/input';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import {
  ApiClientError,
  createAutomationRule,
  deleteAutomationRule,
  getAutomationRules,
  testAutomationRule,
  updateAutomationRule,
} from '@/lib/api';
import { ROUTES } from '@/lib/routes';
import { useSession } from '@/lib/session';

const PAGE_TITLE = 'Automation rules';

/** Human-readable label for a trigger. */
function triggerLabel(trigger: string): string {
  const labels: Record<string, string> = {
    request_submitted: 'Request submitted',
    request_created: 'Request created',
    sla_breach: 'SLA breach',
    schedule_due: 'Schedule due',
    manual_test: 'Manual test',
  };
  return labels[trigger] ?? trigger.replace(/_/g, ' ');
}

/** Summarize a condition object into a short readable string. */
function conditionSummary(condition: unknown): string {
  try {
    const c = condition as {
      field?: string;
      operator?: string;
      value?: unknown;
      and?: unknown[];
      or?: unknown[];
    };
    if (c.and) return `(${c.and.map(conditionSummary).join(' AND ')})`;
    if (c.or) return `(${c.or.map(conditionSummary).join(' OR ')})`;
    if (c.field) return `${c.field} ${c.operator} ${JSON.stringify(c.value)}`;
    return JSON.stringify(condition);
  } catch {
    return String(condition);
  }
}

/** Summarize a single action into a short readable string. */
function actionSummary(action: unknown): string {
  try {
    const a = action as {
      action?: string;
      category?: string;
      priority?: string;
      type?: string;
      toRole?: string;
      reason?: string;
    };
    switch (a.action) {
      case 'set_category':
        return `Set category → ${a.category ?? '?'}`;
      case 'set_priority':
        return `Set priority → ${a.priority ?? '?'}`;
      case 'notify': {
        const notify = a as { type?: string; recipientRole?: string };
        return `Notify: ${notify.type ?? '?'}${notify.recipientRole ? ` (${notify.recipientRole})` : ''}`;
      }
      case 'escalate':
        return `Escalate to ${a.toRole ?? '?'}${a.reason ? ` — ${a.reason}` : ''}`;
      case 'suggest_technician':
        return `Suggest technician${a.reason ? ` — ${a.reason}` : ''}`;
      default:
        return JSON.stringify(action);
    }
  } catch {
    return String(action);
  }
}

function badgeForPriority(priority: string): BadgeTone {
  switch (priority) {
    case 'critical':
      return 'danger';
    case 'high':
      return 'warning';
    default:
      return 'neutral';
  }
}

export default function AutomationRulesPage() {
  const { currentOrgId, currentOrg, hasPermission } = useSession();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const canManage = hasPermission(PERMISSIONS.automationRulesManage);
  const canTestPerm = hasPermission(PERMISSIONS.automationRulesTest);

  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [testingRuleId, setTestingRuleId] = useState<string | null>(null);
  const [testSubject, setTestSubject] = useState('{}');
  const [testResult, setTestResult] = useState<{
    matched: boolean;
    matchedActions: Record<string, unknown>[];
  } | null>(null);

  const formDefaults = {
    name: '',
    trigger: 'request_created' as const,
    condition: '{}',
    actions: '[]',
    priority: '100',
    isActive: true,
  };
  const [form, setForm] = useState<{
    name: string;
    trigger: string;
    condition: string;
    actions: string;
    priority: string;
    isActive: boolean;
  }>(formDefaults);

  const {
    data: rulesData,
    isLoading: rulesLoading,
    refetch: refetchRules,
  } = useQuery({
    queryKey: ['automation-rules', currentOrgId],
    queryFn: async () => {
      if (!currentOrgId) throw new Error('No organization selected');
      const { items } = await getAutomationRules(currentOrgId);
      return items;
    },
    enabled: Boolean(currentOrgId) && canManage,
  });

  const rules: AutomationRuleResponse[] = rulesData ?? [];

  const createMutation = useMutation({
    mutationFn: (payload: ReturnType<typeof createAutomationRuleRequestSchema.parse>) =>
      createAutomationRule(currentOrgId ?? '', payload),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['automation-rules', currentOrgId] });
      setCreating(false);
      setForm(formDefaults);
    },
    onError: (err) => {
      // errors are surfaced via formError state in the handler below
      throw err;
    },
  });

  const updateMutation = useMutation({
    mutationFn: (payload: {
      ruleId: string;
      body: ReturnType<typeof updateAutomationRuleRequestSchema.parse>;
    }) => updateAutomationRule(currentOrgId ?? '', payload.ruleId, payload.body),
    onSuccess: async (_, { ruleId }) => {
      await queryClient.invalidateQueries({ queryKey: ['automation-rules', currentOrgId] });
      setEditingRuleId(null);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (ruleId: string) => deleteAutomationRule(currentOrgId ?? '', ruleId),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['automation-rules', currentOrgId] });
    },
  });

  const testMutation = useMutation({
    mutationFn: (payload: ReturnType<typeof testAutomationRuleRequestSchema.parse>) =>
      testAutomationRule(payload),
    onSuccess: (data) => {
      setTestResult(data);
    },
    onError: (err) => {
      setTestResult(null);
      throw err;
    },
  });

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    let condition: unknown = {};
    let actions: unknown[] = [];
    try {
      condition = JSON.parse(form.condition);
      actions = JSON.parse(form.actions);
    } catch {
      // surfaced below
    }
    const parsed = createAutomationRuleRequestSchema.safeParse({
      name: form.name,
      trigger: form.trigger,
      condition,
      actions,
      priority: Number(form.priority),
      isActive: form.isActive,
    });
    if (!parsed.success) {
      // eslint-disable-next-line no-console
      console.warn('Rule validation failed', parsed.error.flatten());
      return;
    }
    void createMutation.mutateAsync(parsed.data).catch(() => undefined);
  };

  const handleUpdate = async (ruleId: string, event: FormEvent) => {
    event.preventDefault();
    let condition: unknown = {};
    let actions: unknown[] = [];
    try {
      condition = JSON.parse(form.condition);
      actions = JSON.parse(form.actions);
    } catch {
      return;
    }
    const parsed = updateAutomationRuleRequestSchema.safeParse({
      name: form.name,
      trigger: form.trigger,
      condition,
      actions,
      priority: Number(form.priority),
      isActive: form.isActive,
      expectedVersion: 1,
    });
    if (!parsed.success) return;
    void updateMutation.mutateAsync({ ruleId, body: parsed.data }).catch(() => undefined);
  };

  const handleTest = async (ruleId: string | null) => {
    if (!ruleId) return;
    let subject: unknown;
    try {
      subject = JSON.parse(testSubject);
    } catch {
      setTestResult(null);
      return;
    }
    const parsed = testAutomationRuleRequestSchema.safeParse({
      trigger: 'request_created',
      condition: {},
      subject,
    });
    if (!parsed.success) return;
    void testMutation.mutateAsync(parsed.data).catch(() => undefined);
  };

  if (!currentOrgId) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <PageHeader
          title={PAGE_TITLE}
          description="Deterministic automation rules for triage and notifications."
        />
        <EmptyState
          icon={Info}
          title="No organization selected"
          description="Select an organization to manage its automation rules."
        />
      </div>
    );
  }

  if (!canManage && !canTestPerm) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <PageHeader
          title={PAGE_TITLE}
          description="Deterministic automation rules for triage and notifications."
        />
        <EmptyState
          icon={AlertTriangle}
          title="Automation rules are not available for your role"
          description="Your current permissions do not include managing or testing automation rules in this organization."
        />
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title={PAGE_TITLE}
        description={
          currentOrg
            ? `Automation rules in ${currentOrg.name}. Rules run deterministically against requests and can set category/priority, notify members, escalate, or suggest technicians.`
            : 'Automation rules for the selected organization.'
        }
      >
        {canManage ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => {
              setCreating(true);
              setEditingRuleId(null);
              setForm(formDefaults);
            }}
          >
            <Plus aria-hidden /> Add rule
          </Button>
        ) : null}
      </PageHeader>

      {rulesLoading ? (
        <div className="flex flex-col gap-2" role="status" aria-label="Loading automation rules">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-20 animate-pulse rounded-lg bg-surface-hover" />
          ))}
        </div>
      ) : rules.length === 0 ? (
        <EmptyState
          icon={ClipboardList}
          title="No automation rules yet"
          description={
            canManage
              ? 'Add your first rule to automate triage (category/priority defaults), notifications, escalations, and technician suggestions.'
              : 'No automation rules have been configured for this organization yet.'
          }
        >
          {canManage ? (
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setCreating(true);
                setForm(formDefaults);
              }}
            >
              Add rule
            </Button>
          ) : null}
        </EmptyState>
      ) : (
        <ul
          className="min-w-0 divide-y divide-border border-y border-border"
          aria-label="Automation rules"
        >
          {rules.map((rule) => {
            const isEditing = editingRuleId === rule.id;
            const isTesting = testingRuleId === rule.id;
            const editingForm = isEditing ? form : null;
            return (
              <li key={rule.id} className="pb-4">
                <Card className="min-w-0">
                  <CardHeader className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
                    <div className="flex items-start gap-2">
                      <CardTitle className="text-base font-semibold">{rule.name}</CardTitle>
                      {rule.isActive ? null : (
                        <span className="rounded-md bg-surface-hover px-2 py-0.5 text-xs font-medium text-text-muted">
                          Inactive
                        </span>
                      )}
                    </div>
                    <Badge tone={badgeForPriority(rule.priority.toString())}>
                      Priority {rule.priority}
                    </Badge>
                  </CardHeader>
                  <CardContent className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3">
                    <div className="flex flex-col gap-1.5">
                      <span className="text-xs font-medium text-text-muted">Trigger</span>
                      <span className="text-sm">{triggerLabel(rule.trigger)}</span>
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <span className="text-xs font-medium text-text-muted">Condition</span>
                      <span
                        className="text-sm text-text-secondary truncate"
                        title={conditionSummary(rule.condition)}
                      >
                        {conditionSummary(rule.condition)}
                      </span>
                    </div>
                    <div className="flex flex-col gap-1.5 sm:col-span-2">
                      <span className="text-xs font-medium text-text-muted">Actions</span>
                      <div className="flex flex-wrap gap-1.5">
                        {Array.isArray(rule.actions)
                          ? rule.actions.map((action, i) => (
                              <Badge
                                key={i}
                                tone="neutral"
                                className="text-xs border border-border/60"
                              >
                                {actionSummary(action)}
                              </Badge>
                            ))
                          : null}
                      </div>
                    </div>
                  </CardContent>
                  {isEditing ? (
                    <CardContent className="pt-3">
                      <form
                        onSubmit={(e) => handleUpdate(rule.id, e)}
                        className="grid grid-cols-1 sm:grid-cols-2 gap-3"
                      >
                        <div className="flex flex-col gap-1.5">
                          <label htmlFor={`rule-name-${rule.id}`} className="text-sm font-medium">
                            Name
                          </label>
                          <Input
                            id={`rule-name-${rule.id}`}
                            value={editingForm?.name ?? rule.name}
                            onChange={(e) => setForm({ ...form, name: e.target.value })}
                            disabled={!canManage}
                          />
                        </div>
                        <div className="flex flex-col gap-1.5">
                          <label
                            htmlFor={`rule-trigger-${rule.id}`}
                            className="text-sm font-medium"
                          >
                            Trigger
                          </label>
                          <select
                            id={`rule-trigger-${rule.id}`}
                            className={selectClassName}
                            value={editingForm?.trigger ?? rule.trigger}
                            onChange={(e) => setForm({ ...form, trigger: e.target.value })}
                            disabled={!canManage}
                          >
                            {automationTriggerValues.map((t) => (
                              <option key={t} value={t}>
                                {triggerLabel(t)}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="sm:col-span-2 flex flex-col gap-1.5">
                          <label className="text-sm font-medium">Condition (JSON)</label>
                          <textarea
                            className="h-32 min-w-0 font-mono text-xs border rounded-lg p-2"
                            value={editingForm?.condition ?? JSON.stringify(rule.condition)}
                            onChange={(e) => setForm({ ...form, condition: e.target.value })}
                            disabled={!canManage}
                            placeholder='{"field": "category", "operator": "equals", "value": "hvac"}'
                          />
                        </div>
                        <div className="sm:col-span-2 flex flex-col gap-1.5">
                          <label className="text-sm font-medium">Actions (JSON array)</label>
                          <textarea
                            className="h-48 min-w-0 font-mono text-xs border rounded-lg p-2"
                            value={editingForm?.actions ?? JSON.stringify(rule.actions)}
                            onChange={(e) => setForm({ ...form, actions: e.target.value })}
                            disabled={!canManage}
                            placeholder='[{"action": "set_priority", "priority": "high", "source": "automated"}]'
                          />
                        </div>
                        <div className="flex flex-col gap-1.5">
                          <label
                            htmlFor={`rule-priority-${rule.id}`}
                            className="text-sm font-medium"
                          >
                            Priority
                          </label>
                          <Input
                            id={`rule-priority-${rule.id}`}
                            type="number"
                            value={editingForm?.priority ?? String(rule.priority)}
                            onChange={(e) => setForm({ ...form, priority: e.target.value })}
                            disabled={!canManage}
                          />
                        </div>
                        <div className="flex items-center gap-2">
                          <input
                            id={`rule-active-${rule.id}`}
                            type="checkbox"
                            checked={editingForm?.isActive ?? rule.isActive}
                            onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
                            disabled={!canManage}
                          />
                          <label htmlFor={`rule-active-${rule.id}`} className="text-sm">
                            Active
                          </label>
                        </div>
                        <div className="flex items-center justify-end gap-2 pt-2 sm:col-span-2">
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            onClick={() => {
                              setEditingRuleId(null);
                              setForm(formDefaults);
                            }}
                            disabled={!canManage}
                          >
                            Cancel
                          </Button>
                          <Button type="submit" disabled={!canManage}>
                            Save rule
                          </Button>
                        </div>
                      </form>
                    </CardContent>
                  ) : null}
                  <CardFooter className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-3">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-text-secondary">
                      <span>Created {new Date(rule.createdAt).toLocaleDateString()}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      {canTestPerm ? (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            setTestingRuleId(isTesting ? null : rule.id);
                            setEditingRuleId(null);
                            setTestSubject('{}');
                            setTestResult(null);
                          }}
                        >
                          {isTesting ? (
                            <ChevronDown size={14} aria-hidden />
                          ) : (
                            <Play size={14} aria-hidden />
                          )}
                          {isTesting ? ' Hide test' : ' Test rule'}
                        </Button>
                      ) : null}
                      {canManage ? (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            setEditingRuleId(isEditing ? null : rule.id);
                            setTestingRuleId(null);
                            setForm({
                              name: rule.name,
                              trigger: rule.trigger,
                              condition: JSON.stringify(rule.condition),
                              actions: JSON.stringify(rule.actions),
                              priority: String(rule.priority),
                              isActive: rule.isActive,
                            });
                          }}
                        >
                          {isEditing ? (
                            <> Cancel edit</>
                          ) : (
                            <>
                              <Edit3 size={14} aria-hidden /> Edit
                            </>
                          )}
                        </Button>
                      ) : null}
                      {canManage ? (
                        <Button
                          type="button"
                          variant="danger"
                          size="sm"
                          onClick={() => {
                            if (window.confirm(`Delete rule "${rule.name}"?`)) {
                              void deleteMutation.mutateAsync(rule.id).catch(() => undefined);
                            }
                          }}
                        >
                          <Trash2 size={14} aria-hidden />
                        </Button>
                      ) : null}
                      <button
                        type="button"
                        className="min-h-10 flex items-center gap-2 rounded-md border border-transparent px-3 text-sm font-medium transition-colors hover:bg-surface-hover hover:text-foreground"
                        onClick={() => {
                          const next = !rule.isActive;
                          if (
                            next ||
                            window.confirm(
                              'Deactivating a rule stops it from matching future events. Continue?',
                            )
                          ) {
                            void updateMutation
                              .mutateAsync({
                                ruleId: rule.id,
                                body: { isActive: next, expectedVersion: 1 },
                              })
                              .catch(() => undefined);
                          }
                        }}
                      >
                        {rule.isActive ? (
                          <>
                            <ToggleRight size={14} aria-hidden />
                            Deactivate
                          </>
                        ) : (
                          <>
                            <ToggleLeft size={14} aria-hidden />
                            Activate
                          </>
                        )}
                      </button>
                    </div>
                  </CardFooter>
                </Card>

                {isTesting && canTestPerm ? (
                  <Card className="mt-3 min-w-0">
                    <CardHeader className="flex items-start gap-2">
                      <Info className="size-4 shrink-0" aria-hidden />
                      <CardTitle>Test rule against a subject</CardTitle>
                    </CardHeader>
                    <CardContent className="pt-3">
                      <div className="flex flex-col gap-3">
                        <div className="flex flex-col gap-1.5">
                          <label className="text-sm font-medium">Subject (JSON)</label>
                          <textarea
                            className="h-48 min-w-0 font-mono text-xs border rounded-lg p-2"
                            value={testSubject}
                            onChange={(e) => setTestSubject(e.target.value)}
                            placeholder='{"category": "hvac", "priority": "medium", "status": "open"}'
                          />
                        </div>
                        <div className="flex items-center gap-2">
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            onClick={() => handleTest(rule.id)}
                            disabled={testMutation.isPending}
                          >
                            {testMutation.isPending ? 'Testing…' : 'Run dry-run'}
                          </Button>
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            onClick={() => setTestingRuleId(null)}
                          >
                            Cancel
                          </Button>
                        </div>
                      </div>
                      {testResult && (
                        <div className="mt-3 p-3 rounded-lg border bg-surface-hover">
                          <div className="flex items-start gap-2 mb-1">
                            <span
                              className={`flex size-3.5 shrink-0 items-center justify-center rounded-full font-bold ${
                                testResult.matched
                                  ? 'bg-green/10 text-green'
                                  : 'bg-amber/10 text-amber'
                              }`}
                            >
                              {testResult.matched ? '✓' : '✗'}
                            </span>
                            <span className="text-sm font-medium">
                              {testResult.matched ? 'Rule matched' : 'Rule did not match'}
                            </span>
                          </div>
                          <div className="text-xs text-text-secondary">
                            Matched actions: {testResult.matchedActions.length}
                            {testResult.matchedActions.length > 0 ? (
                              <ul className="mt-1 text-sm text-text-secondary list-disc list-inside">
                                {testResult.matchedActions.map((m, i) => (
                                  <li key={i}>
                                    {typeof m === 'object' && m !== null && 'name' in m
                                      ? String((m as { name: string }).name)
                                      : String(m)}
                                  </li>
                                ))}
                              </ul>
                            ) : null}
                          </div>
                        </div>
                      )}
                    </CardContent>
                  </Card>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      {creating && canManage ? (
        <Card className="min-w-0">
          <CardHeader className="flex items-start gap-2">
            <Plus className="size-4 shrink-0" aria-hidden />
            <CardTitle>Create automation rule</CardTitle>
          </CardHeader>
          <CardContent className="pt-3">
            <form onSubmit={handleSubmit} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="rule-name-new" className="text-sm font-medium">
                  Name
                </label>
                <Input
                  id="rule-name-new"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="rule-trigger-new" className="text-sm font-medium">
                  Trigger
                </label>
                <select
                  id="rule-trigger-new"
                  className={selectClassName}
                  value={form.trigger}
                  onChange={(e) => setForm({ ...form, trigger: e.target.value })}
                >
                  {automationTriggerValues.map((t) => (
                    <option key={t} value={t}>
                      {triggerLabel(t)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2 flex flex-col gap-1.5">
                <label className="text-sm font-medium">Condition (JSON)</label>
                <textarea
                  className="h-32 min-w-0 font-mono text-xs border rounded-lg p-2"
                  value={form.condition}
                  onChange={(e) => setForm({ ...form, condition: e.target.value })}
                  placeholder='{"and": [{"field": "category", "operator": "equals", "value": "hvac"}, {"field": "priority", "operator": "equals", "value": "high"}]}'
                />
              </div>
              <div className="sm:col-span-2 flex flex-col gap-1.5">
                <label className="text-sm font-medium">Actions (JSON array)</label>
                <textarea
                  className="h-48 min-w-0 font-mono text-xs border rounded-lg p-2"
                  value={form.actions}
                  onChange={(e) => setForm({ ...form, actions: e.target.value })}
                  placeholder='[{"action": "set_priority", "priority": "high", "source": "automated"}, {"action": "notify", "type": "request.status_changed", "title": "Priority changed", "recipientRole": "facility_manager"}]'
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="rule-priority-new" className="text-sm font-medium">
                  Priority
                </label>
                <Input
                  id="rule-priority-new"
                  type="number"
                  value={form.priority}
                  onChange={(e) => setForm({ ...form, priority: e.target.value })}
                />
              </div>
              <div className="flex items-center gap-2">
                <input
                  id="rule-active-new"
                  type="checkbox"
                  checked={form.isActive}
                  onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
                />
                <label htmlFor="rule-active-new" className="text-sm">
                  Active
                </label>
              </div>
              <div className="flex items-center justify-end gap-2 pt-2 sm:col-span-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setCreating(false);
                    setForm(formDefaults);
                  }}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={createMutation.isPending}>
                  {createMutation.isPending ? 'Creating…' : 'Create rule'}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
