import type {
  WorkOrderActivityResponse,
  WorkOrderStatus,
  WorkOrderTransitionAction,
} from '@fixflow/shared';
import type { BadgeTone } from '@/components/ui/badge';

/**
 * Presentation labels for work orders (Phase 5). Values come from the
 * shared enums and lifecycle matrix; tones always pair with a text
 * label so status is never conveyed by color alone. Completion
 * summaries and comment bodies are never read here: activity labels
 * are built only from audit metadata keys.
 */

export const WORK_ORDER_STATUS_LABELS: Record<WorkOrderStatus, string> = {
  open: 'Open',
  assigned: 'Assigned',
  in_progress: 'In progress',
  on_hold: 'On hold',
  completed_pending_verification: 'Awaiting verification',
  verified_closed: 'Verified closed',
  cancelled: 'Cancelled',
};

export const WORK_ORDER_STATUS_TONES: Record<WorkOrderStatus, BadgeTone> = {
  open: 'info',
  assigned: 'info',
  in_progress: 'info',
  on_hold: 'warning',
  completed_pending_verification: 'warning',
  verified_closed: 'success',
  cancelled: 'neutral',
};

export const WORK_ORDER_ACTION_LABELS: Record<WorkOrderTransitionAction, string> = {
  start_work: 'Start work',
  hold: 'Put on hold',
  resume: 'Resume work',
  verify_close: 'Verify and close',
  reject_verification: 'Reject completion',
  cancel: 'Cancel work order',
};

/** Actions with irreversible-feeling effects get an inline confirm step. */
export const DESTRUCTIVE_WORK_ORDER_ACTIONS: ReadonlySet<WorkOrderTransitionAction> = new Set([
  'reject_verification',
  'cancel',
]);

/** Human-readable timeline entry from an audit-backed activity row. */
export function workOrderActivityLabel(entry: WorkOrderActivityResponse): string {
  const metadata = entry.metadata;
  switch (entry.action) {
    case 'work_order.created':
      return 'Work order created';
    case 'work_order.assigned':
      return 'Assignee set';
    case 'work_order.assignee_removed':
      return 'Assignee removed';
    case 'work_order.status_changed': {
      const to =
        typeof metadata.toStatus === 'string' && metadata.toStatus in WORK_ORDER_STATUS_LABELS
          ? WORK_ORDER_STATUS_LABELS[metadata.toStatus as WorkOrderStatus]
          : 'updated status';
      const reason =
        typeof metadata.reason === 'string' && metadata.reason.trim()
          ? `: ${metadata.reason.trim()}`
          : '';
      return `Status changed to ${to}${reason}`;
    }
    case 'work_order.completion_submitted':
      return 'Completion submitted for verification';
    case 'work_order.completion_rejected': {
      const reason =
        typeof metadata.reason === 'string' && metadata.reason.trim()
          ? `: ${metadata.reason.trim()}`
          : '';
      return `Completion rejected, work returned to progress${reason}`;
    }
    case 'work_order.completion_verified':
      return 'Completion verified and work order closed';
    case 'work_order.comment_added':
      return metadata.visibility === 'internal' ? 'Internal note added' : 'Comment added';
    default: {
      const words = entry.action.replace(/[._]/g, ' ').trim();
      return words ? words.charAt(0).toUpperCase() + words.slice(1) : entry.action;
    }
  }
}
