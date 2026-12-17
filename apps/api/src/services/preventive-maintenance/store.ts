import { and, count, desc, eq, ilike } from 'drizzle-orm';
import { SQL, sql } from 'drizzle-orm';
import type { FixFlowDb } from '@fixflow/db';
import {
  assets,
  maintenanceCategories,
  maintenanceSchedules,
  organizations,
  slaPolicies,
} from '@fixflow/db';
import { computeNextDueAt } from '@fixflow/shared';
import type { PMCadence } from '@fixflow/shared';

/**
 * Phase 6 preventive maintenance persistence port (docs/PHASE_6_DOMAIN_DESIGN.md).
 * Production implementation talks to Neon via Drizzle. Every mutation is a
 * single SQL statement so statement atomicity holds on the neon-http driver
 * (ADR-0015), mirroring services/work-orders/store.ts.
 *
 * Occurrence generation creates work orders and advances next_due_at
 * atomically under optimistic concurrency (expectedVersion). Work order
 * linkage to the schedule is recorded in audit_logs metadata (no
 * maintenance_schedule_id column on work_orders until Phase 7).
 */

export interface PreventiveMaintenanceView {
  id: string;
  organizationId: string;
  assetId: string;
  assetTag: string | null;
  assetName: string | null;
  name: string;
  cadence: PMCadence;
  intervalDays: number | null;
  nextDueAt: Date;
  lastGeneratedAt: Date | null;
  categoryId: string | null;
  categoryName: string | null;
  slaPolicyId: string | null;
  slaPolicyName: string | null;
  isActive: boolean;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface MaintenanceCategoryView {
  id: string;
  organizationId: string;
  name: string;
  description: string | null;
  defaultPriority: string | null;
  slaPolicyId: string | null;
  isActive: boolean;
  sortOrder: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface SlaPolicyView {
  id: string;
  organizationId: string;
  name: string;
  priority: string | null;
  categoryId: string | null;
  categoryName: string | null;
  responseHours: number | null;
  resolutionHours: number | null;
  escalationHours: number | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface PreventiveMaintenanceListFilters {
  assetId?: string | undefined;
  cadence?: PMCadence | undefined;
  isActive?: boolean | undefined;
  q?: string | undefined;
}

export interface PmActor {
  userId: string;
  membershipId: string | null;
  name: string | null;
  ipAddress?: string | null;
}

export type PmMutationResult =
  | {
      result: 'updated';
      schedule: PreventiveMaintenanceView | MaintenanceCategoryView | SlaPolicyView;
    }
  | { result: 'not_found' }
  | { result: 'version_conflict' };

export interface PreventiveMaintenanceStore {
  getSchedule(
    organizationId: string,
    scheduleId: string,
  ): Promise<PreventiveMaintenanceView | null>;
  listSchedules(args: {
    organizationId: string;
    filters: PreventiveMaintenanceListFilters;
    limit: number;
    offset: number;
  }): Promise<{ items: PreventiveMaintenanceView[]; total: number }>;
  createSchedule(args: {
    organizationId: string;
    assetId: string;
    name: string;
    cadence: PMCadence;
    intervalDays: number | null;
    nextDueAt: Date;
    categoryId: string | null;
    slaPolicyId: string | null;
    actor: PmActor;
  }): Promise<PmMutationResult & { schedule: PreventiveMaintenanceView }>;
  updateSchedule(args: {
    organizationId: string;
    scheduleId: string;
    assetId?: string | undefined;
    name?: string | undefined;
    cadence?: PMCadence | undefined;
    intervalDays?: number | null | undefined;
    nextDueAt?: Date | undefined;
    categoryId?: string | null | undefined;
    slaPolicyId?: string | null | undefined;
    isActive?: boolean | undefined;
    expectedVersion: number;
    actor: PmActor;
  }): Promise<PmMutationResult>;
  deleteSchedule(organizationId: string, scheduleId: string): Promise<PmMutationResult>;
  generateOccurrence(args: {
    organizationId: string;
    scheduleId: string;
    expectedVersion: number;
    workOrderTitle?: string | undefined;
    idempotencyKey?: string | null | undefined;
    actor: PmActor;
  }): Promise<
    | { result: 'generated'; workOrderId: string; workOrderNumber: string }
    | { result: 'not_found' }
    | { result: 'version_conflict' }
    | { result: 'not_due' }
  >;
  // Maintenance categories
  getMaintenanceCategory(
    organizationId: string,
    categoryId: string,
  ): Promise<MaintenanceCategoryView | null>;
  listMaintenanceCategories(args: {
    organizationId: string;
    isActive?: boolean | undefined;
    q?: string | undefined;
    limit: number;
    offset: number;
  }): Promise<{ items: MaintenanceCategoryView[]; total: number }>;
  createMaintenanceCategory(args: {
    organizationId: string;
    name: string;
    description: string | null;
    defaultPriority: string | null;
    slaPolicyId: string | null;
    sortOrder: number;
    actor: PmActor;
  }): Promise<PmMutationResult & { schedule: MaintenanceCategoryView }>;
  updateMaintenanceCategory(args: {
    organizationId: string;
    categoryId: string;
    name?: string | undefined;
    description?: string | null | undefined;
    defaultPriority?: string | null | undefined;
    slaPolicyId?: string | null | undefined;
    isActive?: boolean | undefined;
    sortOrder?: number | undefined;
    expectedVersion: number;
    actor: PmActor;
  }): Promise<PmMutationResult>;
  deleteMaintenanceCategory(organizationId: string, categoryId: string): Promise<PmMutationResult>;
  // SLA policies
  getSlaPolicy(organizationId: string, policyId: string): Promise<SlaPolicyView | null>;
  listSlaPolicies(args: {
    organizationId: string;
    isActive?: boolean | undefined;
    q?: string | undefined;
    limit: number;
    offset: number;
  }): Promise<{ items: SlaPolicyView[]; total: number }>;
  createSlaPolicy(args: {
    organizationId: string;
    name: string;
    priority: string | null;
    categoryId: string | null;
    responseHours: number | null;
    resolutionHours: number | null;
    escalationHours: number | null;
    isActive: boolean;
    actor: PmActor;
  }): Promise<PmMutationResult & { schedule: SlaPolicyView }>;
  updateSlaPolicy(args: {
    organizationId: string;
    policyId: string;
    name?: string | undefined;
    priority?: string | null | undefined;
    categoryId?: string | null | undefined;
    responseHours?: number | null | undefined;
    resolutionHours?: number | null | undefined;
    escalationHours?: number | null | undefined;
    isActive?: boolean | undefined;
    expectedVersion: number;
    actor: PmActor;
  }): Promise<PmMutationResult>;
  deleteSlaPolicy(organizationId: string, policyId: string): Promise<PmMutationResult>;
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

function pmViewFromRow(row: Record<string, unknown>): PreventiveMaintenanceView {
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    assetId: String(row.asset_id),
    assetTag: nullableString(row.asset_tag),
    assetName: nullableString(row.asset_name),
    name: String(row.name),
    cadence: String(row.cadence) as PMCadence,
    intervalDays: nullableNumber(row.interval_days),
    nextDueAt: toDate(row.next_due_at) ?? new Date(),
    lastGeneratedAt: toDate(row.last_generated_at),
    categoryId: nullableString(row.category_id),
    categoryName: nullableString(row.category_name),
    slaPolicyId: nullableString(row.sla_policy_id),
    slaPolicyName: nullableString(row.sla_policy_name),
    isActive: Boolean(row.is_active),
    version: Number(row.version),
    createdAt: toDate(row.created_at) ?? new Date(),
    updatedAt: toDate(row.updated_at) ?? new Date(),
  };
}

function nullableNumber(value: unknown): number | null {
  return value === null || value === undefined ? null : Number(value);
}

export function createDrizzlePreventiveMaintenanceStore(db: FixFlowDb): PreventiveMaintenanceStore {
  async function scheduleExists(organizationId: string, scheduleId: string): Promise<boolean> {
    const [row] = await db
      .select({ id: maintenanceSchedules.id })
      .from(maintenanceSchedules)
      .where(
        and(
          eq(maintenanceSchedules.organizationId, organizationId),
          eq(maintenanceSchedules.id, scheduleId),
        ),
      )
      .limit(1);
    return Boolean(row);
  }

  async function referencedByWorkOrders(
    organizationId: string,
    scheduleId: string,
  ): Promise<boolean> {
    const [row] = await db
      .select({ value: count() })
      .from(sql`work_orders`)
      .where(
        and(
          sql`work_orders.organization_id = ${organizationId}`,
          // No schedule_id column on work_orders in Phase 6; check via
          // audit_logs metadata instead.
          sql`EXISTS (SELECT 1 FROM audit_logs al WHERE al.entity_type = 'maintenance_schedule' AND al.entity_id = ${scheduleId} AND al.organization_id = ${organizationId} AND al.action = 'occurrence_generated')`,
        ),
      )
      .limit(1);
    return Number(row?.value ?? 0) > 0;
  }

  async function getOne(organizationId: string, scheduleId: string) {
    const rows = await db
      .select({
        schedule: maintenanceSchedules,
        assetTag: assets.assetTag,
        assetName: assets.name,
        categoryName: maintenanceCategories.name,
        slaPolicyName: slaPolicies.name,
      })
      .from(maintenanceSchedules)
      .leftJoin(assets, eq(maintenanceSchedules.assetId, assets.id))
      .leftJoin(
        maintenanceCategories,
        eq(maintenanceSchedules.categoryId, maintenanceCategories.id),
      )
      .leftJoin(slaPolicies, eq(maintenanceSchedules.slaPolicyId, slaPolicies.id))
      .where(
        and(
          eq(maintenanceSchedules.organizationId, organizationId),
          eq(maintenanceSchedules.id, scheduleId),
        ),
      )
      .limit(1);
    const row = rows[0];
    if (!row) return null;
    return {
      ...row.schedule,
      cadence: String(row.schedule.cadence) as PMCadence,
      assetTag: row.assetTag ?? null,
      assetName: row.assetName ?? null,
      categoryName: row.categoryName ?? null,
      slaPolicyName: row.slaPolicyName ?? null,
    } satisfies PreventiveMaintenanceView;
  }

  async function findOccurrenceByIdempotencyKey(
    organizationId: string,
    scheduleId: string,
    idempotencyKey: string,
  ): Promise<{ result: 'generated'; workOrderId: string; workOrderNumber: string } | null> {
    const rows = rowsOf(
      await db.execute(sql`
        SELECT al.metadata->>'workOrderId' AS work_order_id,
               al.metadata->>'workOrderNumber' AS work_order_number
        FROM audit_logs al
        WHERE al.entity_type = 'maintenance_schedule'
          AND al.entity_id = ${scheduleId}
          AND al.organization_id = ${organizationId}
          AND al.action = 'occurrence_generated'
          AND al.metadata->>'idempotencyKey' = ${idempotencyKey}
        ORDER BY al.created_at DESC
        LIMIT 1
      `),
    );
    const first = rows[0];
    if (!first || !first.work_order_id) return null;
    return {
      result: 'generated',
      workOrderId: String(first.work_order_id),
      workOrderNumber: String(first.work_order_number),
    };
  }

  return {
    async getSchedule(organizationId, scheduleId) {
      return getOne(organizationId, scheduleId);
    },

    async listSchedules(args) {
      const conditions = [eq(maintenanceSchedules.organizationId, args.organizationId)];
      if (args.filters.assetId) {
        conditions.push(eq(maintenanceSchedules.assetId, args.filters.assetId));
      }
      if (args.filters.cadence) {
        conditions.push(eq(maintenanceSchedules.cadence, args.filters.cadence));
      }
      if (args.filters.isActive !== undefined) {
        conditions.push(eq(maintenanceSchedules.isActive, args.filters.isActive));
      }
      if (args.filters.q) {
        const pattern = `%${args.filters.q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
        conditions.push(ilike(maintenanceSchedules.name, pattern));
      }
      const where = and(...conditions);
      const [totalRow] = await db
        .select({ value: count() })
        .from(maintenanceSchedules)
        .where(where);
      const rows = await db
        .select({
          schedule: maintenanceSchedules,
          assetTag: assets.assetTag,
          assetName: assets.name,
          categoryName: maintenanceCategories.name,
          slaPolicyName: slaPolicies.name,
        })
        .from(maintenanceSchedules)
        .leftJoin(assets, eq(maintenanceSchedules.assetId, assets.id))
        .leftJoin(
          maintenanceCategories,
          eq(maintenanceSchedules.categoryId, maintenanceCategories.id),
        )
        .leftJoin(slaPolicies, eq(maintenanceSchedules.slaPolicyId, slaPolicies.id))
        .where(where)
        .orderBy(desc(maintenanceSchedules.createdAt), desc(maintenanceSchedules.id))
        .limit(args.limit)
        .offset(args.offset);
      const items: PreventiveMaintenanceView[] = rows.map((r) => ({
        ...r.schedule,
        cadence: String(r.schedule.cadence) as PMCadence,
        assetTag: r.assetTag ?? null,
        assetName: r.assetName ?? null,
        categoryName: r.categoryName ?? null,
        slaPolicyName: r.slaPolicyName ?? null,
      }));
      return { items, total: Number(totalRow?.value ?? 0) };
    },

    async createSchedule(args) {
      const rows = rowsOf(
        await db.execute(sql`
          INSERT INTO maintenance_schedules
            (id, organization_id, asset_id, name, cadence, interval_days,
             next_due_at, category_id, sla_policy_id, is_active, version, created_at, updated_at)
          VALUES
            (gen_random_uuid(), ${args.organizationId}, ${args.assetId}, ${args.name},
             ${args.cadence}, ${args.intervalDays ?? null}, ${args.nextDueAt.toISOString()},
             ${args.categoryId ?? null}::uuid, ${args.slaPolicyId ?? null}::uuid, true, 1,
             now(), now())
          RETURNING *
        `),
      );
      const first = rows[0];
      if (!first) throw new Error('create_schedule_failed');
      const view = pmViewFromRow({
        ...first,
        assetTag: null,
        assetName: null,
        categoryName: null,
        slaPolicyName: null,
      });
      return { result: 'updated', schedule: view };
    },

    async updateSchedule(args) {
      const setParts: Array<SQL> = [];
      if (args.assetId !== undefined) {
        setParts.push(sql`asset_id = ${args.assetId}`);
      }
      if (args.name !== undefined) {
        setParts.push(sql`name = ${args.name}`);
      }
      if (args.cadence !== undefined) {
        setParts.push(sql`cadence = ${args.cadence}`);
      }
      if (args.intervalDays !== undefined) {
        setParts.push(sql`interval_days = ${args.intervalDays}`);
      }
      if (args.nextDueAt !== undefined) {
        setParts.push(sql`next_due_at = ${args.nextDueAt.toISOString()}`);
      }
      if (args.categoryId !== undefined) {
        setParts.push(sql`category_id = ${args.categoryId}::uuid`);
      }
      if (args.slaPolicyId !== undefined) {
        setParts.push(sql`sla_policy_id = ${args.slaPolicyId}::uuid`);
      }
      if (args.isActive !== undefined) {
        setParts.push(sql`is_active = ${args.isActive}`);
      }
      setParts.push(sql`version = version + 1`);
      setParts.push(sql`updated_at = now()`);

      const rows = rowsOf(
        await db.execute(sql`
          WITH updated AS (
            UPDATE maintenance_schedules s
            SET ${sql.join(setParts, sql`, `)}
            WHERE s.id = ${args.scheduleId}
              AND s.organization_id = ${args.organizationId}
              AND s.version = ${args.expectedVersion}
            RETURNING s.*
          )
          SELECT u.*, a.asset_tag AS asset_tag, a.name AS asset_name,
                 mc.name AS category_name, sp.name AS sla_policy_name
          FROM updated u
          LEFT JOIN assets a ON a.id = u.asset_id
          LEFT JOIN maintenance_categories mc ON mc.id = u.category_id
          LEFT JOIN sla_policies sp ON sp.id = u.sla_policy_id
        `),
      );
      const first = rows[0];
      if (!first) {
        const found = await scheduleExists(args.organizationId, args.scheduleId);
        return found ? { result: 'version_conflict' } : { result: 'not_found' };
      }
      return {
        result: 'updated',
        schedule: pmViewFromRow(first),
      };
    },

    async deleteSchedule(organizationId, scheduleId) {
      const [schedule] = await db
        .select({ id: maintenanceSchedules.id, version: maintenanceSchedules.version })
        .from(maintenanceSchedules)
        .where(
          and(
            eq(maintenanceSchedules.organizationId, organizationId),
            eq(maintenanceSchedules.id, scheduleId),
          ),
        )
        .limit(1);
      if (!schedule) return { result: 'not_found' };

      const referenced = await referencedByWorkOrders(organizationId, scheduleId);
      if (referenced) {
        return { result: 'version_conflict' };
      }

      const rows = rowsOf(
        await db.execute(sql`
          UPDATE maintenance_schedules s
          SET is_active = false, version = s.version + 1, updated_at = now()
          WHERE s.id = ${scheduleId}
            AND s.organization_id = ${organizationId}
            AND s.is_active = true
          RETURNING s.*
        `),
      );
      const first = rows[0];
      if (!first) return { result: 'not_found' };
      return {
        result: 'updated',
        schedule: pmViewFromRow({
          ...first,
          assetTag: null,
          assetName: null,
          categoryName: null,
          slaPolicyName: null,
        }),
      };
    },

    async generateOccurrence(args) {
      const now = new Date();
      if (!args.actor.membershipId) {
        throw new Error('membership_id_required');
      }
      // Enforce organization suspension at the persistence boundary. A
      // suspended organization cannot generate occurrences, regardless of
      // how the organizationId is supplied. This check happens before any
      // mutation so nextDueAt is not advanced and no request/work order
      // is created for a suspended org.
      const org = await db
        .select({ id: organizations.id, status: organizations.status })
        .from(organizations)
        .where(eq(organizations.id, args.organizationId))
        .limit(1);
      if (org.length === 0 || org[0]!.status !== 'active') {
        return { result: 'not_found' };
      }
      const schedule = await getOne(args.organizationId, args.scheduleId);
      if (!schedule) return { result: 'not_found' };
      if (schedule.nextDueAt > now) return { result: 'not_due' };

      // Idempotent retry: if a prior generation with this key already produced
      // a work order for this schedule, return it without mutating anything.
      if (args.idempotencyKey) {
        const existing = await findOccurrenceByIdempotencyKey(
          args.organizationId,
          args.scheduleId,
          args.idempotencyKey,
        );
        if (existing) return existing;
      }

      // Compute the next due date from the previous due date (schedule.nextDueAt)
      // as the anchor, using calendar-aware math (shared lifecycle), not fixed
      // days from now. This prevents schedule drift when generation is delayed.
      const nextDueAt = computeNextDueAt(
        schedule.cadence,
        schedule.intervalDays,
        schedule.nextDueAt,
      );
      const rows = rowsOf(
        await db.execute(sql`
          WITH updated AS (
            UPDATE maintenance_schedules s
            SET last_generated_at = now(),
                next_due_at = ${nextDueAt.toISOString()}::timestamptz,
                version = s.version + 1,
                updated_at = now()
            WHERE s.id = ${args.scheduleId}
              AND s.organization_id = ${args.organizationId}
              AND s.version = ${args.expectedVersion}
              AND s.is_active = true
              AND s.next_due_at <= ${now.toISOString()}::timestamptz
            RETURNING s.id, s.asset_id
          ),
          new_request AS (
            INSERT INTO maintenance_requests
              (id, organization_id, number, requester_membership_id,
               category, title, description, priority, status, version, created_at, updated_at)
            SELECT gen_random_uuid(), ${args.organizationId},
                   'REQ-' || lpad(coalesce((SELECT max(CAST(substring(number from 5) AS integer)) FROM maintenance_requests WHERE organization_id = ${args.organizationId}), 0) + 1, 6, '0'),
                   ${args.actor.membershipId}::uuid,
                   'general'::request_category,
                   COALESCE(${args.workOrderTitle ?? null}, (SELECT name FROM maintenance_schedules WHERE id = ${args.scheduleId})),
                   'Preventive maintenance occurrence generated from schedule.',
                   'medium'::request_priority, 'submitted'::request_status, 1, now(), now()
            FROM updated
            RETURNING id
          ),
          inserted_work_order AS (
            INSERT INTO work_orders
              (id, organization_id, number, request_id, asset_id,
               maintenance_schedule_id, source,
               requester_membership_id, created_by_membership_id,
               title, description, category, priority, status, version, created_at, updated_at)
            SELECT gen_random_uuid(), ${args.organizationId},
                   'WO-' || lpad(coalesce((SELECT max(CAST(substring(number from 4) AS integer)) FROM work_orders WHERE organization_id = ${args.organizationId}), 0) + 1, 6, '0'),
                   nr.id,
                   u.asset_id,
                   ${args.scheduleId}::uuid,
                   'preventive_maintenance',
                   ${args.actor.membershipId}::uuid,
                   ${args.actor.membershipId}::uuid,
                   COALESCE(${args.workOrderTitle ?? null}, (SELECT name FROM maintenance_schedules WHERE id = ${args.scheduleId})),
                   'Preventive maintenance occurrence generated from schedule.',
                   'general'::request_category, 'medium'::request_priority,
                   'open'::work_order_status, 1, now(), now()
            FROM updated u, new_request nr
            RETURNING id, number
          ),
          audit AS (
            INSERT INTO audit_logs
              (id, organization_id, actor_user_id, actor_membership_id, action,
               entity_type, entity_id, metadata, ip_address, created_at)
            SELECT gen_random_uuid(), ${args.organizationId}, ${args.actor.userId},
                   ${args.actor.membershipId}, 'occurrence_generated',
                   'maintenance_schedule', ${args.scheduleId}::text,
                   jsonb_build_object('workOrderId', inserted_work_order.id::text,
                                      'workOrderNumber', inserted_work_order.number,
                                      'scheduleId', ${args.scheduleId}::text,
                                      'idempotencyKey', COALESCE(${args.idempotencyKey ?? null}::text, NULL),
                                      'dueAt', ${schedule.nextDueAt.toISOString()}::text),
                   ${args.actor.ipAddress ?? null}, now()
            FROM inserted_work_order
            RETURNING id
          )
          SELECT iw.id AS work_order_id, iw.number AS work_order_number
          FROM inserted_work_order iw
        `),
      );
      const first = rows[0];
      if (!first) {
        // Version conflict: a concurrent request may have used the same
        // idempotency key. Re-check before reporting a conflict so an
        // idempotent retry returns the work order the other request created.
        if (args.idempotencyKey) {
          const existing = await findOccurrenceByIdempotencyKey(
            args.organizationId,
            args.scheduleId,
            args.idempotencyKey,
          );
          if (existing) return existing;
        }
        return { result: 'version_conflict' };
      }
      return {
        result: 'generated',
        workOrderId: String(first.work_order_id),
        workOrderNumber: String(first.work_order_number),
      };
    },
    // ---------- Maintenance categories ----------
    async getMaintenanceCategory(organizationId, categoryId) {
      const [row] = await db
        .select({
          category: maintenanceCategories,
          slaPolicyName: slaPolicies.name,
        })
        .from(maintenanceCategories)
        .leftJoin(slaPolicies, eq(maintenanceCategories.slaPolicyId, slaPolicies.id))
        .where(
          and(
            eq(maintenanceCategories.organizationId, organizationId),
            eq(maintenanceCategories.id, categoryId),
          ),
        )
        .limit(1);
      if (!row) return null;
      return {
        id: row.category.id,
        organizationId: row.category.organizationId,
        name: row.category.name,
        description: row.category.description,
        defaultPriority: row.category.defaultPriority,
        slaPolicyId: row.category.slaPolicyId,
        isActive: row.category.isActive,
        sortOrder: row.category.sortOrder,
        createdAt: row.category.createdAt,
        updatedAt: row.category.updatedAt,
      } satisfies MaintenanceCategoryView;
    },

    async listMaintenanceCategories(args) {
      const conditions = [eq(maintenanceCategories.organizationId, args.organizationId)];
      if (args.isActive !== undefined) {
        conditions.push(eq(maintenanceCategories.isActive, args.isActive));
      }
      if (args.q) {
        const pattern = `%${args.q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
        conditions.push(ilike(maintenanceCategories.name, pattern));
      }
      const where = and(...conditions);
      const [totalRow] = await db
        .select({ value: count() })
        .from(maintenanceCategories)
        .where(where);
      const rows = await db
        .select({
          category: maintenanceCategories,
          slaPolicyName: slaPolicies.name,
        })
        .from(maintenanceCategories)
        .leftJoin(slaPolicies, eq(maintenanceCategories.slaPolicyId, slaPolicies.id))
        .where(where)
        .orderBy(maintenanceCategories.sortOrder, maintenanceCategories.name)
        .limit(args.limit)
        .offset(args.offset);
      const items: MaintenanceCategoryView[] = rows.map((r) => ({
        id: r.category.id,
        organizationId: r.category.organizationId,
        name: r.category.name,
        description: r.category.description,
        defaultPriority: r.category.defaultPriority,
        slaPolicyId: r.category.slaPolicyId,
        isActive: r.category.isActive,
        sortOrder: r.category.sortOrder,
        createdAt: r.category.createdAt,
        updatedAt: r.category.updatedAt,
      }));
      return { items, total: Number(totalRow?.value ?? 0) };
    },

    async createMaintenanceCategory(args) {
      const rows = rowsOf(
        await db.execute(sql`
          INSERT INTO maintenance_categories
            (id, organization_id, name, description, default_priority, sla_policy_id,
             is_active, sort_order, created_at, updated_at)
          VALUES
            (gen_random_uuid(), ${args.organizationId}, ${args.name},
             ${args.description ?? null}, ${args.defaultPriority ?? null},
             ${args.slaPolicyId ?? null}::uuid, true, ${args.sortOrder},
             now(), now())
          RETURNING *
        `),
      );
      const first = rows[0];
      if (!first) throw new Error('create_maintenance_category_failed');
      return {
        result: 'updated',
        schedule: {
          id: String(first.id),
          organizationId: String(first.organizationId),
          name: String(first.name),
          description: nullableString(first.description),
          defaultPriority: nullableString(first.defaultPriority),
          slaPolicyId: nullableString(first.slaPolicyId),
          isActive: Boolean(first.isActive),
          sortOrder: Number(first.sortOrder),
          createdAt: toDate(first.createdAt) ?? new Date(),
          updatedAt: toDate(first.updatedAt) ?? new Date(),
        },
      };
    },

    async updateMaintenanceCategory(args) {
      const setParts: Array<SQL> = [];
      if (args.name !== undefined) setParts.push(sql`name = ${args.name}`);
      if (args.description !== undefined) setParts.push(sql`description = ${args.description}`);
      if (args.defaultPriority !== undefined)
        setParts.push(sql`default_priority = ${args.defaultPriority}`);
      if (args.slaPolicyId !== undefined)
        setParts.push(sql`sla_policy_id = ${args.slaPolicyId}::uuid`);
      if (args.isActive !== undefined) setParts.push(sql`is_active = ${args.isActive}`);
      if (args.sortOrder !== undefined) setParts.push(sql`sort_order = ${args.sortOrder}`);
      setParts.push(sql`version = version + 1`);
      setParts.push(sql`updated_at = now()`);

      const rows = rowsOf(
        await db.execute(sql`
          WITH updated AS (
            UPDATE maintenance_categories c
            SET ${sql.join(setParts, sql`, `)}
            WHERE c.id = ${args.categoryId}
              AND c.organization_id = ${args.organizationId}
              AND c.version = ${args.expectedVersion}
            RETURNING c.*
          )
        `),
      );
      const first = rows[0];
      if (!first) {
        const exists = await db
          .select({ id: maintenanceCategories.id })
          .from(maintenanceCategories)
          .where(
            and(
              eq(maintenanceCategories.organizationId, args.organizationId),
              eq(maintenanceCategories.id, args.categoryId),
            ),
          )
          .limit(1);
        return exists.length > 0 ? { result: 'version_conflict' } : { result: 'not_found' };
      }
      return {
        result: 'updated',
        schedule: {
          id: String(first.id),
          organizationId: String(first.organizationId),
          name: String(first.name),
          description: nullableString(first.description),
          defaultPriority: nullableString(first.defaultPriority),
          slaPolicyId: nullableString(first.slaPolicyId),
          isActive: Boolean(first.isActive),
          sortOrder: Number(first.sortOrder),
          createdAt: toDate(first.createdAt) ?? new Date(),
          updatedAt: toDate(first.updatedAt) ?? new Date(),
        },
      };
    },

    async deleteMaintenanceCategory(organizationId, categoryId) {
      const [cat] = await db
        .select({ id: maintenanceCategories.id, version: maintenanceCategories.version })
        .from(maintenanceCategories)
        .where(
          and(
            eq(maintenanceCategories.organizationId, organizationId),
            eq(maintenanceCategories.id, categoryId),
          ),
        )
        .limit(1);
      if (!cat) return { result: 'not_found' };

      const referenced = await db
        .select({ value: count() })
        .from(maintenanceSchedules)
        .where(
          and(
            eq(maintenanceSchedules.organizationId, organizationId),
            eq(maintenanceSchedules.categoryId, categoryId),
          ),
        )
        .limit(1);
      if (Number(referenced[0]?.value ?? 0) > 0) {
        return { result: 'version_conflict' };
      }

      const rows = rowsOf(
        await db.execute(sql`
          UPDATE maintenance_categories c
          SET is_active = false, version = c.version + 1, updated_at = now()
          WHERE c.id = ${categoryId}
            AND c.organization_id = ${organizationId}
            AND c.is_active = true
          RETURNING c.*
        `),
      );
      const first = rows[0];
      if (!first) return { result: 'not_found' };
      return {
        result: 'updated',
        schedule: {
          id: String(first.id),
          organizationId: String(first.organizationId),
          name: String(first.name),
          description: nullableString(first.description),
          defaultPriority: nullableString(first.defaultPriority),
          slaPolicyId: nullableString(first.slaPolicyId),
          isActive: Boolean(first.isActive),
          sortOrder: Number(first.sortOrder),
          createdAt: toDate(first.createdAt) ?? new Date(),
          updatedAt: toDate(first.updatedAt) ?? new Date(),
        },
      };
    },
    // ---------- SLA policies ----------
    async getSlaPolicy(organizationId, policyId) {
      const [row] = await db
        .select({
          policy: slaPolicies,
          categoryName: maintenanceCategories.name,
        })
        .from(slaPolicies)
        .leftJoin(maintenanceCategories, eq(slaPolicies.categoryId, maintenanceCategories.id))
        .where(and(eq(slaPolicies.organizationId, organizationId), eq(slaPolicies.id, policyId)))
        .limit(1);
      if (!row) return null;
      return {
        id: row.policy.id,
        organizationId: row.policy.organizationId,
        name: row.policy.name,
        priority: row.policy.priority,
        categoryId: row.policy.categoryId,
        categoryName: row.categoryName ?? null,
        responseHours: row.policy.responseHours ? Number(row.policy.responseHours) : null,
        resolutionHours: row.policy.resolutionHours ? Number(row.policy.resolutionHours) : null,
        escalationHours: row.policy.escalationHours ? Number(row.policy.escalationHours) : null,
        isActive: row.policy.isActive,
        createdAt: row.policy.createdAt,
        updatedAt: row.policy.updatedAt,
      } satisfies SlaPolicyView;
    },

    async listSlaPolicies(args) {
      const conditions = [eq(slaPolicies.organizationId, args.organizationId)];
      if (args.isActive !== undefined) {
        conditions.push(eq(slaPolicies.isActive, args.isActive));
      }
      if (args.q) {
        const pattern = `%${args.q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
        conditions.push(ilike(slaPolicies.name, pattern));
      }
      const where = and(...conditions);
      const [totalRow] = await db.select({ value: count() }).from(slaPolicies).where(where);
      const rows = await db
        .select({
          policy: slaPolicies,
          categoryName: maintenanceCategories.name,
        })
        .from(slaPolicies)
        .leftJoin(maintenanceCategories, eq(slaPolicies.categoryId, maintenanceCategories.id))
        .where(where)
        .orderBy(slaPolicies.name)
        .limit(args.limit)
        .offset(args.offset);
      const items: SlaPolicyView[] = rows.map((r) => ({
        id: r.policy.id,
        organizationId: r.policy.organizationId,
        name: r.policy.name,
        priority: r.policy.priority,
        categoryId: r.policy.categoryId,
        categoryName: r.categoryName ?? null,
        responseHours: r.policy.responseHours ? Number(r.policy.responseHours) : null,
        resolutionHours: r.policy.resolutionHours ? Number(r.policy.resolutionHours) : null,
        escalationHours: r.policy.escalationHours ? Number(r.policy.escalationHours) : null,
        isActive: r.policy.isActive,
        createdAt: r.policy.createdAt,
        updatedAt: r.policy.updatedAt,
      }));
      return { items, total: Number(totalRow?.value ?? 0) };
    },

    async createSlaPolicy(args) {
      const rows = rowsOf(
        await db.execute(sql`
          INSERT INTO sla_policies
            (id, organization_id, name, priority, category_id, response_hours,
             resolution_hours, escalation_hours, is_active, created_at, updated_at)
          VALUES
            (gen_random_uuid(), ${args.organizationId}, ${args.name},
             ${args.priority ?? null}, ${args.categoryId ?? null}::uuid,
             ${args.responseHours ?? null}, ${args.resolutionHours ?? null},
             ${args.escalationHours ?? null}, ${args.isActive}, now(), now())
          RETURNING *
        `),
      );
      const first = rows[0];
      if (!first) throw new Error('create_sla_policy_failed');
      return {
        result: 'updated',
        schedule: {
          id: String(first.id),
          organizationId: String(first.organizationId),
          name: String(first.name),
          priority: nullableString(first.priority),
          categoryId: nullableString(first.categoryId),
          categoryName: null,
          responseHours: first.responseHours ? Number(first.responseHours) : null,
          resolutionHours: first.resolutionHours ? Number(first.resolutionHours) : null,
          escalationHours: first.escalationHours ? Number(first.escalationHours) : null,
          isActive: Boolean(first.isActive),
          createdAt: toDate(first.createdAt) ?? new Date(),
          updatedAt: toDate(first.updatedAt) ?? new Date(),
        },
      };
    },

    async updateSlaPolicy(args) {
      const setParts: Array<SQL> = [];
      if (args.name !== undefined) setParts.push(sql`name = ${args.name}`);
      if (args.priority !== undefined) setParts.push(sql`priority = ${args.priority}`);
      if (args.categoryId !== undefined) setParts.push(sql`category_id = ${args.categoryId}::uuid`);
      if (args.responseHours !== undefined)
        setParts.push(sql`response_hours = ${args.responseHours}`);
      if (args.resolutionHours !== undefined)
        setParts.push(sql`resolution_hours = ${args.resolutionHours}`);
      if (args.escalationHours !== undefined)
        setParts.push(sql`escalation_hours = ${args.escalationHours}`);
      if (args.isActive !== undefined) setParts.push(sql`is_active = ${args.isActive}`);
      setParts.push(sql`updated_at = now()`);

      const rows = rowsOf(
        await db.execute(sql`
          WITH updated AS (
            UPDATE sla_policies p
            SET ${sql.join(setParts, sql`, `)}
            WHERE p.id = ${args.policyId}
              AND p.organization_id = ${args.organizationId}
            RETURNING p.*
          )
        `),
      );
      const first = rows[0];
      if (!first) {
        const exists = await db
          .select({ id: slaPolicies.id })
          .from(slaPolicies)
          .where(
            and(
              eq(slaPolicies.organizationId, args.organizationId),
              eq(slaPolicies.id, args.policyId),
            ),
          )
          .limit(1);
        return exists.length > 0 ? { result: 'version_conflict' } : { result: 'not_found' };
      }
      return {
        result: 'updated',
        schedule: {
          id: String(first.id),
          organizationId: String(first.organizationId),
          name: String(first.name),
          priority: nullableString(first.priority),
          categoryId: nullableString(first.categoryId),
          categoryName: null,
          responseHours: first.responseHours ? Number(first.responseHours) : null,
          resolutionHours: first.resolutionHours ? Number(first.resolutionHours) : null,
          escalationHours: first.escalationHours ? Number(first.escalationHours) : null,
          isActive: Boolean(first.isActive),
          createdAt: toDate(first.createdAt) ?? new Date(),
          updatedAt: toDate(first.updatedAt) ?? new Date(),
        },
      };
    },

    async deleteSlaPolicy(organizationId, policyId) {
      const [pol] = await db
        .select({ id: slaPolicies.id })
        .from(slaPolicies)
        .where(and(eq(slaPolicies.organizationId, organizationId), eq(slaPolicies.id, policyId)))
        .limit(1);
      if (!pol) return { result: 'not_found' };

      const referenced = await db
        .select({ value: count() })
        .from(maintenanceSchedules)
        .where(
          and(
            eq(maintenanceSchedules.organizationId, organizationId),
            eq(maintenanceSchedules.slaPolicyId, policyId),
          ),
        )
        .limit(1);
      if (Number(referenced[0]?.value ?? 0) > 0) {
        return { result: 'version_conflict' };
      }

      const rows = rowsOf(
        await db.execute(sql`
          UPDATE sla_policies p
          SET is_active = false, updated_at = now()
          WHERE p.id = ${policyId}
            AND p.organization_id = ${organizationId}
            AND p.is_active = true
          RETURNING p.*
        `),
      );
      const first = rows[0];
      if (!first) return { result: 'not_found' };
      return {
        result: 'updated',
        schedule: {
          id: String(first.id),
          organizationId: String(first.organizationId),
          name: String(first.name),
          priority: nullableString(first.priority),
          categoryId: nullableString(first.categoryId),
          categoryName: null,
          responseHours: first.responseHours ? Number(first.responseHours) : null,
          resolutionHours: first.resolutionHours ? Number(first.resolutionHours) : null,
          escalationHours: first.escalationHours ? Number(first.escalationHours) : null,
          isActive: Boolean(first.isActive),
          createdAt: toDate(first.createdAt) ?? new Date(),
          updatedAt: toDate(first.updatedAt) ?? new Date(),
        },
      };
    },
  };
}
