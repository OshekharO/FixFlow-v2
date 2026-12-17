import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  CircleAlert,
  ClipboardCheck,
  Hammer,
  History,
  MessageSquare,
} from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { z } from 'zod';
import {
  PERMISSIONS,
  WORK_ORDER_ASSIGNABLE_ROLES,
  WORK_ORDER_ASSIGNABLE_STATUSES,
  canCommentOnWorkOrder,
  createWorkOrderCommentRequestSchema,
  createWorkOrderCostEntryRequestSchema,
  getAvailableWorkOrderTransitions,
  isTerminalWorkOrderStatus,
  membershipResponseSchema,
  submitWorkOrderCompletionRequestSchema,
  workOrderActivityResponseSchema,
  workOrderCommentResponseSchema,
  workOrderCompletionResponseSchema,
  workOrderResponseSchema,
  workOrderTransitionRequestSchema,
  type CostCategory,
  type PermissionKey,
  type WorkOrderResponse,
  type WorkOrderTransitionAction,
} from '@fixflow/shared';
import { EmptyState } from '@/components/EmptyState';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, selectClassName } from '@/components/ui/input';
import {
  ApiClientError,
  createWorkOrderCostEntry,
  fetchData,
  getWorkOrderCostEntries,
  mutateData,
} from '@/lib/api';
import { ROUTES, requestDetailPath } from '@/lib/routes';
import {
  CATEGORY_LABELS,
  PRIORITY_LABELS,
  PRIORITY_TONES,
  formatDateTime,
} from '@/lib/request-labels';
import {
  DESTRUCTIVE_WORK_ORDER_ACTIONS,
  WORK_ORDER_ACTION_LABELS,
  WORK_ORDER_STATUS_LABELS,
  WORK_ORDER_STATUS_TONES,
  workOrderActivityLabel,
} from '@/lib/work-order-labels';
import { useSession } from '@/lib/session';

const textareaClassName =
  'w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-foreground placeholder:text-text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 aria-[invalid=true]:border-danger';

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof ApiClientError ? err.message : fallback;
}

function errorStatus(err: unknown): number | null {
  return err instanceof ApiClientError ? err.status : null;
}

/**
 * Work-order detail (Phase 5): persisted record converted from an
 * approved request, lifecycle actions derived from the shared matrix
 * (the API re-checks every action server-side, including separation
 * of duties on verification), assignment, append-only completion
 * submissions with verification outcomes, comments with internal-note
 * filtering, and the audit-backed activity timeline. Query keys
 * include the organization id so tenant switches never show stale rows.
 */
export default function WorkOrderDetailPage() {
  const { workOrderId } = useParams<{ workOrderId: string }>();
  const { currentOrgId, tenant, permissions, hasPermission } = useSession();
  const queryClient = useQueryClient();

  const [reason, setReason] = useState('');
  const [pendingAction, setPendingAction] = useState<WorkOrderTransitionAction | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [costAmountCents, setCostAmountCents] = useState('');
  const [costDescription, setCostDescription] = useState('');
  const [costCategory, setCostCategory] = useState<CostCategory>('labor');
  const [costCurrency, setCostCurrency] = useState('USD');
  const [costAttachmentReference, setCostAttachmentReference] = useState('');
  const [costEntryError, setCostEntryError] = useState<string | null>(null);

  const workOrderQuery = useQuery({
    queryKey: ['work-order', currentOrgId, workOrderId],
    queryFn: () =>
      fetchData(`/api/v1/work-orders/${workOrderId}`, workOrderResponseSchema, {
        organizationId: currentOrgId ?? undefined,
      }),
    enabled: Boolean(currentOrgId && workOrderId),
  });

  const completionsQuery = useQuery({
    queryKey: ['work-order-completions', currentOrgId, workOrderId],
    queryFn: () =>
      fetchData(
        `/api/v1/work-orders/${workOrderId}/completion`,
        z.array(workOrderCompletionResponseSchema),
        { organizationId: currentOrgId ?? undefined },
      ),
    enabled: Boolean(currentOrgId && workOrderId && workOrderQuery.data),
  });

  const commentsQuery = useQuery({
    queryKey: ['work-order-comments', currentOrgId, workOrderId],
    queryFn: () =>
      fetchData(
        `/api/v1/work-orders/${workOrderId}/comments`,
        z.array(workOrderCommentResponseSchema),
        { organizationId: currentOrgId ?? undefined },
      ),
    enabled: Boolean(currentOrgId && workOrderId && workOrderQuery.data),
  });

  const activityQuery = useQuery({
    queryKey: ['work-order-activity', currentOrgId, workOrderId],
    queryFn: () =>
      fetchData(
        `/api/v1/work-orders/${workOrderId}/activity`,
        z.array(workOrderActivityResponseSchema),
        { organizationId: currentOrgId ?? undefined },
      ),
    enabled: Boolean(currentOrgId && workOrderId && workOrderQuery.data),
  });

  const canManageCosts = hasPermission(PERMISSIONS.maintenanceCostsManage);

  const costEntriesQuery = useQuery({
    queryKey: ['work-order-cost-entries', currentOrgId, workOrderId],
    queryFn: () =>
      getWorkOrderCostEntries(workOrderId!).then((entries) =>
        entries.map((e) => ({
          ...e,
          amount: Number(e.amount),
        })),
      ),
    enabled: Boolean(currentOrgId && workOrderId),
  });

  const costEntryMutation = useMutation({
    mutationFn: (input: {
      amountCents: number;
      currency: string;
      category: CostCategory;
      description?: string;
      attachmentReference?: string;
    }) => {
      const parsed = createWorkOrderCostEntryRequestSchema.parse(input);
      return createWorkOrderCostEntry(workOrderId!, parsed);
    },
    onSuccess: async () => {
      setCostEntryError(null);
      setCostAmountCents('');
      setCostDescription('');
      setCostAttachmentReference('');
      await invalidateWorkOrderData();
    },
    onError: (err) => {
      setCostEntryError(
        errorMessage(err, 'Cost entry could not be recorded. Reload and try again.'),
      );
    },
  });

  const canAssign = hasPermission(PERMISSIONS.workOrdersAssign);
  const membersQuery = useQuery({
    queryKey: ['organization-members', currentOrgId],
    queryFn: () =>
      fetchData('/api/v1/organization/members', z.array(membershipResponseSchema), {
        organizationId: currentOrgId ?? undefined,
      }),
    enabled: Boolean(currentOrgId) && canAssign,
  });

  const workOrder = workOrderQuery.data ?? null;

  const invalidateWorkOrderData = async () => {
    await queryClient.invalidateQueries({
      queryKey: ['work-order', currentOrgId, workOrderId],
    });
    await queryClient.invalidateQueries({
      queryKey: ['work-order-completions', currentOrgId, workOrderId],
    });
    await queryClient.invalidateQueries({
      queryKey: ['work-order-comments', currentOrgId, workOrderId],
    });
    await queryClient.invalidateQueries({
      queryKey: ['work-order-activity', currentOrgId, workOrderId],
    });
    await queryClient.invalidateQueries({
      queryKey: ['work-order-cost-entries', currentOrgId, workOrderId],
    });
    await queryClient.invalidateQueries({ queryKey: ['work-orders', currentOrgId] });
    await queryClient.invalidateQueries({ queryKey: ['dashboard', currentOrgId] });
    if (workOrder) {
      await queryClient.invalidateQueries({
        queryKey: ['request', currentOrgId, workOrder.requestId],
      });
    }
  };

  const transitionMutation = useMutation({
    mutationFn: (action: WorkOrderTransitionAction) => {
      const parsed = workOrderTransitionRequestSchema.parse({
        action,
        expectedVersion: workOrder?.version ?? 0,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      });
      return mutateData(`/api/v1/work-orders/${workOrderId}/transitions`, workOrderResponseSchema, {
        method: 'POST',
        body: parsed,
        organizationId: currentOrgId ?? undefined,
      });
    },
    onSuccess: async () => {
      setPendingAction(null);
      setReason('');
      setActionError(null);
      await invalidateWorkOrderData();
    },
    onError: (err) => {
      setPendingAction(null);
      setActionError(errorMessage(err, 'This change could not be saved. Reload and try again.'));
    },
  });

  if (!currentOrgId) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <EmptyState
          icon={Hammer}
          title="No organization selected"
          description="Select an organization to open its work orders."
        />
      </div>
    );
  }

  if (workOrderQuery.isPending) {
    return (
      <div className="flex min-w-0 flex-col gap-4" role="status" aria-label="Loading work order">
        <div className="h-10 w-56 animate-pulse rounded-lg bg-surface-hover" />
        <div className="h-40 animate-pulse rounded-lg bg-surface-hover" />
        <div className="h-32 animate-pulse rounded-lg bg-surface-hover" />
      </div>
    );
  }

  if (workOrderQuery.isError || !workOrder) {
    const isNotFound = errorStatus(workOrderQuery.error) === 404;
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <EmptyState
          icon={isNotFound ? Hammer : CircleAlert}
          title={isNotFound ? 'Work order not found' : 'Work order unavailable'}
          description={
            isNotFound
              ? 'This work order does not exist in the selected organization, or it is not visible to your role.'
              : 'We could not load this work order. Your session is still valid, please retry.'
          }
        >
          <div className="flex flex-wrap gap-2">
            {!isNotFound ? (
              <Button
                type="button"
                variant="secondary"
                onClick={() => void workOrderQuery.refetch()}
              >
                Retry
              </Button>
            ) : null}
            <Button variant="secondary" asChild>
              <Link to={ROUTES.workOrders}>Back to work orders</Link>
            </Button>
          </div>
        </EmptyState>
      </div>
    );
  }

  const actorContext = {
    membershipId: tenant?.membership?.id ?? null,
    isSuperAdminView: tenant?.superAdminView ?? false,
    permissions: permissions as unknown as PermissionKey[],
  };
  const availableActions = getAvailableWorkOrderTransitions(workOrder, actorContext);
  const terminal = isTerminalWorkOrderStatus(workOrder.status);
  const canAssignNow =
    canAssign && (WORK_ORDER_ASSIGNABLE_STATUSES as readonly string[]).includes(workOrder.status);
  const assignableMembers = (membersQuery.data ?? []).filter(
    (member) =>
      member.status === 'active' &&
      (WORK_ORDER_ASSIGNABLE_ROLES as readonly string[]).includes(member.role),
  );
  const canViewInternal = hasPermission(PERMISSIONS.requestsViewInternalNotes);
  const canComment = canCommentOnWorkOrder(workOrder, actorContext);
  const isAssignee =
    actorContext.membershipId !== null &&
    actorContext.membershipId === workOrder.assigneeMembershipId;
  const canSubmitCompletion =
    workOrder.status === 'in_progress' &&
    hasPermission(PERMISSIONS.workOrdersComplete) &&
    (isAssignee || canAssign);
  const rejectReasonRequired = pendingAction === 'reject_verification';

  const runTransition = (action: WorkOrderTransitionAction) => {
    if (action === 'reject_verification' && !reason.trim()) {
      setActionError('A reason is required to reject a completion and return the work.');
      return;
    }
    setActionError(null);
    transitionMutation.mutate(action);
  };

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex min-w-0 flex-col gap-3">
        <Link
          to={ROUTES.workOrders}
          className="inline-flex min-h-11 items-center gap-2 text-sm font-medium text-text-secondary hover:text-primary"
        >
          <ArrowLeft className="size-4" aria-hidden />
          Back to work orders
        </Link>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="font-mono text-xs font-medium text-text-secondary">
            {workOrder.number}
          </span>
          <Badge tone={WORK_ORDER_STATUS_TONES[workOrder.status]}>
            {WORK_ORDER_STATUS_LABELS[workOrder.status]}
          </Badge>
          <Badge tone={PRIORITY_TONES[workOrder.priority]}>
            {PRIORITY_LABELS[workOrder.priority]} priority
          </Badge>
          <Link
            to={requestDetailPath(workOrder.requestId)}
            className="inline-flex min-h-11 items-center font-mono text-xs font-medium text-primary hover:underline"
          >
            From {workOrder.requestNumber}
          </Link>
        </div>
        <h1 className="min-w-0 text-2xl font-semibold tracking-tight break-words">
          {workOrder.title}
        </h1>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Details</CardTitle>
        </CardHeader>
        <CardContent className="flex min-w-0 flex-col gap-5">
          <dl className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <DetailItem label="Category" value={CATEGORY_LABELS[workOrder.category]} />
            <DetailItem label="Reported by" value={workOrder.requesterName ?? 'A member'} />
            <DetailItem label="Assigned to" value={workOrder.assigneeName ?? 'Unassigned'} />
            <DetailItem
              label="Source request"
              value={workOrder.requestNumber}
              href={requestDetailPath(workOrder.requestId)}
            />
            <DetailItem label="Created by" value={workOrder.createdByName ?? 'A member'} />
            <DetailItem
              label="Due"
              value={workOrder.dueDate ? formatDateTime(workOrder.dueDate) : 'No due date set'}
            />
            <DetailItem label="Created" value={formatDateTime(workOrder.createdAt)} />
            <DetailItem label="Last updated" value={formatDateTime(workOrder.updatedAt)} />
            {workOrder.startedAt ? (
              <DetailItem label="Started" value={formatDateTime(workOrder.startedAt)} />
            ) : null}
            {workOrder.completionSubmittedAt ? (
              <DetailItem
                label="Completion submitted"
                value={formatDateTime(workOrder.completionSubmittedAt)}
              />
            ) : null}
            {workOrder.verifiedAt ? (
              <DetailItem label="Verified closed" value={formatDateTime(workOrder.verifiedAt)} />
            ) : null}
          </dl>
          <div className="min-w-0">
            <h2 className="text-sm font-medium text-text-secondary">Instructions</h2>
            <p className="mt-1 text-sm whitespace-pre-wrap break-words">{workOrder.description}</p>
          </div>
        </CardContent>
      </Card>

      {availableActions.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>Available actions</CardTitle>
            <CardDescription>
              Actions reflect your role and this work-order status. The server re-checks every
              action before saving, and the person who submitted a completion cannot verify it.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex min-w-0 flex-col gap-3">
            {actionError ? (
              <p className="text-sm text-danger" role="alert">
                {actionError}
              </p>
            ) : null}
            <div className="flex min-w-0 max-w-md flex-col gap-1.5">
              <label htmlFor="work-order-transition-reason" className="text-sm font-medium">
                Reason {rejectReasonRequired ? '(required to reject completion)' : '(optional)'}
              </label>
              <Input
                id="work-order-transition-reason"
                value={reason}
                maxLength={500}
                placeholder="Recorded with this status change"
                onChange={(event) => setReason(event.target.value)}
              />
            </div>
            {pendingAction ? (
              <div className="flex min-w-0 flex-wrap items-center gap-2" role="alert">
                <p className="text-sm font-medium">
                  Confirm: {WORK_ORDER_ACTION_LABELS[pendingAction]}? This updates the work order
                  status right away.
                </p>
                <Button
                  type="button"
                  variant="danger"
                  disabled={transitionMutation.isPending}
                  onClick={() => runTransition(pendingAction)}
                >
                  {transitionMutation.isPending
                    ? 'Saving…'
                    : `Yes, ${WORK_ORDER_ACTION_LABELS[pendingAction].toLowerCase()}`}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={transitionMutation.isPending}
                  onClick={() => setPendingAction(null)}
                >
                  Keep current status
                </Button>
              </div>
            ) : (
              <div className="flex min-w-0 flex-wrap gap-2">
                {availableActions.map((action) => (
                  <Button
                    key={action}
                    type="button"
                    variant={DESTRUCTIVE_WORK_ORDER_ACTIONS.has(action) ? 'danger' : 'primary'}
                    disabled={transitionMutation.isPending}
                    onClick={() => {
                      if (DESTRUCTIVE_WORK_ORDER_ACTIONS.has(action)) {
                        setActionError(null);
                        setPendingAction(action);
                      } else {
                        runTransition(action);
                      }
                    }}
                  >
                    {WORK_ORDER_ACTION_LABELS[action]}
                  </Button>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      ) : null}

      {canAssignNow ? (
        <AssignmentPanel
          key={`assign-${workOrder.id}-${workOrder.version}`}
          workOrder={workOrder}
          members={assignableMembers}
          membersLoading={membersQuery.isPending}
          onSave={async (assigneeMembershipId) => {
            await mutateData(
              `/api/v1/work-orders/${workOrder.id}/assignment`,
              workOrderResponseSchema,
              {
                method: 'POST',
                body: { assigneeMembershipId, expectedVersion: workOrder.version },
                organizationId: currentOrgId,
              },
            );
            await invalidateWorkOrderData();
          }}
        />
      ) : null}

      {canSubmitCompletion ? (
        <CompletionForm
          key={`complete-${workOrder.id}-${workOrder.version}`}
          workOrder={workOrder}
          onSave={async (summary) => {
            await mutateData(
              `/api/v1/work-orders/${workOrder.id}/completion`,
              workOrderResponseSchema,
              {
                method: 'POST',
                body: { summary, expectedVersion: workOrder.version },
                organizationId: currentOrgId,
              },
            );
            await invalidateWorkOrderData();
          }}
        />
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ClipboardCheck className="size-4 text-primary" aria-hidden />
            Completion submissions
          </CardTitle>
          <CardDescription>
            Append-only evidence submitted by the person doing the work. Verification is a separate
            decision by someone else.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex min-w-0 flex-col gap-4">
          {completionsQuery.isPending ? (
            <div
              className="h-16 animate-pulse rounded-lg bg-surface-hover"
              role="status"
              aria-label="Loading completions"
            />
          ) : completionsQuery.isError ? (
            <p className="text-sm text-danger" role="alert">
              Completion submissions could not be loaded.{' '}
              <button
                type="button"
                className="font-medium underline"
                onClick={() => void completionsQuery.refetch()}
              >
                Retry
              </button>
            </p>
          ) : (completionsQuery.data ?? []).length === 0 ? (
            <p className="text-sm text-text-secondary">
              No completion has been submitted for this work order yet.
            </p>
          ) : (
            <ul className="flex min-w-0 flex-col gap-4" aria-label="Completion submissions">
              {(completionsQuery.data ?? []).map((completion) => (
                <li
                  key={completion.id}
                  className="min-w-0 border-b border-border pb-4 last:border-b-0 last:pb-0"
                >
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className="text-sm font-medium">
                      {completion.submittedByName ?? 'A member'}
                    </span>
                    <time className="text-xs text-text-muted" dateTime={completion.submittedAt}>
                      {formatDateTime(completion.submittedAt)}
                    </time>
                    {completion.reviewOutcome === 'verified' ? (
                      <Badge tone="success">Verified</Badge>
                    ) : completion.reviewOutcome === 'rejected' ? (
                      <Badge tone="danger">Rejected</Badge>
                    ) : (
                      <Badge tone="warning">Awaiting review</Badge>
                    )}
                  </div>
                  <p className="mt-1 text-sm whitespace-pre-wrap break-words">
                    {completion.summary}
                  </p>
                  {completion.rejectionReason ? (
                    <p className="mt-1 text-sm text-danger">
                      Rejected: {completion.rejectionReason}
                    </p>
                  ) : null}
                  {completion.reviewedAt ? (
                    <p className="mt-1 text-xs text-text-muted">
                      Reviewed · {formatDateTime(completion.reviewedAt)}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <MessageSquare className="size-4 text-primary" aria-hidden />
            Comments
          </CardTitle>
        </CardHeader>
        <CardContent className="flex min-w-0 flex-col gap-4">
          {commentsQuery.isPending ? (
            <div
              className="h-16 animate-pulse rounded-lg bg-surface-hover"
              role="status"
              aria-label="Loading comments"
            />
          ) : commentsQuery.isError ? (
            <p className="text-sm text-danger" role="alert">
              Comments could not be loaded.{' '}
              <button
                type="button"
                className="font-medium underline"
                onClick={() => void commentsQuery.refetch()}
              >
                Retry
              </button>
            </p>
          ) : (commentsQuery.data ?? []).length === 0 ? (
            <p className="text-sm text-text-secondary">No comments yet on this work order.</p>
          ) : (
            <ul className="flex min-w-0 flex-col gap-4" aria-label="Work-order comments">
              {(commentsQuery.data ?? []).map((comment) => (
                <li
                  key={comment.id}
                  className="min-w-0 border-b border-border pb-4 last:border-b-0 last:pb-0"
                >
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className="text-sm font-medium">{comment.authorName ?? 'A member'}</span>
                    {comment.visibility === 'internal' ? (
                      <Badge tone="warning">Internal note</Badge>
                    ) : null}
                    <time className="text-xs text-text-muted" dateTime={comment.createdAt}>
                      {formatDateTime(comment.createdAt)}
                    </time>
                  </div>
                  <p className="mt-1 text-sm whitespace-pre-wrap break-words">{comment.body}</p>
                </li>
              ))}
            </ul>
          )}

          {canComment && !terminal ? (
            <CommentForm
              canViewInternal={canViewInternal}
              onSave={async (input) => {
                await mutateData(
                  `/api/v1/work-orders/${workOrder.id}/comments`,
                  workOrderCommentResponseSchema,
                  { method: 'POST', body: input, organizationId: currentOrgId },
                );
                await invalidateWorkOrderData();
              }}
            />
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <History className="size-4 text-primary" aria-hidden />
            Activity
          </CardTitle>
          <CardDescription>Recorded changes for this work order, oldest first.</CardDescription>
        </CardHeader>
        <CardContent>
          {activityQuery.isPending ? (
            <div
              className="h-16 animate-pulse rounded-lg bg-surface-hover"
              role="status"
              aria-label="Loading activity"
            />
          ) : activityQuery.isError ? (
            <p className="text-sm text-danger" role="alert">
              Activity could not be loaded.{' '}
              <button
                type="button"
                className="font-medium underline"
                onClick={() => void activityQuery.refetch()}
              >
                Retry
              </button>
            </p>
          ) : (
            <ol className="flex min-w-0 flex-col gap-3" aria-label="Work-order activity">
              {(activityQuery.data ?? []).map((entry) => (
                <li
                  key={entry.id}
                  className="flex min-w-0 flex-wrap items-baseline gap-x-3 text-sm"
                >
                  <span className="min-w-0 font-medium break-words">
                    {workOrderActivityLabel(entry)}
                  </span>
                  <span className="text-xs text-text-muted">
                    {entry.actorName ?? 'System'} · {formatDateTime(entry.createdAt)}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </CardContent>
      </Card>

      {canManageCosts ? (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Hammer className="size-4 text-primary" aria-hidden />
              Recorded costs
            </CardTitle>
            <CardDescription>
              Append-only maintenance cost entries for this work order. Totals feed the cost report
              and exports.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex min-w-0 flex-col gap-4">
            {costEntriesQuery.isPending ? (
              <div
                className="h-16 animate-pulse rounded-lg bg-surface-hover"
                role="status"
                aria-label="Loading cost entries"
              />
            ) : costEntriesQuery.isError ? (
              <p className="text-sm text-danger" role="alert">
                Cost entries could not be loaded.{' '}
                <button
                  type="button"
                  className="font-medium underline"
                  onClick={() => void costEntriesQuery.refetch()}
                >
                  Retry
                </button>
              </p>
            ) : (
              <>
                <ul className="flex min-w-0 flex-col gap-4" aria-label="Recorded cost entries">
                  {(costEntriesQuery.data ?? []).map((entry) => (
                    <li
                      key={entry.id}
                      className="min-w-0 border-b border-border pb-4 last:border-b-0 last:pb-0"
                    >
                      <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 text-sm">
                        <span className="font-medium break-words">{entry.category}</span>
                        <span className="font-mono font-medium text-primary">
                          {entry.currency}{' '}
                          {entry.amount.toLocaleString(undefined, {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}
                        </span>
                        <time className="text-xs text-text-muted" dateTime={entry.recordedAt}>
                          {formatDateTime(entry.recordedAt)}
                        </time>
                      </div>
                      {entry.description ? (
                        <p className="mt-1 text-sm text-text-secondary">{entry.description}</p>
                      ) : null}
                      {entry.attachmentReference ? (
                        <p className="mt-1 text-xs text-text-muted">
                          Reference: {entry.attachmentReference}
                        </p>
                      ) : null}
                    </li>
                  ))}
                </ul>
                {(costEntriesQuery.data ?? []).length === 0 ? (
                  <p className="text-sm text-text-secondary">
                    No cost entries recorded for this work order yet.
                  </p>
                ) : null}
              </>
            )}
          </CardContent>
        </Card>
      ) : null}

      {canManageCosts ? (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Hammer className="size-4 text-primary" aria-hidden />
              Record cost
            </CardTitle>
            <CardDescription>
              Enter an actual maintenance cost (labor, parts, materials, external service, or
              other). Amounts are recorded as an append-only ledger; corrections use a new entry,
              not a negative write.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <CostEntryForm
              _workOrderId={workOrder.id}
              onSuccess={costEntryMutation.mutate}
              isPending={costEntryMutation.isPending}
              error={costEntryError}
              amountCents={costAmountCents}
              _setAmountCents={setCostAmountCents}
              description={costDescription}
              setDescription={setCostDescription}
              category={costCategory}
              setCategory={setCostCategory}
              currency={costCurrency}
              setCurrency={setCostCurrency}
              attachmentReference={costAttachmentReference}
              setAttachmentReference={setCostAttachmentReference}
            />
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}

function CostEntryForm({
  _workOrderId,
  onSuccess,
  isPending,
  error,
  amountCents,
  _setAmountCents,
  description,
  setDescription,
  category,
  setCategory,
  currency,
  setCurrency,
  attachmentReference,
  setAttachmentReference,
}: {
  _workOrderId: string;
  onSuccess: (input: {
    amountCents: number;
    currency: string;
    category: CostCategory;
    description?: string;
    attachmentReference?: string;
  }) => void;
  isPending: boolean;
  error: string | null;
  amountCents: string;
  _setAmountCents: (v: string) => void;
  description: string;
  setDescription: (v: string) => void;
  category: CostCategory;
  setCategory: (v: CostCategory) => void;
  currency: string;
  setCurrency: (v: string) => void;
  attachmentReference: string;
  setAttachmentReference: (v: string) => void;
}) {
  const [minor, setMinor] = useState(amountCents);
  const [localError, setLocalError] = useState<string | null>(null);

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    setLocalError(null);
    const cents = Number(minor);
    if (!Number.isFinite(cents) || cents < 0) {
      setLocalError('Enter a valid non-negative amount.');
      return;
    }
    const input: {
      amountCents: number;
      currency: string;
      category: CostCategory;
      description?: string;
      attachmentReference?: string;
    } = { amountCents: cents, currency, category };
    const desc = description.trim();
    if (desc) input.description = desc;
    const ref = attachmentReference.trim();
    if (ref) input.attachmentReference = ref;
    onSuccess(input);
  };

  return (
    <form className="flex min-w-0 flex-col gap-3" onSubmit={(e) => void onSubmit(e)} noValidate>
      {error ? (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      ) : localError ? (
        <p className="text-sm text-danger" role="alert">
          {localError}
        </p>
      ) : null}
      <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor="work-order-cost-amount" className="text-sm font-medium">
            Amount
          </label>
          <div className="relative">
            <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-text-muted">
              {currency === 'USD'
                ? '$'
                : currency === 'EUR'
                  ? '€'
                  : currency === 'GBP'
                    ? '£'
                    : currency}
            </span>
            <Input
              id="work-order-cost-amount"
              className="pl-8"
              value={minor}
              onChange={(event) => setMinor(event.target.value.replace(/[^0-9]/g, ''))}
              placeholder="0"
              disabled={isPending}
            />
          </div>
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor="work-order-cost-currency" className="text-sm font-medium">
            Currency
          </label>
          <select
            id="work-order-cost-currency"
            className={selectClassName}
            value={currency}
            disabled={isPending}
            onChange={(event) => setCurrency(event.target.value)}
          >
            <option value="USD">USD</option>
            <option value="EUR">EUR</option>
            <option value="GBP">GBP</option>
          </select>
        </div>
        <div className="flex min-w-0 flex-col gap-1.5 sm:col-span-2">
          <label htmlFor="work-order-cost-category" className="text-sm font-medium">
            Category
          </label>
          <select
            id="work-order-cost-category"
            className={selectClassName}
            value={category}
            disabled={isPending}
            onChange={(event) => setCategory(event.target.value as CostCategory)}
          >
            {(['labor', 'parts', 'materials', 'external_service', 'other'] as const).map((cat) => (
              <option key={cat} value={cat}>
                {cat.replace('_', ' ').replace(/\b\w/g, (c) => c.toUpperCase())}
              </option>
            ))}
          </select>
        </div>
        <div className="flex min-w-0 flex-col gap-1.5 sm:col-span-3">
          <label htmlFor="work-order-cost-description" className="text-sm font-medium">
            Description
          </label>
          <textarea
            id="work-order-cost-description"
            className={textareaClassName}
            rows={2}
            value={description}
            maxLength={1000}
            placeholder="What was purchased or who performed the labor"
            onChange={(event) => setDescription(event.target.value)}
            disabled={isPending}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-1.5 sm:col-span-3">
          <label htmlFor="work-order-cost-attachment" className="text-sm font-medium">
            Attachment reference
          </label>
          <Input
            id="work-order-cost-attachment"
            value={attachmentReference}
            maxLength={500}
            placeholder="Invoice or receipt number (optional)"
            onChange={(event) => setAttachmentReference(event.target.value)}
            disabled={isPending}
          />
        </div>
      </div>
      <div className="flex min-w-0 flex-wrap gap-2">
        <Button type="submit" disabled={isPending || !minor.trim()}>
          {isPending ? 'Recording…' : 'Record cost'}
        </Button>
      </div>
    </form>
  );
}

function DetailItem({ label, value, href }: { label: string; value: string; href?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium tracking-wide text-text-muted uppercase">{label}</dt>
      <dd className="mt-0.5 truncate text-sm">
        {href ? (
          <Link to={href} className="font-medium text-primary hover:underline">
            {value}
          </Link>
        ) : (
          value
        )}
      </dd>
    </div>
  );
}

function AssignmentPanel({
  workOrder,
  members,
  membersLoading,
  onSave,
}: {
  workOrder: WorkOrderResponse;
  members: Array<{
    id: string;
    name?: string | undefined;
    email?: string | undefined;
    role: string;
  }>;
  membersLoading: boolean;
  onSave: (assigneeMembershipId: string | null) => Promise<void>;
}) {
  const [selected, setSelected] = useState(workOrder.assigneeMembershipId ?? '');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const save = async (assigneeMembershipId: string | null) => {
    setError(null);
    setSaving(true);
    try {
      await onSave(assigneeMembershipId);
    } catch (err) {
      setError(errorMessage(err, 'Assignment could not be saved. Reload and try again.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Assignment</CardTitle>
        <CardDescription>
          Assign a technician, facility manager, or organization admin in this organization. The
          assignee can then start and complete the work.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-3">
        {error ? (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        ) : null}
        <div className="flex min-w-0 flex-wrap items-end gap-2">
          <div className="flex min-w-0 flex-1 flex-col gap-1.5 sm:max-w-xs">
            <label htmlFor="work-order-assignee-select" className="text-sm font-medium">
              Assignee
            </label>
            <select
              id="work-order-assignee-select"
              className={selectClassName}
              value={selected}
              disabled={membersLoading}
              onChange={(event) => setSelected(event.target.value)}
            >
              <option value="">Select a member</option>
              {members.map((member) => (
                <option key={member.id} value={member.id}>
                  {member.name ?? member.email ?? 'Member'}
                </option>
              ))}
            </select>
          </div>
          <Button
            type="button"
            disabled={saving || !selected || selected === (workOrder.assigneeMembershipId ?? '')}
            onClick={() => void save(selected)}
          >
            {saving ? 'Saving…' : 'Assign'}
          </Button>
          {workOrder.assigneeMembershipId ? (
            <Button
              type="button"
              variant="secondary"
              disabled={saving}
              onClick={() => void save(null)}
            >
              Remove assignee
            </Button>
          ) : null}
        </div>
        {membersLoading ? (
          <p className="text-sm text-text-muted" role="status">
            Loading members…
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}

function CompletionForm({
  workOrder,
  onSave,
}: {
  workOrder: WorkOrderResponse;
  onSave: (summary: string) => Promise<void>;
}) {
  const [summary, setSummary] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    const parsed = submitWorkOrderCompletionRequestSchema.safeParse({
      summary,
      expectedVersion: workOrder.version,
    });
    if (!parsed.success) {
      setError('Write a short completion summary describing the work done and any test performed.');
      return;
    }
    setSaving(true);
    try {
      await onSave(parsed.data.summary);
      setSummary('');
    } catch (err) {
      setError(errorMessage(err, 'Completion could not be submitted. Reload and try again.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Submit completion</CardTitle>
        <CardDescription>
          Submitting moves this work order to awaiting verification. A reviewer who did not do the
          work verifies or rejects it.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form className="flex min-w-0 flex-col gap-4" onSubmit={(e) => void onSubmit(e)} noValidate>
          {error ? (
            <p className="text-sm text-danger" role="alert">
              {error}
            </p>
          ) : null}
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor="completion-summary" className="text-sm font-medium">
              Completion summary
            </label>
            <textarea
              id="completion-summary"
              className={textareaClassName}
              rows={4}
              value={summary}
              maxLength={5000}
              placeholder="What was done, and how it was checked"
              onChange={(event) => setSummary(event.target.value)}
            />
          </div>
          <div>
            <Button type="submit" disabled={saving || !summary.trim()}>
              {saving ? 'Submitting…' : 'Submit for verification'}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

function CommentForm({
  canViewInternal,
  onSave,
}: {
  canViewInternal: boolean;
  onSave: (input: { body: string; visibility: 'public' | 'internal' }) => Promise<void>;
}) {
  const [body, setBody] = useState('');
  const [visibility, setVisibility] = useState<'public' | 'internal'>('public');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    const parsed = createWorkOrderCommentRequestSchema.safeParse({
      body: body.trim(),
      visibility: canViewInternal ? visibility : 'public',
    });
    if (!parsed.success) {
      setError('Write a comment before posting.');
      return;
    }
    setSaving(true);
    try {
      await onSave(parsed.data);
      setBody('');
      setVisibility('public');
    } catch (err) {
      setError(errorMessage(err, 'Comment could not be posted. Please try again.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      className="flex min-w-0 flex-col gap-3 border-t border-border pt-4"
      onSubmit={(e) => void onSubmit(e)}
      noValidate
    >
      {error ? (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor="work-order-comment-body" className="text-sm font-medium">
          Add a comment
        </label>
        <textarea
          id="work-order-comment-body"
          className={textareaClassName}
          rows={3}
          value={body}
          maxLength={2000}
          placeholder="Share an update the work-order participants should see."
          onChange={(event) => setBody(event.target.value)}
        />
      </div>
      {canViewInternal ? (
        <div className="flex min-w-0 max-w-xs flex-col gap-1.5">
          <label htmlFor="work-order-comment-visibility" className="text-sm font-medium">
            Visibility
          </label>
          <select
            id="work-order-comment-visibility"
            className={selectClassName}
            value={visibility}
            onChange={(event) => setVisibility(event.target.value as 'public' | 'internal')}
          >
            <option value="public">Public to participants</option>
            <option value="internal">Internal note (staff only)</option>
          </select>
        </div>
      ) : (
        <p className="text-xs text-text-muted">
          Comments are visible to work-order participants and managers.
        </p>
      )}
      <div>
        <Button type="submit" disabled={saving || !body.trim()}>
          {saving ? 'Posting…' : 'Post comment'}
        </Button>
      </div>
    </form>
  );
}
