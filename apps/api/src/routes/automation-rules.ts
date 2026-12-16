import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import {
  PERMISSIONS,
  createAutomationRuleRequestSchema,
  evaluateCondition,
  testAutomationRuleRequestSchema,
  updateAutomationRuleRequestSchema,
} from '@fixflow/shared';
import type { Context } from 'hono';
import type { AppEnv } from '../env.js';
import type { AppDeps } from '../deps.js';
import { AppError, failureBody, successBody } from '../lib/errors.js';
import { requireAuth, requirePermission, tenantContext } from '../middleware/auth.js';
import { clientIp } from '../middleware/rate-limit.js';
import type { AutomationRulesStore } from '../services/automation/store.js';
import { slaSweep } from '../services/automation/sla-sweep.js';

/**
 * Phase 7 automation-rules routes (mounted at /api/v1/automation/rules).
 * All reads/writes scoped by organization_id (tenant isolation).
 * Mutations require automation.rules.manage; dry-run test requires
 * automation.rules.test.
 */

const rejectValidation = (
  details: Array<{ path: string; message: string }>,
  requestId: string,
  c: { json: (body: unknown, status: number) => Response },
): Response =>
  c.json(failureBody('validation_error', 'Validation failed', requestId, details), 422);

const validate = <T extends z.ZodTypeAny>(schema: T) =>
  zValidator('json', schema, (result, c) => {
    if (!result.success) {
      return rejectValidation(
        result.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
        c.get('requestId'),
        c,
      );
    }
  });

const uuidParam = z.uuid();

function getAutomationStore(deps: AppDeps, c: Context<AppEnv>): AutomationRulesStore {
  const store = deps.getAutomationRulesStore?.(c.env) ?? null;
  if (!store) {
    throw new AppError('database_unavailable', 'Database is not configured', 503);
  }
  return store;
}

export function automationRulesRoutes(deps: AppDeps) {
  const routes = new Hono<AppEnv>();
  routes.use('*', requireAuth(deps), tenantContext(deps));

  // ---------- List automation rules ----------

  routes.get('/', requirePermission(PERMISSIONS.automationRulesManage), async (c) => {
    const tenant = c.get('tenant')!;
    const store = getAutomationStore(deps, c);
    const parsed = z
      .object({
        trigger: z
          .enum([
            'request_submitted',
            'request_created',
            'sla_breach',
            'schedule_due',
            'manual_test',
          ])
          .optional(),
        isActive: z.coerce.boolean().optional(),
        q: z.string().trim().max(100).optional(),
      })
      .safeParse(c.req.query());
    if (!parsed.success) {
      return rejectValidation(
        parsed.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
        c.get('requestId'),
        c,
      );
    }
    const { items, total } = await store.listRules({
      organizationId: tenant.organization.id,
      filters: {
        trigger: parsed.data.trigger,
        isActive: parsed.data.isActive,
        q: parsed.data.q,
      },
    });
    return c.json(successBody({ items, total }, c.get('requestId')));
  });

  // ---------- Get automation rule ----------

  routes.get('/:ruleId', requirePermission(PERMISSIONS.automationRulesManage), async (c) => {
    const tenant = c.get('tenant')!;
    const store = getAutomationStore(deps, c);
    if (!uuidParam.safeParse(c.req.param('ruleId')).success) {
      throw new AppError('not_found', 'Automation rule not found', 404);
    }
    const rule = await store.getRule(tenant.organization.id, c.req.param('ruleId'));
    if (!rule) {
      throw new AppError('not_found', 'Automation rule not found', 404);
    }
    return c.json(successBody(rule, c.get('requestId')));
  });

  // ---------- Create automation rule ----------

  routes.post(
    '/',
    requirePermission(PERMISSIONS.automationRulesManage),
    validate(createAutomationRuleRequestSchema),
    async (c) => {
      const tenant = c.get('tenant')!;
      const body = c.req.valid('json');
      const store = getAutomationStore(deps, c);
      const outcome = await store.createRule({
        organizationId: tenant.organization.id,
        name: body.name,
        trigger: body.trigger,
        condition: body.condition,
        actions: body.actions,
        priority: body.priority,
        isActive: body.isActive,
        actor: {
          userId: c.get('user')!.id,
          membershipId: tenant.membership?.id ?? null,
          name: null,
          ipAddress: clientIp(c),
        },
      });
      if (outcome.result === 'not_found') {
        throw new AppError('not_found', 'Organization not found', 404);
      }
      return c.json(successBody(outcome.rule, c.get('requestId')), 201);
    },
  );

  // ---------- Update automation rule ----------

  routes.patch(
    '/:ruleId',
    requirePermission(PERMISSIONS.automationRulesManage),
    validate(updateAutomationRuleRequestSchema),
    async (c) => {
      const tenant = c.get('tenant')!;
      const body = c.req.valid('json');
      const store = getAutomationStore(deps, c);
      if (!uuidParam.safeParse(c.req.param('ruleId')).success) {
        throw new AppError('not_found', 'Automation rule not found', 404);
      }
      const outcome = await store.updateRule({
        organizationId: tenant.organization.id,
        ruleId: c.req.param('ruleId'),
        name: body.name,
        trigger: body.trigger,
        condition: body.condition,
        actions: body.actions,
        priority: body.priority,
        isActive: body.isActive,
        expectedVersion: body.expectedVersion,
        actor: {
          userId: c.get('user')!.id,
          membershipId: tenant.membership?.id ?? null,
          name: null,
          ipAddress: clientIp(c),
        },
      });
      if (outcome.result === 'not_found') {
        throw new AppError('not_found', 'Automation rule not found', 404);
      }
      if (outcome.result === 'version_conflict') {
        throw new AppError(
          'conflict',
          'Automation rule was changed by someone else. Reload and retry.',
          409,
        );
      }
      return c.json(successBody(outcome.rule, c.get('requestId')));
    },
  );

  // ---------- Delete automation rule (soft delete) ----------

  routes.delete('/:ruleId', requirePermission(PERMISSIONS.automationRulesManage), async (c) => {
    const tenant = c.get('tenant')!;
    const store = getAutomationStore(deps, c);
    if (!uuidParam.safeParse(c.req.param('ruleId')).success) {
      throw new AppError('not_found', 'Automation rule not found', 404);
    }
    const outcome = await store.deleteRule(tenant.organization.id, c.req.param('ruleId'));
    if (outcome.result === 'not_found') {
      throw new AppError('not_found', 'Automation rule not found', 404);
    }
    if (outcome.result === 'version_conflict') {
      throw new AppError(
        'conflict',
        'Automation rule was changed by someone else. Reload and retry.',
        409,
      );
    }
    return c.json(successBody(outcome.rule, c.get('requestId')));
  });

  // ---------- Test automation rule (dry-run) ----------

  routes.post(
    '/test',
    requirePermission(PERMISSIONS.automationRulesTest),
    validate(testAutomationRuleRequestSchema),
    async (c) => {
      const tenant = c.get('tenant')!;
      const store = getAutomationStore(deps, c);
      const body = c.req.valid('json');
      const rules = await store.listRules({
        organizationId: tenant.organization.id,
        filters: { trigger: body.trigger, isActive: true },
      });
      const matchedActions: Array<Record<string, unknown>> = [];
      for (const rule of rules.items) {
        const result = evaluateCondition(rule.condition, body.subject);
        if (result.matched) {
          for (const action of rule.actions as unknown[]) {
            matchedActions.push(action as Record<string, unknown>);
          }
        }
      }
      return c.json(
        successBody(
          {
            matched: matchedActions.length > 0,
            matchedActions,
          },
          c.get('requestId'),
        ),
      );
    },
  );

  // ---------- SLA sweep (cron/on-demand) ----------

  const slaSweepRequestSchema = z.object({
    organizationId: z.uuid().optional(),
  });

  routes.post(
    '/sla-sweep',
    requirePermission(PERMISSIONS.slaPoliciesManage),
    validate(slaSweepRequestSchema),
    async (c) => {
      const tenant = c.get('tenant')!;
      const body = c.req.valid('json');
      const databaseUrl = c.env.DATABASE_URL;
      if (!databaseUrl) {
        throw new AppError('database_unavailable', 'Database is not configured', 503);
      }
      const result = await slaSweep(databaseUrl, {
        organizationId: body.organizationId ?? tenant.organization.id,
      });
      return c.json(successBody(result, c.get('requestId')));
    },
  );

  return routes;
}
