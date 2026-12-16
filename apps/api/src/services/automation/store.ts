import { and, count, desc, eq, ilike } from 'drizzle-orm';
import { SQL, sql } from 'drizzle-orm';
import type { FixFlowDb } from '@fixflow/db';
import { automationRules, organizations, user } from '@fixflow/db';
import type {
  AutomationRuleResponse,
  CreateAutomationRuleRequest,
  UpdateAutomationRuleRequest,
} from '@fixflow/shared';

/**
 * Phase 7 automation-rules persistence port (docs/DEVELOPMENT_ROADMAP.md Phase 7).
 * Production implementation talks to Neon via Drizzle. Every mutation is a
 * single SQL statement so statement atomicity holds on the neon-http driver
 * (ADR-0015), mirroring services/preventive-maintenance/store.ts.
 */

export interface AutomationRuleView {
  id: string;
  organizationId: string;
  name: string;
  trigger: string;
  condition: Record<string, unknown>;
  actions: Array<Record<string, unknown>>;
  priority: number;
  isActive: boolean;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface AutomationRuleListFilters {
  trigger?: string | undefined;
  isActive?: boolean | undefined;
  q?: string | undefined;
}

export interface AutomationRuleActor {
  userId: string;
  membershipId: string | null;
  name: string | null;
  ipAddress?: string | null;
}

export type AutomationRuleMutationResult =
  | { result: 'updated'; rule: AutomationRuleView }
  | { result: 'not_found' }
  | { result: 'version_conflict' };

export interface AutomationRulesStore {
  getRule(organizationId: string, ruleId: string): Promise<AutomationRuleView | null>;
  listRules(args: {
    organizationId: string;
    filters: AutomationRuleListFilters;
  }): Promise<{ items: AutomationRuleView[]; total: number }>;
  createRule(args: {
    organizationId: string;
    name: string;
    trigger: string;
    condition: Record<string, unknown>;
    actions: Array<Record<string, unknown>>;
    priority: number;
    isActive: boolean;
    actor: AutomationRuleActor;
  }): Promise<AutomationRuleMutationResult & { rule: AutomationRuleView }>;
  updateRule(args: {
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
  }): Promise<AutomationRuleMutationResult>;
  deleteRule(organizationId: string, ruleId: string): Promise<AutomationRuleMutationResult>;
}

function rowsOf(result: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(result)) return result as Array<Record<string, unknown>>;
  const rows = (result as { rows?: unknown })?.rows;
  return Array.isArray(rows) ? (rows as Array<Record<string, unknown>>) : [];
}

function toDate(value: unknown): Date | null {
  if (value === null || value === undefined) return null;
  return value instanceof Date ? value : new Date(String(value));
}

function nullableString(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}

function ruleViewFromRow(row: Record<string, unknown>): AutomationRuleView {
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    name: String(row.name),
    trigger: String(row.trigger),
    condition: (row.condition as Record<string, unknown>) ?? {},
    actions: (Array.isArray(row.actions)
      ? (row.actions as Array<Record<string, unknown>>)
      : []) as Array<Record<string, unknown>>,
    priority: Number(row.priority),
    isActive: Boolean(row.is_active),
    createdBy: nullableString(row.created_by),
    createdAt: toDate(row.created_at) ?? new Date(),
    updatedAt: toDate(row.updated_at) ?? new Date(),
  };
}

export function createDrizzleAutomationRulesStore(db: FixFlowDb): AutomationRulesStore {
  async function ruleExists(organizationId: string, ruleId: string): Promise<boolean> {
    const [row] = await db
      .select({ id: automationRules.id })
      .from(automationRules)
      .where(
        and(eq(automationRules.organizationId, organizationId), eq(automationRules.id, ruleId)),
      )
      .limit(1);
    return Boolean(row);
  }

  async function getOne(organizationId: string, ruleId: string) {
    const rows = await db
      .select({
        rule: automationRules,
        creatorName: user.name,
      })
      .from(automationRules)
      .leftJoin(user, eq(automationRules.createdBy, user.id))
      .where(
        and(eq(automationRules.organizationId, organizationId), eq(automationRules.id, ruleId)),
      )
      .limit(1);
    const row = rows[0];
    if (!row) return null;
    return ruleViewFromRow({
      ...row.rule,
      createdBy: nullableString(row.creatorName),
    } as Record<string, unknown>);
  }

  return {
    async getRule(organizationId, ruleId) {
      return getOne(organizationId, ruleId);
    },

    async listRules(args) {
      const conditions = [eq(automationRules.organizationId, args.organizationId)];
      if (args.filters.trigger) {
        conditions.push(eq(automationRules.trigger, args.filters.trigger));
      }
      if (args.filters.isActive !== undefined) {
        conditions.push(eq(automationRules.isActive, args.filters.isActive));
      }
      if (args.filters.q) {
        const pattern = `%${args.filters.q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
        conditions.push(ilike(automationRules.name, pattern));
      }
      const where = and(...conditions);
      const [totalRow] = await db.select({ value: count() }).from(automationRules).where(where);
      const rows = await db
        .select({
          rule: automationRules,
          creatorName: user.name,
        })
        .from(automationRules)
        .leftJoin(user, eq(automationRules.createdBy, user.id))
        .where(where)
        .orderBy(desc(automationRules.priority), desc(automationRules.createdAt));
      const items: AutomationRuleView[] = rows.map((r) =>
        ruleViewFromRow({
          ...r.rule,
          createdBy: nullableString(r.creatorName),
        } as Record<string, unknown>),
      );
      return { items, total: Number(totalRow?.value ?? 0) };
    },

    async createRule(args) {
      const rows = rowsOf(
        await db.execute(sql`
          INSERT INTO automation_rules
            (id, organization_id, name, trigger, condition, actions, priority,
             is_active, created_by, created_at, updated_at)
          VALUES
            (gen_random_uuid(), ${args.organizationId}, ${args.name}, ${args.trigger},
             ${JSON.stringify(args.condition)}::jsonb,
             ${JSON.stringify(args.actions)}::jsonb,
             ${args.priority}, ${args.isActive}, ${args.actor.userId}, now(), now())
          RETURNING *
        `),
      );
      const first = rows[0];
      if (!first) throw new Error('create_automation_rule_failed');
      return {
        result: 'updated',
        rule: ruleViewFromRow({
          ...first,
          createdBy: nullableString(args.actor.userId),
        }),
      };
    },

    async updateRule(args) {
      const setParts: Array<SQL> = [];
      if (args.name !== undefined) {
        setParts.push(sql`name = ${args.name}`);
      }
      if (args.trigger !== undefined) {
        setParts.push(sql`trigger = ${args.trigger}`);
      }
      if (args.condition !== undefined) {
        setParts.push(sql`condition = ${JSON.stringify(args.condition)}::jsonb`);
      }
      if (args.actions !== undefined) {
        setParts.push(sql`actions = ${JSON.stringify(args.actions)}::jsonb`);
      }
      if (args.priority !== undefined) {
        setParts.push(sql`priority = ${args.priority}`);
      }
      if (args.isActive !== undefined) {
        setParts.push(sql`is_active = ${args.isActive}`);
      }
      setParts.push(sql`version = version + 1`);
      setParts.push(sql`updated_at = now()`);

      const rows = rowsOf(
        await db.execute(sql`
          WITH updated AS (
            UPDATE automation_rules r
            SET ${sql.join(setParts, sql`, `)}
            WHERE r.id = ${args.ruleId}
              AND r.organization_id = ${args.organizationId}
              AND r.version = ${args.expectedVersion}
            RETURNING r.*
          )
          SELECT u.*, u2.name AS creator_name
          FROM updated u
          LEFT JOIN "user" u2 ON u2.id = u.created_by
        `),
      );
      const first = rows[0];
      if (!first) {
        const found = await ruleExists(args.organizationId, args.ruleId);
        return found ? { result: 'version_conflict' } : { result: 'not_found' };
      }
      return {
        result: 'updated',
        rule: ruleViewFromRow({
          ...first,
          createdBy: nullableString(first.creator_name),
        }),
      };
    },

    async deleteRule(organizationId, ruleId) {
      const [rule] = await db
        .select({ id: automationRules.id, version: automationRules.version })
        .from(automationRules)
        .where(
          and(eq(automationRules.organizationId, organizationId), eq(automationRules.id, ruleId)),
        )
        .limit(1);
      if (!rule) return { result: 'not_found' };

      const rows = rowsOf(
        await db.execute(sql`
          UPDATE automation_rules r
          SET is_active = false, version = r.version + 1, updated_at = now()
          WHERE r.id = ${ruleId}
            AND r.organization_id = ${organizationId}
            AND r.is_active = true
          RETURNING r.*
        `),
      );
      const first = rows[0];
      if (!first) return { result: 'not_found' };
      return {
        result: 'updated',
        rule: ruleViewFromRow({
          ...first,
          createdBy: null,
        }),
      };
    },
  };
}
