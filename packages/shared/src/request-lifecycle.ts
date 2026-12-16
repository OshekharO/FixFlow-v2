import { PERMISSIONS, type PermissionKey } from './permissions.js';
import type { RequestStatus } from './schemas/enums.js';

/**
 * Phase 4 maintenance-request lifecycle (docs/MAINTENANCE_REQUESTS.md).
 * Pure rules shared by the API (authoritative enforcement) and the web
 * client (which actions to offer). The API still re-checks visibility,
 * persistence state, and optimistic concurrency per request.
 */

export const REQUEST_TRANSITION_ACTIONS = [
  'start_review',
  'approve',
  'reject',
  'return',
  'begin_work',
  'resolve',
  'verify_close',
  'reject_verification',
  'cancel',
  'reopen',
] as const;
export type RequestTransitionAction = (typeof REQUEST_TRANSITION_ACTIONS)[number];

export interface RequestTransitionDef {
  readonly from: readonly RequestStatus[];
  readonly to: RequestStatus;
  readonly permission: PermissionKey;
  /**
   * When true, the actor must be the request's assignee or hold
   * `requests.review` (managers), in addition to `permission`.
   */
  readonly assigneeOrReviewer?: boolean;
}

export const REQUEST_TRANSITIONS: Record<RequestTransitionAction, RequestTransitionDef> = {
  start_review: {
    from: ['submitted'],
    to: 'under_review',
    permission: PERMISSIONS.requestsReview,
  },
  approve: {
    from: ['under_review'],
    to: 'approved',
    permission: PERMISSIONS.requestsApprove,
  },
  reject: {
    from: ['under_review'],
    to: 'rejected',
    permission: PERMISSIONS.requestsReject,
  },
  return: {
    from: ['under_review'],
    to: 'submitted',
    permission: PERMISSIONS.requestsReview,
  },
  begin_work: {
    from: ['approved'],
    to: 'in_progress',
    permission: PERMISSIONS.requestsUpdate,
    assigneeOrReviewer: true,
  },
  resolve: {
    from: ['in_progress'],
    to: 'completed_pending_verification',
    permission: PERMISSIONS.requestsUpdate,
    assigneeOrReviewer: true,
  },
  verify_close: {
    from: ['completed_pending_verification'],
    to: 'verified_closed',
    permission: PERMISSIONS.requestsVerify,
  },
  reject_verification: {
    from: ['completed_pending_verification'],
    to: 'in_progress',
    permission: PERMISSIONS.requestsVerify,
  },
  cancel: {
    from: ['submitted', 'under_review', 'approved'],
    to: 'cancelled',
    permission: PERMISSIONS.requestsCancel,
  },
  reopen: {
    from: ['rejected'],
    to: 'under_review',
    permission: PERMISSIONS.requestsReopen,
  },
};

export const TERMINAL_REQUEST_STATUSES: readonly RequestStatus[] = ['verified_closed', 'cancelled'];

export function isTerminalRequestStatus(status: RequestStatus): boolean {
  return TERMINAL_REQUEST_STATUSES.includes(status);
}

/** Membership roles that may be assigned to a request (same-org, active). */
export const REQUEST_ASSIGNABLE_ROLES = ['technician', 'facility_manager', 'org_admin'] as const;

export interface RequestVisibilitySubject {
  readonly requesterMembershipId: string;
  readonly assigneeMembershipId: string | null;
}

export interface RequestActorContext {
  readonly membershipId: string | null;
  readonly isSuperAdminView: boolean;
  readonly permissions: ReadonlySet<PermissionKey> | readonly PermissionKey[];
}

function has(permission: PermissionKey, actor: RequestActorContext): boolean {
  return 'has' in actor.permissions
    ? actor.permissions.has(permission)
    : actor.permissions.includes(permission);
}

/** Org-wide readers: reviewers, plus Super Admin in an explicit org view. */
export function isOrgWideRequestViewer(actor: RequestActorContext): boolean {
  return actor.isSuperAdminView || has(PERMISSIONS.requestsReview, actor);
}

export function canViewRequest(
  request: RequestVisibilitySubject,
  actor: RequestActorContext,
): boolean {
  if (isOrgWideRequestViewer(actor)) return true;
  if (actor.membershipId === null) return false;
  return (
    request.requesterMembershipId === actor.membershipId ||
    request.assigneeMembershipId === actor.membershipId
  );
}

export interface RequestTransitionSubject extends RequestVisibilitySubject {
  readonly status: RequestStatus;
}

export type TransitionCheck = 'ok' | 'forbidden' | 'conflict';

/**
 * Classify a transition attempt against persisted state:
 * `forbidden` (missing permission or row rule), `conflict` (authorized
 * but the transition is illegal from the current status), or `ok`.
 * Visibility is checked separately by callers (invisible -> 404).
 */
export function checkTransition(
  request: RequestTransitionSubject,
  action: RequestTransitionAction,
  actor: RequestActorContext,
): TransitionCheck {
  const def = REQUEST_TRANSITIONS[action];
  if (!has(def.permission, actor)) return 'forbidden';
  if (def.assigneeOrReviewer) {
    const isAssignee =
      actor.membershipId !== null && request.assigneeMembershipId === actor.membershipId;
    if (!isAssignee && !has(PERMISSIONS.requestsReview, actor)) return 'forbidden';
  }
  if (!def.from.includes(request.status)) return 'conflict';
  return 'ok';
}

export function getAvailableTransitions(
  request: RequestTransitionSubject,
  actor: RequestActorContext,
): RequestTransitionAction[] {
  return REQUEST_TRANSITION_ACTIONS.filter(
    (action) => checkTransition(request, action, actor) === 'ok',
  );
}
