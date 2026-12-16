import { useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ClipboardList } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import {
  PERMISSIONS,
  createMaintenanceRequestRequestSchema,
  maintenanceRequestResponseSchema,
  priorityValues,
  requestCategoryValues,
  type Priority,
  type RequestCategory,
} from '@fixflow/shared';
import { EmptyState } from '@/components/EmptyState';
import { PageHeader } from '@/components/PageHeader';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, selectClassName } from '@/components/ui/input';
import { ApiClientError, mutateData } from '@/lib/api';
import { ROUTES, requestDetailPath } from '@/lib/routes';
import { CATEGORY_LABELS, PRIORITY_LABELS } from '@/lib/request-labels';
import { useSession } from '@/lib/session';

/**
 * Create a maintenance request (Phase 4). Validation runs through the
 * shared schema before submission; the server re-validates and is the
 * authority on the critical-priority gate. On success the app navigates
 * to the persisted request detail.
 */
export default function NewRequestPage() {
  const { currentOrgId, hasPermission } = useSession();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<RequestCategory>('general');
  const [priority, setPriority] = useState<Priority>('medium');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const canCreate = hasPermission(PERMISSIONS.requestsCreate);
  const canSetCritical = hasPermission(PERMISSIONS.requestsChangePriority);

  const createMutation = useMutation({
    mutationFn: (payload: ReturnType<typeof createMaintenanceRequestRequestSchema.parse>) =>
      mutateData('/api/v1/requests', maintenanceRequestResponseSchema, {
        method: 'POST',
        body: payload,
        organizationId: currentOrgId ?? undefined,
      }),
    onSuccess: async (created) => {
      await queryClient.invalidateQueries({ queryKey: ['requests', currentOrgId] });
      await queryClient.invalidateQueries({ queryKey: ['dashboard', currentOrgId] });
      navigate(requestDetailPath(created.id));
    },
    onError: (err) => {
      setFormError(
        err instanceof ApiClientError
          ? err.message
          : 'We could not create this request. Please try again.',
      );
    },
  });

  if (!currentOrgId) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <PageHeader title="New request" />
        <EmptyState
          icon={ClipboardList}
          title="No organization selected"
          description="Select an organization before creating a maintenance request."
        />
      </div>
    );
  }

  if (!canCreate) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <PageHeader title="New request" />
        <EmptyState
          icon={ClipboardList}
          title="You cannot create requests"
          description="Your current role does not include creating maintenance requests in this organization."
        >
          <Button variant="secondary" asChild>
            <Link to={ROUTES.requests}>Back to requests</Link>
          </Button>
        </EmptyState>
      </div>
    );
  }

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);
    const parsed = createMaintenanceRequestRequestSchema.safeParse({
      title,
      description,
      category,
      priority,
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
    createMutation.mutate(parsed.data);
  };

  const fieldError = (key: string) =>
    fieldErrors[key] ? (
      <p className="text-sm text-danger" role="alert">
        {fieldErrors[key]}
      </p>
    ) : null;

  const textareaClassName =
    'w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-foreground placeholder:text-text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 aria-[invalid=true]:border-danger';

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title="New request"
        description="Describe what needs attention. Your organization reviewers triage every submitted request."
      >
        <Button variant="secondary" asChild>
          <Link to={ROUTES.requests}>
            <ArrowLeft aria-hidden />
            Back to requests
          </Link>
        </Button>
      </PageHeader>

      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle>Request details</CardTitle>
        </CardHeader>
        <CardContent>
          <form className="flex min-w-0 flex-col gap-4" onSubmit={onSubmit} noValidate>
            {formError ? (
              <p className="text-sm text-danger" role="alert">
                {formError}
              </p>
            ) : null}

            <div className="flex min-w-0 flex-col gap-1.5">
              <label htmlFor="request-title" className="text-sm font-medium">
                Title
              </label>
              <Input
                id="request-title"
                value={title}
                maxLength={120}
                placeholder="Short summary, for example: Leaky tap in kitchen"
                aria-invalid={fieldErrors.title ? true : undefined}
                onChange={(event) => setTitle(event.target.value)}
              />
              {fieldError('title')}
            </div>

            <div className="flex min-w-0 flex-col gap-1.5">
              <label htmlFor="request-description" className="text-sm font-medium">
                Description
              </label>
              <textarea
                id="request-description"
                className={textareaClassName}
                rows={6}
                value={description}
                maxLength={5000}
                placeholder="Where it is, what happens, and anything urgent about safety or access."
                aria-invalid={fieldErrors.description ? true : undefined}
                onChange={(event) => setDescription(event.target.value)}
              />
              {fieldError('description')}
            </div>

            <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="flex min-w-0 flex-col gap-1.5">
                <label htmlFor="request-category" className="text-sm font-medium">
                  Category
                </label>
                <select
                  id="request-category"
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
                {fieldError('category')}
              </div>

              <div className="flex min-w-0 flex-col gap-1.5">
                <label htmlFor="request-priority" className="text-sm font-medium">
                  Priority
                </label>
                <select
                  id="request-priority"
                  className={selectClassName}
                  value={priority}
                  onChange={(event) => setPriority(event.target.value as Priority)}
                >
                  {priorityValues.map((value) => (
                    <option
                      key={value}
                      value={value}
                      disabled={value === 'critical' && !canSetCritical}
                    >
                      {PRIORITY_LABELS[value]}
                      {value === 'critical' && !canSetCritical ? ' (reviewers only)' : ''}
                    </option>
                  ))}
                </select>
                {fieldError('priority')}
                {!canSetCritical ? (
                  <p className="text-xs text-text-muted">
                    Critical priority can be set by reviewers after submission.
                  </p>
                ) : null}
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={createMutation.isPending}>
                {createMutation.isPending ? 'Submitting…' : 'Submit request'}
              </Button>
              <Button variant="secondary" asChild>
                <Link to={ROUTES.requests}>Cancel</Link>
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
