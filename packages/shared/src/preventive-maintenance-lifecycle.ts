import { PERMISSIONS, type PermissionKey } from './permissions.js';
import { type PMCadence } from './schemas/enums.js';

/**
 * Phase 6 preventive maintenance lifecycle (docs/PHASE_6_DOMAIN_DESIGN.md).
 * Pure rules shared by the API (authoritative enforcement) and the web
 * client (which actions to offer). Recurrence computation and generation
 * eligibility are validated here; the API still re-checks visibility,
 * persisted state, and optimistic concurrency per request.
 */

export const PM_GENERATE_ACTION = 'generate_occurrence' as const;
export type PmGenerateAction = typeof PM_GENERATE_ACTION;

export interface PmScheduleSubject {
  readonly id: string;
  readonly organizationId: string;
  readonly assetId: string;
  readonly name: string;
  readonly cadence: PMCadence;
  readonly intervalDays: number | null;
  readonly nextDueAt: Date;
  readonly lastGeneratedAt: Date | null;
  readonly isActive: boolean;
  readonly version: number;
}

export interface PmActorContext {
  readonly membershipId: string | null;
  readonly permissions: ReadonlySet<PermissionKey> | readonly PermissionKey[];
}

function has(permission: PermissionKey, actor: PmActorContext): boolean {
  return 'has' in actor.permissions
    ? actor.permissions.has(permission)
    : actor.permissions.includes(permission);
}

/** Who may manage preventive maintenance schedules. */
export function canManagePreventiveMaintenance(actor: PmActorContext): boolean {
  return has(PERMISSIONS.schedulesManage, actor);
}

/** Who may generate occurrences (requires schedule manage + work order create). */
export function canGenerateOccurrence(actor: PmActorContext): boolean {
  return has(PERMISSIONS.schedulesManage, actor) && has(PERMISSIONS.workOrdersCreate, actor);
}

/** Classification of a generate attempt: ok, forbidden, or conflict. */
export type PmGenerateCheck = 'ok' | 'forbidden' | 'conflict';

/**
 * Check whether a schedule can generate an occurrence now:
 * - schedule must be active
 * - next_due_at must be <= now (due)
 * - no concurrent generation (version checked at the store layer)
 */
export function checkGenerateOccurrence(
  schedule: PmScheduleSubject,
  actor: PmActorContext,
  now: Date,
): PmGenerateCheck {
  if (!canGenerateOccurrence(actor)) return 'forbidden';
  if (!schedule.isActive) return 'forbidden';
  if (schedule.nextDueAt > now) return 'conflict';
  return 'ok';
}

/** Compute the next due date from a cadence and an anchor date. */
export function computeNextDueAt(
  cadence: PMCadence,
  intervalDays: number | null,
  anchor: Date,
): Date {
  const result = new Date(anchor);
  switch (cadence) {
    case 'weekly':
      result.setUTCDate(result.getUTCDate() + 7);
      break;
    case 'monthly':
      result.setUTCMonth(result.getUTCMonth() + 1);
      break;
    case 'quarterly':
      result.setUTCMonth(result.getUTCMonth() + 3);
      break;
    case 'yearly':
      result.setUTCFullYear(result.getUTCFullYear() + 1);
      break;
    case 'custom_days':
      if (!intervalDays || intervalDays < 1) {
        throw new Error('interval_days is required for custom_days cadence');
      }
      result.setUTCDate(result.getUTCDate() + intervalDays);
      break;
  }
  return result;
}

/** Validate cadence + interval_days combination. */
export function validateCadence(
  cadence: PMCadence,
  intervalDays: number | null,
): { valid: true } | { valid: false; reason: string } {
  if (cadence === 'custom_days') {
    if (!intervalDays || intervalDays < 1) {
      return { valid: false, reason: 'interval_days is required for custom_days cadence' };
    }
    return { valid: true };
  }
  if (intervalDays !== null && intervalDays !== undefined) {
    return { valid: false, reason: 'interval_days only applies to custom_days cadence' };
  }
  return { valid: true };
}
