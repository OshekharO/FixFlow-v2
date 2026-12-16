import { PERMISSIONS, type PermissionKey } from './permissions.js';
import { REQUEST_ASSIGNABLE_ROLES } from './request-lifecycle.js';
import type { WorkOrderStatus } from './schemas/enums.js';

/**
 * Phase 5 work-order lifecycle (docs/WORK_ORDERS.md). Pure rules shared
 * by the API (authoritative enforcement) and the web client (which
 * actions to offer). Assignment and completion submission are separate
 * endpoints with their own contracts; the remaining state changes are
 * named transition actions here. The API still re-checks visibility,
 * persisted state, and optimistic concurrency per request.
 */

export const WORK_ORDER_TRANSITION_ACTIONS = [
  'start_work',
  'hold',
  'resume',
  'verify_close',
  'reject_verification',
  'cancel',
] as const;
export type WorkOrderTransitionAction = (typeof WORK_ORDER_TRANSITION_ACTIONS)[number];

export interface WorkOrderTransitionDef {
  readonly from: readonly WorkOrderStatus[];
  readonly to: WorkOrderStatus;
  readonly permission: PermissionKey;
  /**
   * `assigneeOrAssignHolder`: actor must be the work order's assignee or
   * hold `work_orders.assign` (managers acting on the job).
   * `notAssignee`: separation of duties; the assignee may never verify
   * or reject their own completion.
   */
  readonly rowRule?: 'assigneeOrAssignHolder' | 'notAssignee';
  /** When true, the transition body must carry a non-empty reason. */
  readonly reasonRequired?: boolean;
}

export const WORK_ORDER_TRANSITIONS: Record<WorkOrderTransitionAction, WorkOrderTransitionDef> = {
  start_work: {
    from: ['assigned'],
    to: 'in_progress',
    permission: PERMISSIONS.workOrdersUpdate,
    rowRule: 'assigneeOrAssignHolder',
  },
  hold: {
    from: ['in_progress'],
    to: 'on_hold',
    permission: PERMISSIONS.workOrdersUpdate,
    rowRule: 'assigneeOrAssignHolder',
  },
  resume: {
    from: ['on_hold'],
    to: 'in_progress',
    permission: PERMISSIONS.workOrdersUpdate,
    rowRule: 'assigneeOrAssignHolder',
  },
  verify_close: {
    from: ['completed_pending_verification'],
    to: 'verified_closed',
    permission: PERMISSIONS.workOrdersVerify,
    rowRule: 'notAssignee',
  },
  reject_verification: {
    from: ['completed_pending_verification'],
    to: 'in_progress',
    permission: PERMISSIONS.workOrdersVerify,
    rowRule: 'notAssignee',
    reasonRequired: true,
  },
  cancel: {
    from: ['open', 'assigned', 'in_progress', 'on_hold'],
    to: 'cancelled',
    permission: PERMISSIONS.workOrdersCancel,
  },
};

export const TERMINAL_WORK_ORDER_STATUSES: readonly WorkOrderStatus[] = [
  'verified_closed',
  'cancelled',
];

export function isTerminalWorkOrderStatus(status: WorkOrderStatus): boolean {
  return TERMINAL_WORK_ORDER_STATUSES.includes(status);
}

/**
 * Membership roles that may receive a work order (same-org, active).
 * Phase 5 reuses the Phase 4 assignable set (ADR-0018).
 */
export const WORK_ORDER_ASSIGNABLE_ROLES = REQUEST_ASSIGNABLE_ROLES;

/** Statuses in which (re)assignment is allowed (execution continuity). */
export const WORK_ORDER_ASSIGNABLE_STATUSES: readonly WorkOrderStatus[] = ['open', 'assigned'];

export interface WorkOrderVisibilitySubject {
  readonly requesterMembershipId: string;
  readonly assigneeMembershipId: string | null;
}

export interface WorkOrderActorContext {
  readonly membershipId: string | null;
  readonly isSuperAdminView: boolean;
  readonly permissions: ReadonlySet<PermissionKey> | readonly PermissionKey[];
}

function has(permission: PermissionKey, actor: WorkOrderActorContext): boolean {
  return 'has' in actor.permissions
    ? actor.permissions.has(permission)
    : actor.permissions.includes(permission);
}

/**
 * Org-wide readers: assignment holders (managers), plus Super Admin in
 * an explicit org view. Everyone else sees work orders where they are
 * the assignee or the source request's requester.
 */
export function isOrgWideWorkOrderViewer(actor: WorkOrderActorContext): boolean {
  return actor.isSuperAdminView || has(PERMISSIONS.workOrdersAssign, actor);
}

export function canViewWorkOrder(
  workOrder: WorkOrderVisibilitySubject,
  actor: WorkOrderActorContext,
): boolean {
  if (isOrgWideWorkOrderViewer(actor)) return true;
  if (actor.membershipId === null) return false;
  return (
    workOrder.requesterMembershipId === actor.membershipId ||
    workOrder.assigneeMembershipId === actor.membershipId
  );
}

/**
 * Who may comment on a work order: a visible caller who is the
 * assignee, the source requester, or an assignment holder (managers).
 */
export function canCommentOnWorkOrder(
  workOrder: WorkOrderVisibilitySubject,
  actor: WorkOrderActorContext,
): boolean {
  if (actor.membershipId === null) return false;
  return (
    workOrder.assigneeMembershipId === actor.membershipId ||
    workOrder.requesterMembershipId === actor.membershipId ||
    has(PERMISSIONS.workOrdersAssign, actor)
  );
}

export interface WorkOrderTransitionSubject extends WorkOrderVisibilitySubject {
  readonly status: WorkOrderStatus;
}

export type WorkOrderTransitionCheck = 'ok' | 'forbidden' | 'conflict';

/**
 * Classify a transition attempt against persisted state: `forbidden`
 * (missing permission or row rule), `conflict` (authorized but illegal
 * from the current status), or `ok`. Visibility is checked separately
 * by callers (invisible -> 404).
 */
export function checkWorkOrderTransition(
  workOrder: WorkOrderTransitionSubject,
  action: WorkOrderTransitionAction,
  actor: WorkOrderActorContext,
): WorkOrderTransitionCheck {
  const def = WORK_ORDER_TRANSITIONS[action];
  if (!has(def.permission, actor)) return 'forbidden';
  const isAssignee =
    actor.membershipId !== null && workOrder.assigneeMembershipId === actor.membershipId;
  if (
    def.rowRule === 'assigneeOrAssignHolder' &&
    !isAssignee &&
    !has(PERMISSIONS.workOrdersAssign, actor)
  ) {
    return 'forbidden';
  }
  if (def.rowRule === 'notAssignee' && isAssignee) {
    return 'forbidden';
  }
  if (!def.from.includes(workOrder.status)) return 'conflict';
  return 'ok';
}

export function getAvailableWorkOrderTransitions(
  workOrder: WorkOrderTransitionSubject,
  actor: WorkOrderActorContext,
): WorkOrderTransitionAction[] {
  return WORK_ORDER_TRANSITION_ACTIONS.filter(
    (action) => checkWorkOrderTransition(workOrder, action, actor) === 'ok',
  );
}
