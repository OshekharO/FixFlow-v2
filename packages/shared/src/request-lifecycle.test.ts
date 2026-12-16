import { describe, expect, it } from 'vitest';
import {
  PERMISSIONS,
  ROLE_PERMISSIONS,
  SUPER_ADMIN_ORG_PERMISSIONS,
  canViewRequest,
  checkTransition,
  getAvailableTransitions,
  isTerminalRequestStatus,
  type RequestActorContext,
} from './index.js';
import {
  assignMaintenanceRequestRequestSchema,
  createMaintenanceRequestRequestSchema,
  createRequestCommentRequestSchema,
  requestTransitionRequestSchema,
  updateMaintenanceRequestRequestSchema,
} from './schemas/requests.js';

/**
 * Phase 4 lifecycle matrix (docs/MAINTENANCE_REQUESTS.md): every legal
 * transition for an authorized actor, illegal transitions classified as
 * conflict, missing permission/row-rule classified as forbidden, and the
 * visibility rules for reviewers, requesters, assignees, and strangers.
 */

const REQUESTER_ID = '11111111-1111-4111-8111-111111111111';
const ASSIGNEE_ID = '22222222-2222-4222-8222-222222222222';
const OTHER_ID = '33333333-3333-4333-8333-333333333333';

function actor(
  membershipId: string | null,
  permissions: readonly string[],
  isSuperAdminView = false,
): RequestActorContext {
  return {
    membershipId,
    isSuperAdminView,
    permissions: permissions as RequestActorContext['permissions'],
  };
}

const manager = actor(OTHER_ID, [
  PERMISSIONS.requestsView,
  PERMISSIONS.requestsReview,
  PERMISSIONS.requestsApprove,
  PERMISSIONS.requestsReject,
  PERMISSIONS.requestsUpdate,
  PERMISSIONS.requestsVerify,
  PERMISSIONS.requestsCancel,
  PERMISSIONS.requestsReopen,
]);
const requester = actor(REQUESTER_ID, [
  PERMISSIONS.requestsView,
  PERMISSIONS.requestsCreate,
  PERMISSIONS.requestsUpdate,
  PERMISSIONS.requestsCancel,
  PERMISSIONS.requestsComment,
  PERMISSIONS.requestsVerify,
  PERMISSIONS.requestsReopen,
]);
const technician = actor(ASSIGNEE_ID, [
  PERMISSIONS.requestsView,
  PERMISSIONS.requestsCreate,
  PERMISSIONS.requestsUpdate,
  PERMISSIONS.requestsComment,
]);
const stranger = actor(OTHER_ID, [PERMISSIONS.requestsView, PERMISSIONS.requestsUpdate]);
const superAdmin = actor(null, SUPER_ADMIN_ORG_PERMISSIONS, true);

function subject(status: Parameters<typeof checkTransition>[0]['status']) {
  return {
    status,
    requesterMembershipId: REQUESTER_ID,
    assigneeMembershipId: ASSIGNEE_ID,
  };
}

describe('request lifecycle transitions', () => {
  it('manager walks the full happy path', () => {
    expect(checkTransition(subject('submitted'), 'start_review', manager)).toBe('ok');
    expect(checkTransition(subject('under_review'), 'approve', manager)).toBe('ok');
    expect(checkTransition(subject('under_review'), 'reject', manager)).toBe('ok');
    expect(checkTransition(subject('under_review'), 'return', manager)).toBe('ok');
    expect(checkTransition(subject('approved'), 'begin_work', manager)).toBe('ok');
    expect(checkTransition(subject('in_progress'), 'resolve', manager)).toBe('ok');
    expect(
      checkTransition(subject('completed_pending_verification'), 'verify_close', manager),
    ).toBe('ok');
    expect(
      checkTransition(subject('completed_pending_verification'), 'reject_verification', manager),
    ).toBe('ok');
    expect(checkTransition(subject('rejected'), 'reopen', manager)).toBe('ok');
  });

  it('assigned technician can begin and resolve, but not before approval', () => {
    expect(checkTransition(subject('approved'), 'begin_work', technician)).toBe('ok');
    expect(checkTransition(subject('in_progress'), 'resolve', technician)).toBe('ok');
    expect(checkTransition(subject('submitted'), 'begin_work', technician)).toBe('conflict');
    // A technician who is not the assignee hits the row rule.
    const otherTech = actor(OTHER_ID, [PERMISSIONS.requestsUpdate]);
    expect(checkTransition(subject('approved'), 'begin_work', otherTech)).toBe('forbidden');
  });

  it('requester can cancel own visible states and verify, cannot review', () => {
    for (const status of ['submitted', 'under_review', 'approved'] as const) {
      expect(checkTransition(subject(status), 'cancel', requester)).toBe('ok');
    }
    expect(checkTransition(subject('in_progress'), 'cancel', requester)).toBe('conflict');
    expect(
      checkTransition(subject('completed_pending_verification'), 'verify_close', requester),
    ).toBe('ok');
    expect(checkTransition(subject('submitted'), 'start_review', requester)).toBe('forbidden');
    expect(checkTransition(subject('rejected'), 'reopen', requester)).toBe('ok');
    // Technician lacks requests.verify.
    expect(
      checkTransition(subject('completed_pending_verification'), 'verify_close', technician),
    ).toBe('forbidden');
  });

  it('terminal states accept no transitions', () => {
    for (const status of ['verified_closed', 'cancelled'] as const) {
      expect(isTerminalRequestStatus(status)).toBe(true);
      for (const action of [
        'start_review',
        'approve',
        'begin_work',
        'verify_close',
        'cancel',
        'reopen',
      ] as const) {
        expect(checkTransition(subject(status), action, manager)).toBe('conflict');
      }
      expect(getAvailableTransitions(subject(status), manager)).toEqual([]);
    }
    expect(isTerminalRequestStatus('submitted')).toBe(false);
  });

  it('super admin is read-only: every transition is forbidden', () => {
    expect(checkTransition(subject('submitted'), 'start_review', superAdmin)).toBe('forbidden');
    expect(checkTransition(subject('under_review'), 'approve', superAdmin)).toBe('forbidden');
    expect(getAvailableTransitions(subject('approved'), superAdmin)).toEqual([]);
  });

  it('available transitions reflect status, permission, and row rules', () => {
    expect(getAvailableTransitions(subject('submitted'), manager)).toEqual([
      'start_review',
      'cancel',
    ]);
    expect(getAvailableTransitions(subject('approved'), technician)).toEqual(['begin_work']);
    expect(getAvailableTransitions(subject('in_progress'), technician)).toEqual(['resolve']);
    expect(getAvailableTransitions(subject('submitted'), requester)).toEqual(['cancel']);
  });
});

describe('request visibility', () => {
  const req = { requesterMembershipId: REQUESTER_ID, assigneeMembershipId: ASSIGNEE_ID };

  it('reviewers and super admin view org-wide', () => {
    expect(canViewRequest(req, manager)).toBe(true);
    expect(canViewRequest(req, superAdmin)).toBe(true);
  });

  it('requester and assignee view their own rows', () => {
    expect(canViewRequest(req, requester)).toBe(true);
    expect(canViewRequest(req, technician)).toBe(true);
  });

  it('strangers and membership-less actors do not', () => {
    expect(canViewRequest(req, stranger)).toBe(false);
    expect(canViewRequest(req, actor(null, [PERMISSIONS.requestsView]))).toBe(false);
  });
});

describe('Phase 4 permission templates', () => {
  it('org admin and facility manager hold the managerial request set', () => {
    const managerial = [
      PERMISSIONS.requestsApprove,
      PERMISSIONS.requestsReject,
      PERMISSIONS.requestsAssign,
      PERMISSIONS.requestsChangePriority,
      PERMISSIONS.requestsReopen,
      PERMISSIONS.requestsViewInternalNotes,
    ];
    for (const role of ['org_admin', 'facility_manager'] as const) {
      for (const perm of managerial) {
        expect(ROLE_PERMISSIONS[role]).toContain(perm);
      }
    }
  });

  it('technician and requester do not hold managerial or internal-note grants', () => {
    for (const role of ['technician', 'requester'] as const) {
      expect(ROLE_PERMISSIONS[role]).not.toContain(PERMISSIONS.requestsViewInternalNotes);
      expect(ROLE_PERMISSIONS[role]).not.toContain(PERMISSIONS.requestsApprove);
      expect(ROLE_PERMISSIONS[role]).not.toContain(PERMISSIONS.requestsChangePriority);
    }
    expect(ROLE_PERMISSIONS.technician).not.toContain(PERMISSIONS.requestsVerify);
    expect(ROLE_PERMISSIONS.requester).toContain(PERMISSIONS.requestsReopen);
  });

  it('super admin org permissions stay operationally read-only', () => {
    expect(SUPER_ADMIN_ORG_PERMISSIONS).toContain(PERMISSIONS.requestsView);
    expect(SUPER_ADMIN_ORG_PERMISSIONS).not.toContain(PERMISSIONS.requestsCreate);
    expect(SUPER_ADMIN_ORG_PERMISSIONS).not.toContain(PERMISSIONS.requestsReview);
    expect(SUPER_ADMIN_ORG_PERMISSIONS).not.toContain(PERMISSIONS.requestsAssign);
  });
});

describe('request schemas', () => {
  it('create defaults priority to medium and trims fields', () => {
    const parsed = createMaintenanceRequestRequestSchema.parse({
      title: '  Leaky tap  ',
      description: '  Kitchen tap drips  ',
      category: 'plumbing',
    });
    expect(parsed).toEqual({
      title: 'Leaky tap',
      description: 'Kitchen tap drips',
      category: 'plumbing',
      priority: 'medium',
    });
  });

  it('create rejects empty and over-long fields and unknown keys', () => {
    expect(
      createMaintenanceRequestRequestSchema.safeParse({
        title: ' ',
        description: 'x',
        category: 'general',
      }).success,
    ).toBe(false);
    expect(
      createMaintenanceRequestRequestSchema.safeParse({
        title: 'x'.repeat(121),
        description: 'x',
        category: 'general',
      }).success,
    ).toBe(false);
    expect(
      createMaintenanceRequestRequestSchema.safeParse({
        title: 'x',
        description: 'x',
        category: 'general',
        status: 'approved',
      }).success,
    ).toBe(false);
  });

  it('update requires a version and at least one field, and is strict', () => {
    expect(updateMaintenanceRequestRequestSchema.safeParse({ expectedVersion: 1 }).success).toBe(
      false,
    );
    expect(
      updateMaintenanceRequestRequestSchema.safeParse({ title: 'New', expectedVersion: 1 }).success,
    ).toBe(true);
    expect(
      updateMaintenanceRequestRequestSchema.safeParse({
        title: 'New',
        expectedVersion: 1,
        assigneeMembershipId: ASSIGNEE_ID,
      }).success,
    ).toBe(false);
  });

  it('transition and assignment schemas validate their shapes', () => {
    expect(
      requestTransitionRequestSchema.safeParse({ action: 'explode', expectedVersion: 1 }).success,
    ).toBe(false);
    expect(
      requestTransitionRequestSchema.safeParse({ action: 'approve', expectedVersion: 2 }).success,
    ).toBe(true);
    expect(
      assignMaintenanceRequestRequestSchema.safeParse({
        assigneeMembershipId: null,
        expectedVersion: 1,
      }).success,
    ).toBe(true);
    expect(
      assignMaintenanceRequestRequestSchema.safeParse({
        assigneeMembershipId: 'not-a-uuid',
        expectedVersion: 1,
      }).success,
    ).toBe(false);
    expect(createRequestCommentRequestSchema.safeParse({ body: ' hi ' }).success).toBe(true);
    expect(createRequestCommentRequestSchema.safeParse({ body: ' ' }).success).toBe(false);
  });
});
