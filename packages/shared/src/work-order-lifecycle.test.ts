import { describe, expect, it } from 'vitest';
import { ROLE_PERMISSIONS, PERMISSIONS } from './permissions.js';
import {
  canCommentOnWorkOrder,
  canViewWorkOrder,
  checkWorkOrderTransition,
  getAvailableWorkOrderTransitions,
  isTerminalWorkOrderStatus,
} from './work-order-lifecycle.js';
import { workOrderStatusSchema } from './schemas/enums.js';
import {
  assignWorkOrderRequestSchema,
  convertRequestToWorkOrderRequestSchema,
  submitWorkOrderCompletionRequestSchema,
} from './schemas/work-orders.js';

/**
 * Phase 5 pure lifecycle rules (docs/WORK_ORDERS.md): transition matrix,
 * row rules (assignee-or-assign-holder, separation of duties),
 * visibility, and contract validation.
 */

const ASSIGNEE = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const REQUESTER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const MANAGER = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

function actor(
  permissions: readonly (typeof PERMISSIONS)[keyof typeof PERMISSIONS][],
  membershipId: string | null,
  isSuperAdminView = false,
) {
  return { membershipId, isSuperAdminView, permissions: new Set(permissions) };
}

const techActor = () => actor(ROLE_PERMISSIONS.technician, ASSIGNEE);
const managerActor = () => actor(ROLE_PERMISSIONS.facility_manager, MANAGER);
const requesterActor = () => actor(ROLE_PERMISSIONS.requester, REQUESTER);
const outsiderTech = () =>
  actor(ROLE_PERMISSIONS.technician, 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee');

function wo(overrides: Partial<{ status: never; assigneeMembershipId: string | null }> = {}) {
  return {
    status: 'assigned' as never,
    assigneeMembershipId: ASSIGNEE as string | null,
    requesterMembershipId: REQUESTER,
    ...overrides,
  };
}

describe('work order transition matrix', () => {
  it('technician assignee can start, hold, resume', () => {
    expect(checkWorkOrderTransition(wo(), 'start_work', techActor())).toBe('ok');
    expect(
      checkWorkOrderTransition(wo({ status: 'in_progress' as never }), 'hold', techActor()),
    ).toBe('ok');
    expect(
      checkWorkOrderTransition(wo({ status: 'on_hold' as never }), 'resume', techActor()),
    ).toBe('ok');
  });

  it('manager (assign holder) can start work on any assigned order', () => {
    expect(checkWorkOrderTransition(wo(), 'start_work', managerActor())).toBe('ok');
  });

  it('another technician is forbidden from execution actions', () => {
    expect(checkWorkOrderTransition(wo(), 'start_work', outsiderTech())).toBe('forbidden');
  });

  it('illegal-from-status is a conflict for authorized actors', () => {
    expect(checkWorkOrderTransition(wo(), 'hold', techActor())).toBe('conflict');
    expect(checkWorkOrderTransition(wo(), 'verify_close', managerActor())).toBe('conflict');
  });

  it('missing permission is forbidden even from a legal status', () => {
    const pending = wo({ status: 'completed_pending_verification' as never });
    expect(checkWorkOrderTransition(pending, 'verify_close', techActor())).toBe('forbidden');
    expect(checkWorkOrderTransition(pending, 'cancel', techActor())).toBe('forbidden');
  });

  it('assignee can never verify or reject their own completion (separation of duties)', () => {
    const pending = wo({ status: 'completed_pending_verification' as never });
    const adminAssignee = actor(ROLE_PERMISSIONS.org_admin, ASSIGNEE);
    expect(checkWorkOrderTransition(pending, 'verify_close', adminAssignee)).toBe('forbidden');
    expect(checkWorkOrderTransition(pending, 'reject_verification', adminAssignee)).toBe(
      'forbidden',
    );
    expect(checkWorkOrderTransition(pending, 'verify_close', managerActor())).toBe('ok');
    expect(checkWorkOrderTransition(pending, 'verify_close', requesterActor())).toBe('ok');
  });

  it('available transitions derive from the matrix', () => {
    expect(getAvailableWorkOrderTransitions(wo(), techActor())).toEqual(['start_work']);
    expect(getAvailableWorkOrderTransitions(wo(), managerActor())).toEqual([
      'start_work',
      'cancel',
    ]);
    const pending = wo({ status: 'completed_pending_verification' as never });
    expect(getAvailableWorkOrderTransitions(pending, managerActor())).toEqual([
      'verify_close',
      'reject_verification',
    ]);
    const closed = wo({ status: 'verified_closed' as never });
    expect(getAvailableWorkOrderTransitions(closed, managerActor())).toEqual([]);
    expect(isTerminalWorkOrderStatus('verified_closed')).toBe(true);
    expect(isTerminalWorkOrderStatus('cancelled')).toBe(true);
    expect(isTerminalWorkOrderStatus('on_hold')).toBe(false);
  });
});

describe('work order visibility and commenting', () => {
  it('managers and super admin view org-wide; others only assignee/requester rows', () => {
    expect(canViewWorkOrder(wo(), managerActor())).toBe(true);
    expect(canViewWorkOrder(wo(), actor([], null, true))).toBe(true);
    expect(canViewWorkOrder(wo(), techActor())).toBe(true);
    expect(canViewWorkOrder(wo(), requesterActor())).toBe(true);
    expect(canViewWorkOrder(wo(), outsiderTech())).toBe(false);
    expect(canViewWorkOrder(wo({ assigneeMembershipId: null }), techActor())).toBe(false);
  });

  it('commenting requires assignee, requester, or assign holder', () => {
    expect(canCommentOnWorkOrder(wo(), techActor())).toBe(true);
    expect(canCommentOnWorkOrder(wo(), requesterActor())).toBe(true);
    expect(canCommentOnWorkOrder(wo(), managerActor())).toBe(true);
    expect(canCommentOnWorkOrder(wo(), outsiderTech())).toBe(false);
  });
});

describe('work order contracts', () => {
  it('status enum carries exactly the Phase 5 vocabulary', () => {
    expect(workOrderStatusSchema.options).toEqual([
      'open',
      'assigned',
      'in_progress',
      'on_hold',
      'completed_pending_verification',
      'verified_closed',
      'cancelled',
    ]);
  });

  it('conversion requires expectedVersion and rejects unknown fields', () => {
    expect(convertRequestToWorkOrderRequestSchema.safeParse({}).success).toBe(false);
    expect(convertRequestToWorkOrderRequestSchema.safeParse({ expectedVersion: 1 }).success).toBe(
      true,
    );
    expect(
      convertRequestToWorkOrderRequestSchema.safeParse({ expectedVersion: 1, title: 'x' }).success,
    ).toBe(false);
  });

  it('completion summary is required and bounded', () => {
    expect(
      submitWorkOrderCompletionRequestSchema.safeParse({ summary: ' ', expectedVersion: 1 })
        .success,
    ).toBe(false);
    expect(
      submitWorkOrderCompletionRequestSchema.safeParse({ summary: 'Done', expectedVersion: 1 })
        .success,
    ).toBe(true);
  });

  it('assignment accepts null (unassign) but not a non-uuid', () => {
    expect(
      assignWorkOrderRequestSchema.safeParse({ assigneeMembershipId: null, expectedVersion: 2 })
        .success,
    ).toBe(true);
    expect(
      assignWorkOrderRequestSchema.safeParse({
        assigneeMembershipId: 'nope',
        expectedVersion: 2,
      }).success,
    ).toBe(false);
  });
});
