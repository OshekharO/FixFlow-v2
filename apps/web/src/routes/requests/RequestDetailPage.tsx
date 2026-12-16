import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  CircleAlert,
  ClipboardList,
  Hammer,
  History,
  MessageSquare,
} from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { z } from 'zod';
import {
  PERMISSIONS,
  REQUEST_ASSIGNABLE_ROLES,
  getAvailableTransitions,
  isTerminalRequestStatus,
  maintenanceRequestResponseSchema,
  membershipResponseSchema,
  priorityValues,
  requestActivityResponseSchema,
  requestCategoryValues,
  requestCommentResponseSchema,
  updateMaintenanceRequestRequestSchema,
  workOrderResponseSchema,
  type MaintenanceRequestResponse,
  type PermissionKey,
  type Priority,
  type RequestCategory,
  type RequestTransitionAction,
} from '@fixflow/shared';
import { EmptyState } from '@/components/EmptyState';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, selectClassName } from '@/components/ui/input';
import { ApiClientError, fetchData, mutateData } from '@/lib/api';
import { ROUTES, workOrderDetailPath } from '@/lib/routes';
import {
  ACTION_LABELS,
  CATEGORY_LABELS,
  DESTRUCTIVE_ACTIONS,
  PRIORITY_LABELS,
  PRIORITY_TONES,
  STATUS_LABELS,
  STATUS_TONES,
  activityLabel,
  formatDateTime,
} from '@/lib/request-labels';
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
 * Maintenance request detail (Phase 4): persisted record, edit form,
 * lifecycle actions derived from the shared matrix (the API re-checks
 * every action server-side), assignment, comments with internal-note
 * filtering, and the audit-backed activity timeline. Query keys include
 * the organization id so tenant switches never show stale rows.
 */
export default function RequestDetailPage() {
  const { requestId } = useParams<{ requestId: string }>();
  const navigate = useNavigate();
  const { currentOrgId, tenant, permissions, hasPermission } = useSession();
  const queryClient = useQueryClient();

  const [reason, setReason] = useState('');
  const [pendingAction, setPendingAction] = useState<RequestTransitionAction | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const requestQuery = useQuery({
    queryKey: ['request', currentOrgId, requestId],
    queryFn: () =>
      fetchData(`/api/v1/requests/${requestId}`, maintenanceRequestResponseSchema, {
        organizationId: currentOrgId ?? undefined,
      }),
    enabled: Boolean(currentOrgId && requestId),
  });

  const commentsQuery = useQuery({
    queryKey: ['request-comments', currentOrgId, requestId],
    queryFn: () =>
      fetchData(`/api/v1/requests/${requestId}/comments`, z.array(requestCommentResponseSchema), {
        organizationId: currentOrgId ?? undefined,
      }),
    enabled: Boolean(currentOrgId && requestId && requestQuery.data),
  });

  const activityQuery = useQuery({
    queryKey: ['request-activity', currentOrgId, requestId],
    queryFn: () =>
      fetchData(`/api/v1/requests/${requestId}/activity`, z.array(requestActivityResponseSchema), {
        organizationId: currentOrgId ?? undefined,
      }),
    enabled: Boolean(currentOrgId && requestId && requestQuery.data),
  });

  const canAssign = hasPermission(PERMISSIONS.requestsAssign);
  const membersQuery = useQuery({
    queryKey: ['organization-members', currentOrgId],
    queryFn: () =>
      fetchData('/api/v1/organization/members', z.array(membershipResponseSchema), {
        organizationId: currentOrgId ?? undefined,
      }),
    enabled: Boolean(currentOrgId) && canAssign,
  });

  const invalidateRequestData = async () => {
    await queryClient.invalidateQueries({ queryKey: ['request', currentOrgId, requestId] });
    await queryClient.invalidateQueries({
      queryKey: ['request-comments', currentOrgId, requestId],
    });
    await queryClient.invalidateQueries({
      queryKey: ['request-activity', currentOrgId, requestId],
    });
    await queryClient.invalidateQueries({ queryKey: ['requests', currentOrgId] });
    await queryClient.invalidateQueries({ queryKey: ['dashboard', currentOrgId] });
  };

  const request = requestQuery.data ?? null;

  const transitionMutation = useMutation({
    mutationFn: (action: RequestTransitionAction) =>
      mutateData(`/api/v1/requests/${requestId}/transitions`, maintenanceRequestResponseSchema, {
        method: 'POST',
        body: {
          action,
          expectedVersion: request?.version ?? 0,
          ...(reason.trim() ? { reason: reason.trim() } : {}),
        },
        organizationId: currentOrgId ?? undefined,
      }),
    onSuccess: async () => {
      setPendingAction(null);
      setReason('');
      setActionError(null);
      await invalidateRequestData();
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
          icon={ClipboardList}
          title="No organization selected"
          description="Select an organization to open its maintenance requests."
        />
      </div>
    );
  }

  if (requestQuery.isPending) {
    return (
      <div className="flex min-w-0 flex-col gap-4" role="status" aria-label="Loading request">
        <div className="h-10 w-56 animate-pulse rounded-lg bg-surface-hover" />
        <div className="h-40 animate-pulse rounded-lg bg-surface-hover" />
        <div className="h-32 animate-pulse rounded-lg bg-surface-hover" />
      </div>
    );
  }

  if (requestQuery.isError || !request) {
    const isNotFound = errorStatus(requestQuery.error) === 404;
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <EmptyState
          icon={isNotFound ? ClipboardList : CircleAlert}
          title={isNotFound ? 'Request not found' : 'Request unavailable'}
          description={
            isNotFound
              ? 'This request does not exist in the selected organization, or it is not visible to your role.'
              : 'We could not load this request. Your session is still valid, please retry.'
          }
        >
          <div className="flex flex-wrap gap-2">
            {!isNotFound ? (
              <Button type="button" variant="secondary" onClick={() => void requestQuery.refetch()}>
                Retry
              </Button>
            ) : null}
            <Button variant="secondary" asChild>
              <Link to={ROUTES.requests}>Back to requests</Link>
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
  const availableActions = getAvailableTransitions(request, actorContext);
  const terminal = isTerminalRequestStatus(request.status);
  const canEdit = hasPermission(PERMISSIONS.requestsUpdate) && !terminal;
  const canSetCritical = hasPermission(PERMISSIONS.requestsChangePriority);
  const canViewInternal = hasPermission(PERMISSIONS.requestsViewInternalNotes);
  const canComment = hasPermission(PERMISSIONS.requestsComment);
  const assignableMembers = (membersQuery.data ?? []).filter(
    (member) =>
      member.status === 'active' &&
      (REQUEST_ASSIGNABLE_ROLES as readonly string[]).includes(member.role),
  );

  const runTransition = (action: RequestTransitionAction) => {
    setActionError(null);
    transitionMutation.mutate(action);
  };

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex min-w-0 flex-col gap-3">
        <Link
          to={ROUTES.requests}
          className="inline-flex min-h-11 items-center gap-2 text-sm font-medium text-text-secondary hover:text-primary"
        >
          <ArrowLeft className="size-4" aria-hidden />
          Back to requests
        </Link>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="font-mono text-xs font-medium text-text-secondary">
            {request.number}
          </span>
          <Badge tone={STATUS_TONES[request.status]}>{STATUS_LABELS[request.status]}</Badge>
          <Badge tone={PRIORITY_TONES[request.priority]}>
            {PRIORITY_LABELS[request.priority]} priority
          </Badge>
        </div>
        <h1 className="min-w-0 text-2xl font-semibold tracking-tight break-words">
          {request.title}
        </h1>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Details</CardTitle>
        </CardHeader>
        <CardContent className="flex min-w-0 flex-col gap-5">
          <dl className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <DetailItem label="Category" value={CATEGORY_LABELS[request.category]} />
            <DetailItem label="Reported by" value={request.requesterName ?? 'A member'} />
            <DetailItem label="Assigned to" value={request.assigneeName ?? 'Unassigned'} />
            <DetailItem label="Submitted" value={formatDateTime(request.createdAt)} />
            <DetailItem label="Last updated" value={formatDateTime(request.updatedAt)} />
            {request.completedAt ? (
              <DetailItem label="Resolved" value={formatDateTime(request.completedAt)} />
            ) : null}
            {request.verifiedAt ? (
              <DetailItem label="Verified closed" value={formatDateTime(request.verifiedAt)} />
            ) : null}
            {request.workOrderId ? (
              <DetailItem
                label="Work order"
                value="View linked work order"
                href={workOrderDetailPath(request.workOrderId)}
              />
            ) : null}
          </dl>
          <div className="min-w-0">
            <h2 className="text-sm font-medium text-text-secondary">Description</h2>
            <p className="mt-1 text-sm whitespace-pre-wrap break-words">{request.description}</p>
          </div>
        </CardContent>
      </Card>

      {availableActions.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>Available actions</CardTitle>
            <CardDescription>
              Actions reflect your role and this request status. The server re-checks every action
              before saving.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex min-w-0 flex-col gap-3">
            {actionError ? (
              <p className="text-sm text-danger" role="alert">
                {actionError}
              </p>
            ) : null}
            <div className="flex min-w-0 max-w-md flex-col gap-1.5">
              <label htmlFor="transition-reason" className="text-sm font-medium">
                Reason (optional)
              </label>
              <Input
                id="transition-reason"
                value={reason}
                maxLength={500}
                placeholder="Recorded with this status change"
                onChange={(event) => setReason(event.target.value)}
              />
            </div>
            {pendingAction ? (
              <div className="flex min-w-0 flex-wrap items-center gap-2" role="alert">
                <p className="text-sm font-medium">
                  Confirm: {ACTION_LABELS[pendingAction]}? This updates the request status right
                  away.
                </p>
                <Button
                  type="button"
                  variant="danger"
                  disabled={transitionMutation.isPending}
                  onClick={() => runTransition(pendingAction)}
                >
                  {transitionMutation.isPending
                    ? 'Saving…'
                    : `Yes, ${ACTION_LABELS[pendingAction].toLowerCase()}`}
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
                    variant={DESTRUCTIVE_ACTIONS.has(action) ? 'danger' : 'primary'}
                    disabled={transitionMutation.isPending}
                    onClick={() => {
                      if (DESTRUCTIVE_ACTIONS.has(action)) {
                        setActionError(null);
                        setPendingAction(action);
                      } else {
                        runTransition(action);
                      }
                    }}
                  >
                    {ACTION_LABELS[action]}
                  </Button>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      ) : null}

      {request.status === 'approved' && hasPermission(PERMISSIONS.workOrdersConvert) ? (
        <ConvertToWorkOrderForm
          key={`convert-${request.id}-${request.version}`}
          request={request}
          onCreated={async (workOrderId) => {
            await invalidateRequestData();
            await queryClient.invalidateQueries({ queryKey: ['work-orders', currentOrgId] });
            void navigate(workOrderDetailPath(workOrderId));
          }}
        />
      ) : null}

      {request.workOrderId ? (
        <Card>
          <CardContent className="flex min-w-0 flex-wrap items-center gap-3 pt-6">
            <Hammer className="size-5 shrink-0 text-primary" aria-hidden />
            <p className="min-w-0 flex-1 text-sm">
              This approved request has been converted to a work order. Assignment, execution, and
              verification now happen there.
            </p>
            <Button variant="secondary" asChild>
              <Link to={workOrderDetailPath(request.workOrderId)}>View work order</Link>
            </Button>
          </CardContent>
        </Card>
      ) : null}

      {canAssign && !terminal ? (
        <AssignmentPanel
          key={`assign-${request.id}-${request.version}`}
          request={request}
          members={assignableMembers}
          membersLoading={membersQuery.isPending}
          onSave={async (assigneeMembershipId) => {
            await mutateData(
              `/api/v1/requests/${request.id}/assignment`,
              maintenanceRequestResponseSchema,
              {
                method: 'POST',
                body: { assigneeMembershipId, expectedVersion: request.version },
                organizationId: currentOrgId,
              },
            );
            await invalidateRequestData();
          }}
        />
      ) : null}

      {canEdit ? (
        <EditRequestForm
          key={`edit-${request.id}-${request.version}`}
          request={request}
          canSetCritical={canSetCritical}
          onSave={async (patch) => {
            await mutateData(`/api/v1/requests/${request.id}`, maintenanceRequestResponseSchema, {
              method: 'PATCH',
              body: patch,
              organizationId: currentOrgId,
            });
            await invalidateRequestData();
          }}
        />
      ) : null}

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
            <p className="text-sm text-text-secondary">No comments yet on this request.</p>
          ) : (
            <ul className="flex min-w-0 flex-col gap-4" aria-label="Request comments">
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

          {canComment ? (
            <CommentForm
              canViewInternal={canViewInternal}
              onSave={async (input) => {
                await mutateData(
                  `/api/v1/requests/${request.id}/comments`,
                  requestCommentResponseSchema,
                  {
                    method: 'POST',
                    body: input,
                    organizationId: currentOrgId,
                  },
                );
                await invalidateRequestData();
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
          <CardDescription>Recorded changes for this request, oldest first.</CardDescription>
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
            <ol className="flex min-w-0 flex-col gap-3" aria-label="Request activity">
              {(activityQuery.data ?? []).map((entry) => (
                <li
                  key={entry.id}
                  className="flex min-w-0 flex-wrap items-baseline gap-x-3 text-sm"
                >
                  <span className="min-w-0 font-medium break-words">{activityLabel(entry)}</span>
                  <span className="text-xs text-text-muted">
                    {entry.actorName ?? 'System'} · {formatDateTime(entry.createdAt)}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function ConvertToWorkOrderForm({
  request,
  onCreated,
}: {
  request: MaintenanceRequestResponse;
  onCreated: (workOrderId: string) => Promise<void>;
}) {
  const { currentOrgId } = useSession();
  const [instructions, setInstructions] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    const due = dueDate ? new Date(dueDate) : null;
    const body: Record<string, unknown> = { expectedVersion: request.version };
    if (instructions.trim()) body.instructions = instructions.trim();
    if (due && !Number.isNaN(due.getTime())) body.dueDate = due.toISOString();
    setSaving(true);
    try {
      const created = await mutateData(
        `/api/v1/requests/${request.id}/work-order`,
        workOrderResponseSchema,
        { method: 'POST', body, organizationId: currentOrgId ?? undefined },
      );
      await onCreated(created.id);
    } catch (err) {
      setError(
        errorMessage(
          err,
          'The work order could not be created. Reload and try again; if one was just created, it will be linked here.',
        ),
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Hammer className="size-4 text-primary" aria-hidden />
          Create work order
        </CardTitle>
        <CardDescription>
          Converts this approved request into a work order for assignment and execution. Exactly one
          work order can be created from this request.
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
            <label htmlFor="convert-instructions" className="text-sm font-medium">
              Instructions (optional)
            </label>
            <textarea
              id="convert-instructions"
              className={textareaClassName}
              rows={3}
              value={instructions}
              maxLength={5000}
              placeholder="Leave empty to use the request description"
              onChange={(event) => setInstructions(event.target.value)}
            />
          </div>
          <div className="flex min-w-0 max-w-xs flex-col gap-1.5">
            <label htmlFor="convert-due-date" className="text-sm font-medium">
              Due date (optional)
            </label>
            <Input
              id="convert-due-date"
              type="datetime-local"
              value={dueDate}
              onChange={(event) => setDueDate(event.target.value)}
            />
          </div>
          <div>
            <Button type="submit" disabled={saving}>
              {saving ? 'Creating…' : 'Create work order'}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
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

function EditRequestForm({
  request,
  canSetCritical,
  onSave,
}: {
  request: MaintenanceRequestResponse;
  canSetCritical: boolean;
  onSave: (patch: ReturnType<typeof updateMaintenanceRequestRequestSchema.parse>) => Promise<void>;
}) {
  const [title, setTitle] = useState(request.title);
  const [description, setDescription] = useState(request.description);
  const [category, setCategory] = useState<RequestCategory>(request.category);
  const [priority, setPriority] = useState<Priority>(request.priority);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);
    const parsed = updateMaintenanceRequestRequestSchema.safeParse({
      title,
      description,
      category,
      priority,
      expectedVersion: request.version,
    });
    if (!parsed.success) {
      const errors: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path.join('.');
        if (!errors[key]) errors[key] = issue.message;
      }
      setFieldErrors(errors);
      return;
    }
    setFieldErrors({});
    setSaving(true);
    try {
      await onSave(parsed.data);
    } catch (err) {
      setFormError(errorMessage(err, 'Edits could not be saved. Reload and try again.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Edit request</CardTitle>
        <CardDescription>
          Changes save against the current version and appear in activity.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form className="flex min-w-0 flex-col gap-4" onSubmit={(e) => void onSubmit(e)} noValidate>
          {formError ? (
            <p className="text-sm text-danger" role="alert">
              {formError}
            </p>
          ) : null}
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor="edit-title" className="text-sm font-medium">
              Title
            </label>
            <Input
              id="edit-title"
              value={title}
              maxLength={120}
              aria-invalid={fieldErrors.title ? true : undefined}
              onChange={(event) => setTitle(event.target.value)}
            />
            {fieldErrors.title ? (
              <p className="text-sm text-danger" role="alert">
                {fieldErrors.title}
              </p>
            ) : null}
          </div>
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor="edit-description" className="text-sm font-medium">
              Description
            </label>
            <textarea
              id="edit-description"
              className={textareaClassName}
              rows={5}
              value={description}
              maxLength={5000}
              aria-invalid={fieldErrors.description ? true : undefined}
              onChange={(event) => setDescription(event.target.value)}
            />
            {fieldErrors.description ? (
              <p className="text-sm text-danger" role="alert">
                {fieldErrors.description}
              </p>
            ) : null}
          </div>
          <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="flex min-w-0 flex-col gap-1.5">
              <label htmlFor="edit-category" className="text-sm font-medium">
                Category
              </label>
              <select
                id="edit-category"
                className={selectClassName}
                value={category}
                onChange={(event) => setCategory(event.target.value as RequestCategory)}
              >
                {requestCategoryValues.map((value) => (
                  <option key={value} value={value}>
                    {CATEGORY_LABELS[value]}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex min-w-0 flex-col gap-1.5">
              <label htmlFor="edit-priority" className="text-sm font-medium">
                Priority
              </label>
              <select
                id="edit-priority"
                className={selectClassName}
                value={priority}
                onChange={(event) => setPriority(event.target.value as Priority)}
              >
                {priorityValues.map((value) => (
                  <option
                    key={value}
                    value={value}
                    disabled={
                      value === 'critical' && !canSetCritical && request.priority !== 'critical'
                    }
                  >
                    {PRIORITY_LABELS[value]}
                  </option>
                ))}
              </select>
              {!canSetCritical ? (
                <p className="text-xs text-text-muted">
                  Only reviewers can raise priority to Critical.
                </p>
              ) : null}
            </div>
          </div>
          <div>
            <Button type="submit" disabled={saving}>
              {saving ? 'Saving…' : 'Save changes'}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

function AssignmentPanel({
  request,
  members,
  membersLoading,
  onSave,
}: {
  request: MaintenanceRequestResponse;
  members: Array<{
    id: string;
    name?: string | undefined;
    email?: string | undefined;
    role: string;
  }>;
  membersLoading: boolean;
  onSave: (assigneeMembershipId: string | null) => Promise<void>;
}) {
  const [selected, setSelected] = useState(request.assigneeMembershipId ?? '');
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
          Assign a technician, facility manager, or organization admin in this organization.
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
            <label htmlFor="assignee-select" className="text-sm font-medium">
              Assignee
            </label>
            <select
              id="assignee-select"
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
            disabled={saving || !selected || selected === (request.assigneeMembershipId ?? '')}
            onClick={() => void save(selected)}
          >
            {saving ? 'Saving…' : 'Assign'}
          </Button>
          {request.assigneeMembershipId ? (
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
    const trimmed = body.trim();
    if (!trimmed) {
      setError('Write a comment before posting.');
      return;
    }
    setSaving(true);
    try {
      await onSave({ body: trimmed, visibility: canViewInternal ? visibility : 'public' });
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
    >
      {error ? (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor="comment-body" className="text-sm font-medium">
          Add a comment
        </label>
        <textarea
          id="comment-body"
          className={textareaClassName}
          rows={3}
          value={body}
          maxLength={2000}
          placeholder="Share an update the request participants should see."
          onChange={(event) => setBody(event.target.value)}
        />
      </div>
      {canViewInternal ? (
        <div className="flex min-w-0 max-w-xs flex-col gap-1.5">
          <label htmlFor="comment-visibility" className="text-sm font-medium">
            Visibility
          </label>
          <select
            id="comment-visibility"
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
          Comments are visible to request participants and reviewers.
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
