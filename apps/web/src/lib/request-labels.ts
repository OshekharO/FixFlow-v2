import type {
  Priority,
  RequestActivityResponse,
  RequestCategory,
  RequestStatus,
  RequestTransitionAction,
} from '@fixflow/shared';
import type { BadgeTone } from '@/components/ui/badge';

/**
 * Presentation labels for maintenance requests (Phase 4). Values come
 * from the shared enums; tones always pair with a text label so status
 * is never conveyed by color alone.
 */

export const STATUS_LABELS: Record<RequestStatus, string> = {
  draft: 'Draft',
  submitted: 'Submitted',
  under_review: 'Under review',
  approved: 'Approved',
  rejected: 'Rejected',
  cancelled: 'Cancelled',
  work_order_created: 'Work order created',
  in_progress: 'In progress',
  completed_pending_verification: 'Awaiting verification',
  verified_closed: 'Verified closed',
};

export const STATUS_TONES: Record<RequestStatus, BadgeTone> = {
  draft: 'neutral',
  submitted: 'info',
  under_review: 'warning',
  approved: 'info',
  rejected: 'danger',
  cancelled: 'neutral',
  work_order_created: 'info',
  in_progress: 'info',
  completed_pending_verification: 'warning',
  verified_closed: 'success',
};

export const PRIORITY_LABELS: Record<Priority, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  critical: 'Critical',
};

export const PRIORITY_TONES: Record<Priority, BadgeTone> = {
  low: 'neutral',
  medium: 'info',
  high: 'warning',
  critical: 'danger',
};

export const CATEGORY_LABELS: Record<RequestCategory, string> = {
  general: 'General',
  plumbing: 'Plumbing',
  electrical: 'Electrical',
  hvac: 'HVAC',
  appliance: 'Appliance',
  building: 'Building',
  cleaning: 'Cleaning',
  safety: 'Safety',
  grounds: 'Grounds',
  other: 'Other',
};

export const ACTION_LABELS: Record<RequestTransitionAction, string> = {
  start_review: 'Start review',
  approve: 'Approve',
  reject: 'Reject',
  return: 'Return to submitted',
  begin_work: 'Begin work',
  resolve: 'Mark resolved',
  verify_close: 'Verify and close',
  reject_verification: 'Reject verification',
  cancel: 'Cancel request',
  reopen: 'Reopen',
};

/** Actions with irreversible-feeling effects get an inline confirm step. */
export const DESTRUCTIVE_ACTIONS: ReadonlySet<RequestTransitionAction> = new Set([
  'reject',
  'cancel',
  'reject_verification',
]);

export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function labelFrom(value: unknown, fallback: string): string {
  return typeof value === 'string' && value in STATUS_LABELS
    ? STATUS_LABELS[value as RequestStatus]
    : fallback;
}

/** Human-readable timeline entry from an audit-backed activity row. */
export function activityLabel(entry: RequestActivityResponse): string {
  const metadata = entry.metadata;
  switch (entry.action) {
    case 'request.created':
      return 'Request submitted';
    case 'request.updated':
      return 'Request details updated';
    case 'request.priority_changed': {
      const from =
        typeof metadata.fromPriority === 'string'
          ? (PRIORITY_LABELS[metadata.fromPriority as Priority] ?? metadata.fromPriority)
          : 'changed';
      const to =
        typeof metadata.toPriority === 'string'
          ? (PRIORITY_LABELS[metadata.toPriority as Priority] ?? metadata.toPriority)
          : 'changed';
      return `Priority changed from ${from} to ${to}`;
    }
    case 'request.assigned':
      return 'Assignee set';
    case 'request.assignee_removed':
      return 'Assignee removed';
    case 'request.status_changed': {
      const to = labelFrom(metadata.toStatus, 'updated status');
      const reason =
        typeof metadata.reason === 'string' && metadata.reason.trim()
          ? `: ${metadata.reason.trim()}`
          : '';
      return `Status changed to ${to}${reason}`;
    }
    case 'request.comment_added':
      return metadata.visibility === 'internal' ? 'Internal note added' : 'Comment added';
    default: {
      const words = entry.action.replace(/[._]/g, ' ').trim();
      return words ? words.charAt(0).toUpperCase() + words.slice(1) : entry.action;
    }
  }
}
