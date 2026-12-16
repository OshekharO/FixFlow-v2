import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CircleAlert, ClipboardList, Plus } from 'lucide-react';
import { Link } from 'react-router-dom';
import {
  PERMISSIONS,
  maintenanceRequestListResponseSchema,
  priorityValues,
  requestStatusValues,
  type Priority,
  type RequestStatus,
} from '@fixflow/shared';
import { EmptyState } from '@/components/EmptyState';
import { PageHeader } from '@/components/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input, selectClassName } from '@/components/ui/input';
import { fetchData } from '@/lib/api';
import { ROUTES, requestDetailPath } from '@/lib/routes';
import {
  CATEGORY_LABELS,
  PRIORITY_LABELS,
  PRIORITY_TONES,
  STATUS_LABELS,
  STATUS_TONES,
  formatDate,
} from '@/lib/request-labels';
import { useSession } from '@/lib/session';

const PAGE_SIZE = 20;

/**
 * Maintenance request list (Phase 4). Rows come from
 * GET /api/v1/requests, which scopes visibility server-side; the query
 * key includes the selected organization so switching organizations
 * never renders the previous tenant's requests. Filters are status,
 * priority, and free-text search over title, number, and description.
 */
export default function RequestsPage() {
  const { currentOrgId, currentOrg, hasPermission, isTenantLoading } = useSession();
  const [statusFilter, setStatusFilter] = useState<'all' | RequestStatus>('all');
  const [priorityFilter, setPriorityFilter] = useState<'all' | Priority>('all');
  const [search, setSearch] = useState('');
  const [offset, setOffset] = useState(0);

  const canView = hasPermission(PERMISSIONS.requestsView);
  const canCreate = hasPermission(PERMISSIONS.requestsCreate);
  const hasActiveFilters =
    statusFilter !== 'all' || priorityFilter !== 'all' || search.trim() !== '';

  const listQuery = useQuery({
    queryKey: ['requests', currentOrgId, statusFilter, priorityFilter, search.trim(), offset],
    queryFn: () => {
      const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(offset) });
      if (statusFilter !== 'all') params.set('status', statusFilter);
      if (priorityFilter !== 'all') params.set('priority', priorityFilter);
      if (search.trim()) params.set('q', search.trim());
      return fetchData(
        `/api/v1/requests?${params.toString()}`,
        maintenanceRequestListResponseSchema,
        {
          organizationId: currentOrgId ?? undefined,
        },
      );
    },
    enabled: Boolean(currentOrgId) && canView,
  });

  const clearFilters = () => {
    setStatusFilter('all');
    setPriorityFilter('all');
    setSearch('');
    setOffset(0);
  };

  if (!currentOrgId) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <PageHeader
          title="Requests"
          description="Maintenance requests for the selected organization."
        />
        <EmptyState
          icon={ClipboardList}
          title="No organization selected"
          description="Select an organization to see its maintenance requests. Platform-wide tenant data is never aggregated here."
        />
      </div>
    );
  }

  if (!canView && !isTenantLoading) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <PageHeader
          title="Requests"
          description="Maintenance requests for the selected organization."
        />
        <EmptyState
          icon={ClipboardList}
          title="Requests are not available for your role"
          description="Your current permissions do not include viewing maintenance requests in this organization."
        />
      </div>
    );
  }

  const data = listQuery.data ?? null;
  const showingFrom = data && data.total > 0 ? offset + 1 : 0;
  const showingTo = data ? Math.min(offset + data.items.length, data.total) : 0;

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title="Requests"
        description={
          currentOrg
            ? `Maintenance requests in ${currentOrg.name}, newest first. You see requests you reported, requests assigned to you, or all requests if you review them.`
            : 'Maintenance requests for the selected organization.'
        }
      >
        {canCreate ? (
          <Button asChild>
            <Link to={ROUTES.requestNew}>
              <Plus aria-hidden />
              New request
            </Link>
          </Button>
        ) : null}
      </PageHeader>

      <form
        className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-[1fr_180px_160px]"
        role="search"
        aria-label="Filter requests"
        onSubmit={(event) => {
          event.preventDefault();
          setOffset(0);
        }}
      >
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor="request-search" className="text-sm font-medium">
            Search
          </label>
          <Input
            id="request-search"
            type="search"
            value={search}
            placeholder="Title, number, or keywords"
            onChange={(event) => {
              setSearch(event.target.value);
              setOffset(0);
            }}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor="request-status-filter" className="text-sm font-medium">
            Status
          </label>
          <select
            id="request-status-filter"
            className={selectClassName}
            value={statusFilter}
            onChange={(event) => {
              setStatusFilter(event.target.value as 'all' | RequestStatus);
              setOffset(0);
            }}
          >
            <option value="all">All statuses</option>
            {requestStatusValues.map((status) => (
              <option key={status} value={status}>
                {STATUS_LABELS[status]}
              </option>
            ))}
          </select>
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor="request-priority-filter" className="text-sm font-medium">
            Priority
          </label>
          <select
            id="request-priority-filter"
            className={selectClassName}
            value={priorityFilter}
            onChange={(event) => {
              setPriorityFilter(event.target.value as 'all' | Priority);
              setOffset(0);
            }}
          >
            <option value="all">All priorities</option>
            {priorityValues.map((priority) => (
              <option key={priority} value={priority}>
                {PRIORITY_LABELS[priority]}
              </option>
            ))}
          </select>
        </div>
      </form>

      {listQuery.isPending ? (
        <div className="flex flex-col gap-2" role="status" aria-label="Loading requests">
          {[0, 1, 2].map((index) => (
            <div key={index} className="h-16 animate-pulse rounded-lg bg-surface-hover" />
          ))}
        </div>
      ) : listQuery.isError || !data ? (
        <EmptyState
          icon={CircleAlert}
          title="Requests unavailable"
          description="We could not load maintenance requests for this organization. Your session is still valid, please retry."
        >
          <Button type="button" variant="secondary" onClick={() => void listQuery.refetch()}>
            Retry
          </Button>
        </EmptyState>
      ) : data.items.length === 0 ? (
        hasActiveFilters ? (
          <EmptyState
            icon={ClipboardList}
            title="No requests match these filters"
            description="Try a different status, priority, or search term."
          >
            <Button type="button" variant="secondary" onClick={clearFilters}>
              Clear filters
            </Button>
          </EmptyState>
        ) : (
          <EmptyState
            icon={ClipboardList}
            title="No requests yet"
            description={
              canCreate
                ? 'Nothing has been reported in this organization yet. Create the first request when something needs attention.'
                : 'Nothing has been reported that is visible to you in this organization yet.'
            }
          >
            {canCreate ? (
              <Button asChild>
                <Link to={ROUTES.requestNew}>New request</Link>
              </Button>
            ) : null}
          </EmptyState>
        )
      ) : (
        <>
          <ul
            className="min-w-0 divide-y divide-border border-y border-border"
            aria-label="Maintenance requests"
          >
            {data.items.map((request) => (
              <li key={request.id}>
                <Link
                  to={requestDetailPath(request.id)}
                  className="flex min-h-11 min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 py-3 hover:text-primary"
                >
                  <span className="font-mono text-xs font-medium text-text-secondary">
                    {request.number}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">
                    {request.title}
                  </span>
                  <Badge tone={PRIORITY_TONES[request.priority]}>
                    {PRIORITY_LABELS[request.priority]} priority
                  </Badge>
                  <Badge tone={STATUS_TONES[request.status]}>{STATUS_LABELS[request.status]}</Badge>
                </Link>
                <p className="min-w-0 truncate pb-3 text-xs text-text-muted">
                  {CATEGORY_LABELS[request.category]} · Reported by{' '}
                  {request.requesterName ?? 'a member'} ·{' '}
                  {request.assigneeName ? `Assigned to ${request.assigneeName}` : 'Unassigned'} ·{' '}
                  {formatDate(request.createdAt)}
                </p>
              </li>
            ))}
          </ul>

          <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-text-secondary" aria-live="polite">
              Showing {showingFrom} to {showingTo} of {data.total}
            </p>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="secondary"
                disabled={offset === 0}
                onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
              >
                Previous
              </Button>
              <Button
                type="button"
                variant="secondary"
                disabled={offset + data.items.length >= data.total}
                onClick={() => setOffset(offset + PAGE_SIZE)}
              >
                Next
              </Button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
