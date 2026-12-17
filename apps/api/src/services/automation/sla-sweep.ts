import { and, eq, gte, isNull, lt, lte, sql, inArray } from 'drizzle-orm';
import { createDb, type FixFlowDb } from '@fixflow/db';
import { maintenanceRequests, notifications, organizations, workOrders } from '@fixflow/db';

/**
 * Phase 7.1 SLA sweep function (hardened).
 *
 * Detects SLA breaches on maintenance requests and work orders by checking
 * `sla_due_at < now()` against rows not yet completed/closed. Creates
 * in-app notifications of type `sla.breached` and `sla.escalated`, and
 * durably tracks `sla_state` on each entity.
 *
 * State transitions:
 *   on_track → at_risk (SLA due within warning window)
 *   on_track/at_risk → breached (sla_due_at passed)
 *   breached → escalated (escalation cooldown elapsed)
 *   breached/escalated → resolved (entity completed/closed)
 *
 * Idempotent: skips entities that already have a breach notification and
 * whose sla_state reflects the breach. Escalation honors a cooldown (default
 * 24h) so the same entity is not re-escalated repeatedly.
 *
 * Designed to run as a Cloudflare Worker scheduled handler on a cron
 * schedule, and also available via HTTP POST
 * `POST /api/v1/automation/rules/sla-sweep`.
 *
 * Input (JSON body, optional):
 *   { "organizationId": "uuid" }  — sweep one org only; omit for all orgs.
 *
 * Returns:
 *   { breached: number, escalated: number, warnings: number, resolved: number, notifications: number }
 */

export interface SlaSweepInput {
  organizationId?: string | undefined;
}

export interface SlaSweepResult {
  breached: number;
  escalated: number;
  warnings: number;
  resolved: number;
  notifications: number;
}

// Default escalation cooldown in milliseconds (24 hours).
const ESCALATION_COOLDOWN_MS = 24 * 60 * 60 * 1000;
// Warning window: entities whose SLA is due within this many ms are at_risk.
const WARNING_WINDOW_MS = 4 * 60 * 60 * 1000;

type SweepRow = {
  id: string;
  organizationId: string;
  requesterMembershipId: string | null;
  slaState: string;
  firstResponseAt?: Date | null;
  slaDueAt: Date | null;
  completedAt?: Date | null;
  closedAt?: Date | null;
};

function createDbFromUrl(databaseUrl: string): FixFlowDb {
  return createDb(databaseUrl);
}

function isRowCompleted(row: SweepRow, entityType: 'maintenance_request' | 'work_order'): boolean {
  return entityType === 'maintenance_request' ? row.completedAt != null : row.closedAt != null;
}

async function updateSlaState(
  db: FixFlowDb,
  entityType: 'maintenance_request' | 'work_order',
  rowId: string,
  state: string,
): Promise<void> {
  if (entityType === 'maintenance_request') {
    await db
      .update(maintenanceRequests)
      .set({ slaState: state })
      .where(eq(maintenanceRequests.id, rowId));
  } else {
    await db.update(workOrders).set({ slaState: state }).where(eq(workOrders.id, rowId));
  }
}

async function sweepEntityType(
  db: FixFlowDb,
  organizationId: string | undefined,
  entityType: 'maintenance_request' | 'work_order',
  rows: SweepRow[],
): Promise<{
  breached: number;
  escalated: number;
  warnings: number;
  resolved: number;
  notifications: number;
}> {
  let breached = 0;
  let escalated = 0;
  let warnings = 0;
  let resolved = 0;
  let notificationsCreated = 0;
  const now = new Date();

  for (const row of rows) {
    // Resolve: completed/closed entities transition out of breached/escalated.
    if (
      isRowCompleted(row, entityType) &&
      (row.slaState === 'breached' || row.slaState === 'escalated')
    ) {
      await updateSlaState(db, entityType, row.id, 'resolved');
      resolved += 1;
      continue;
    }

    // Skip entities already resolved.
    if (row.slaState === 'resolved') continue;

    // At-risk warning: SLA due within warning window, not yet breached.
    if (
      row.slaDueAt != null &&
      row.slaState !== 'breached' &&
      row.slaState !== 'escalated' &&
      now <= row.slaDueAt &&
      row.slaDueAt.getTime() - now.getTime() <= WARNING_WINDOW_MS
    ) {
      const existingWarning = await db
        .select({ id: notifications.id })
        .from(notifications)
        .where(
          and(
            eq(notifications.organizationId, row.organizationId),
            eq(notifications.entityType, entityType),
            eq(notifications.entityId, row.id),
            eq(notifications.type, 'sla.breach_warning'),
          ),
        )
        .limit(1);
      if (existingWarning.length === 0) {
        const recipient = row.requesterMembershipId;
        if (recipient != null) {
          await db.execute(
            db.insert(notifications).values({
              organizationId: row.organizationId,
              recipientMembershipId: recipient,
              type: 'sla.breach_warning',
              title: `SLA at risk: ${entityType}`,
              body: `${entityType} ${row.id} SLA is due soon.`,
              entityType,
              entityId: row.id,
              readAt: null,
            }),
          );
          notificationsCreated += 1;
          warnings += 1;
        }
        await updateSlaState(db, entityType, row.id, 'at_risk');
      }
      continue;
    }

    // Breach: SLA due date passed and not yet completed.
    if (
      row.slaDueAt != null &&
      now > row.slaDueAt &&
      row.slaState !== 'breached' &&
      row.slaState !== 'escalated'
    ) {
      const existingBreach = await db
        .select({ id: notifications.id })
        .from(notifications)
        .where(
          and(
            eq(notifications.organizationId, row.organizationId),
            eq(notifications.entityType, entityType),
            eq(notifications.entityId, row.id),
            eq(notifications.type, 'sla.breached'),
          ),
        )
        .limit(1);
      if (existingBreach.length === 0) {
        const recipient = row.requesterMembershipId;
        if (recipient != null) {
          await db.execute(
            db.insert(notifications).values({
              organizationId: row.organizationId,
              recipientMembershipId: recipient,
              type: 'sla.breached',
              title: `SLA breach: ${entityType}`,
              body: `${entityType} ${row.id} has breached its SLA deadline.`,
              entityType,
              entityId: row.id,
              readAt: null,
            }),
          );
          notificationsCreated += 1;
          breached += 1;
        }
        await updateSlaState(db, entityType, row.id, 'breached');
      }
      continue;
    }

    // Escalation: already breached, cooldown elapsed, not yet escalated.
    if (row.slaState === 'breached') {
      const existingEscalation = await db
        .select({ id: notifications.id, createdAt: notifications.createdAt })
        .from(notifications)
        .where(
          and(
            eq(notifications.organizationId, row.organizationId),
            eq(notifications.entityType, entityType),
            eq(notifications.entityId, row.id),
            eq(notifications.type, 'sla.escalated'),
          ),
        )
        .orderBy(notifications.createdAt)
        .limit(1);
      const cooldownElapsed =
        existingEscalation.length === 0 ||
        now.getTime() - new Date(existingEscalation[0]!.createdAt).getTime() >=
          ESCALATION_COOLDOWN_MS;
      if (cooldownElapsed) {
        const recipient = row.requesterMembershipId;
        if (recipient != null) {
          await db.execute(
            db.insert(notifications).values({
              organizationId: row.organizationId,
              recipientMembershipId: recipient,
              type: 'sla.escalated',
              title: `SLA escalated: ${entityType}`,
              body: `${entityType} ${row.id} requires escalation — SLA breach escalated.`,
              entityType,
              entityId: row.id,
              readAt: null,
            }),
          );
          notificationsCreated += 1;
          escalated += 1;
        }
        await updateSlaState(db, entityType, row.id, 'escalated');
      }
    }
  }

  return { breached, escalated, warnings, resolved, notifications: notificationsCreated };
}

async function sweepRequests(
  db: FixFlowDb,
  organizationId: string | undefined,
  organizationIds: string[] | undefined,
): Promise<{
  breached: number;
  escalated: number;
  warnings: number;
  resolved: number;
  notifications: number;
}> {
  // Breached candidates: sla_due_at passed and not completed.
  const breachConditions = [
    lt(maintenanceRequests.slaDueAt, new Date()),
    isNull(maintenanceRequests.completedAt),
  ];
  if (organizationId) {
    breachConditions.push(eq(maintenanceRequests.organizationId, organizationId));
  } else if (organizationIds) {
    breachConditions.push(inArray(maintenanceRequests.organizationId, organizationIds));
  }
  const breachRows = await db
    .select({
      id: maintenanceRequests.id,
      organizationId: maintenanceRequests.organizationId,
      requesterMembershipId: maintenanceRequests.requesterMembershipId,
      slaState: maintenanceRequests.slaState,
      firstResponseAt: maintenanceRequests.firstResponseAt,
      slaDueAt: maintenanceRequests.slaDueAt,
      completedAt: maintenanceRequests.completedAt,
    })
    .from(maintenanceRequests)
    .where(and(...breachConditions));

  // At-risk candidates: SLA due within warning window, not yet breached/resolved.
  const warningConditions = [
    gte(maintenanceRequests.slaDueAt, new Date()),
    lte(maintenanceRequests.slaDueAt, new Date(Date.now() + WARNING_WINDOW_MS)),
    isNull(maintenanceRequests.completedAt),
    sql`${maintenanceRequests.slaState} NOT IN ('breached','escalated','resolved')`,
  ];
  if (organizationId) {
    warningConditions.push(eq(maintenanceRequests.organizationId, organizationId));
  } else if (organizationIds) {
    warningConditions.push(inArray(maintenanceRequests.organizationId, organizationIds));
  }
  const warningRows = await db
    .select({
      id: maintenanceRequests.id,
      organizationId: maintenanceRequests.organizationId,
      requesterMembershipId: maintenanceRequests.requesterMembershipId,
      slaState: maintenanceRequests.slaState,
      firstResponseAt: maintenanceRequests.firstResponseAt,
      slaDueAt: maintenanceRequests.slaDueAt,
      completedAt: maintenanceRequests.completedAt,
    })
    .from(maintenanceRequests)
    .where(and(...warningConditions));

  const breachResult = await sweepEntityType(db, organizationId, 'maintenance_request', breachRows);
  const warningResult = await sweepEntityType(
    db,
    organizationId,
    'maintenance_request',
    warningRows,
  );

  return {
    breached: breachResult.breached,
    escalated: breachResult.escalated,
    warnings: warningResult.warnings,
    resolved: breachResult.resolved,
    notifications: breachResult.notifications + warningResult.notifications,
  };
}

async function sweepWorkOrders(
  db: FixFlowDb,
  organizationId: string | undefined,
  organizationIds: string[] | undefined,
): Promise<{
  breached: number;
  escalated: number;
  warnings: number;
  resolved: number;
  notifications: number;
}> {
  const conditions = [lt(workOrders.slaDueAt, new Date()), isNull(workOrders.closedAt)];
  if (organizationId) {
    conditions.push(eq(workOrders.organizationId, organizationId));
  } else if (organizationIds) {
    conditions.push(inArray(workOrders.organizationId, organizationIds));
  }
  const rows = await db
    .select({
      id: workOrders.id,
      organizationId: workOrders.organizationId,
      requesterMembershipId: workOrders.requesterMembershipId,
      slaState: workOrders.slaState,
      slaDueAt: workOrders.slaDueAt,
      closedAt: workOrders.closedAt,
    })
    .from(workOrders)
    .where(and(...conditions));

  return sweepEntityType(db, organizationId, 'work_order', rows);
}

export async function slaSweep(
  databaseUrl: string,
  input: SlaSweepInput = {},
  db?: FixFlowDb,
): Promise<SlaSweepResult> {
  const sweepDb = db ?? createDbFromUrl(databaseUrl);
  try {
    // When sweeping all organizations, skip suspended ones so background
    // operations do not act on behalf of a suspended org.
    let organizationIds: string[] | undefined;
    if (!input.organizationId) {
      const activeOrgs = await sweepDb
        .select({ id: organizations.id })
        .from(organizations)
        .where(eq(organizations.status, 'active'));
      organizationIds = activeOrgs.map((o) => o.id);
    } else {
      // Explicit org: verify it is active; suspended/archived orgs are skipped
      // so the sweep never acts on behalf of a suspended organization.
      const org = await sweepDb
        .select({ id: organizations.id, status: organizations.status })
        .from(organizations)
        .where(eq(organizations.id, input.organizationId))
        .limit(1);
      if (org.length === 0 || org[0]!.status !== 'active') {
        return {
          breached: 0,
          escalated: 0,
          warnings: 0,
          resolved: 0,
          notifications: 0,
        };
      }
    }

    const reqResult = await sweepRequests(sweepDb, input.organizationId, organizationIds);
    const woResult = await sweepWorkOrders(sweepDb, input.organizationId, organizationIds);
    return {
      breached: reqResult.breached + woResult.breached,
      escalated: reqResult.escalated + woResult.escalated,
      warnings: reqResult.warnings + woResult.warnings,
      resolved: reqResult.resolved + woResult.resolved,
      notifications: reqResult.notifications + woResult.notifications,
    };
  } finally {
    // neon-http client is stateless per request; nothing to close.
  }
}
