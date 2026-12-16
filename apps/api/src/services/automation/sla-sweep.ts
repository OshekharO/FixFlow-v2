import { and, eq, isNull, lt } from 'drizzle-orm';
import { createDb, type FixFlowDb } from '@fixflow/db';
import { maintenanceRequests, notifications, workOrders } from '@fixflow/db';

/**
 * Phase 7 SLA sweep function (docs/DEVELOPMENT_ROADMAP.md Phase 7).
 *
 * Detects SLA breaches on maintenance requests and work orders by checking
 * `sla_due_at < now()` against rows not yet completed/closed. Creates
 * in-app notifications of type `sla.breached` and `sla.escalated`.
 * Idempotent: skips entities that already have a breach notification.
 *
 * Designed to run as a Neon Function on a cron schedule.
 *
 * Input (JSON body, optional):
 *   { "organizationId": "uuid" }  — sweep one org only; omit for all orgs.
 *
 * Returns:
 *   { breached: number, escalated: number, notifications: number }
 */

export interface SlaSweepInput {
  organizationId?: string | undefined;
}

export interface SlaSweepResult {
  breached: number;
  escalated: number;
  notifications: number;
}

function createDbFromUrl(databaseUrl: string): FixFlowDb {
  return createDb(databaseUrl);
}

async function sweepEntityType(
  db: FixFlowDb,
  organizationId: string | undefined,
  entityType: 'maintenance_request' | 'work_order',
  rows: Array<{
    id: string;
    organizationId: string;
    requesterMembershipId: string | null;
  }>,
): Promise<{ breached: number; escalated: number; notifications: number }> {
  let breached = 0;
  let escalated = 0;
  let notificationsCreated = 0;

  for (const row of rows) {
    // Idempotency: skip if a breach notification already exists for this entity
    const existing = await db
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
    if (existing.length > 0) continue;

    await db.execute(
      db.insert(notifications).values({
        organizationId: row.organizationId,
        recipientMembershipId: row.requesterMembershipId!,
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

    // Escalation notification (type `sla.escalated`) — only if not already present
    const escExisting = await db
      .select({ id: notifications.id })
      .from(notifications)
      .where(
        and(
          eq(notifications.organizationId, row.organizationId),
          eq(notifications.entityType, entityType),
          eq(notifications.entityId, row.id),
          eq(notifications.type, 'sla.escalated'),
        ),
      )
      .limit(1);
    if (escExisting.length === 0) {
      await db.execute(
        db.insert(notifications).values({
          organizationId: row.organizationId,
          recipientMembershipId: row.requesterMembershipId!,
          type: 'sla.escalated',
          title: `SLA escalated: ${entityType}`,
          body: `${entityType} ${row.id} requires escalation — SLA breach escalated.`,
          entityType,
          entityId: row.id,
          readAt: null,
        }),
      );
      escalated += 1;
      notificationsCreated += 1;
    }
  }

  return { breached, escalated, notifications: notificationsCreated };
}

async function sweepRequests(
  db: FixFlowDb,
  organizationId: string | undefined,
): Promise<{ breached: number; escalated: number; notifications: number }> {
  const conditions = [
    lt(maintenanceRequests.slaDueAt, new Date()),
    isNull(maintenanceRequests.completedAt),
  ];
  if (organizationId) {
    conditions.push(eq(maintenanceRequests.organizationId, organizationId));
  }
  const rows = await db
    .select({
      id: maintenanceRequests.id,
      organizationId: maintenanceRequests.organizationId,
      requesterMembershipId: maintenanceRequests.requesterMembershipId,
    })
    .from(maintenanceRequests)
    .where(and(...conditions));

  return sweepEntityType(db, organizationId, 'maintenance_request', rows);
}

async function sweepWorkOrders(
  db: FixFlowDb,
  organizationId: string | undefined,
): Promise<{ breached: number; escalated: number; notifications: number }> {
  const conditions = [lt(workOrders.slaDueAt, new Date()), isNull(workOrders.closedAt)];
  if (organizationId) {
    conditions.push(eq(workOrders.organizationId, organizationId));
  }
  const rows = await db
    .select({
      id: workOrders.id,
      organizationId: workOrders.organizationId,
      requesterMembershipId: workOrders.requesterMembershipId,
    })
    .from(workOrders)
    .where(and(...conditions));

  return sweepEntityType(db, organizationId, 'work_order', rows);
}

export async function slaSweep(
  databaseUrl: string,
  input: SlaSweepInput = {},
): Promise<SlaSweepResult> {
  const db = createDbFromUrl(databaseUrl);
  try {
    const reqResult = await sweepRequests(db, input.organizationId);
    const woResult = await sweepWorkOrders(db, input.organizationId);
    return {
      breached: reqResult.breached + woResult.breached,
      escalated: reqResult.escalated + woResult.escalated,
      notifications: reqResult.notifications + woResult.notifications,
    };
  } finally {
    // neon-http client is stateless per request; nothing to close.
  }
}
