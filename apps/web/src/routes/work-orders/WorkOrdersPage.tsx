import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CircleAlert, Hammer } from 'lucide-react';
import { Link } from 'react-router-dom';
import {
  PERMISSIONS,
  priorityValues,
  workOrderListResponseSchema,
  workOrderStatusValues,
  type Priority,
  type WorkOrderStatus,
} from '@fixflow/shared';
import { EmptyState } from '@/components/EmptyState';
import { PageHeader } from '@/components/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input, selectClassName } from '@/components/ui/input';
import { fetchData } from '@/lib/api';
import { workOrderDetailPath } from '@/lib/routes';
import { CATEGORY_LABELS, PRIORITY_LABELS, PRIORITY_TONES, formatDate } from '@/lib/request-labels';
import { WORK_ORDER_STATUS_LABELS, WORK_ORDER_STATUS_TONES } from '@/lib/work-order-labels';
import { useSession } from '@/lib/session';

const PAGE_SIZE = 20;

type ScopeFilter = 'all' | 'unassigned' | 'mine' | 'pending_verification';

/**
 * Work-order list (Phase 5). Rows come from GET /api/v1/work-orders,
 * which scopes visibility server-side; the query key includes the
 * selected organization so switching organizations never renders the
 * previous tenant's work. Filters are scope (queue), status, priority,
 * and free-text search over title, work-order number, and request
 * number. Work orders are created only by converting an approved
 * request, so there is deliberately no "new work order" button here.
 */
export default function WorkOrdersPage() {
  const { currentOrgId, currentOrg, hasPermission, isTenantLoading } = useSession();
  const [statusFilter, setStatusFilter] = useState<'all' | WorkOrderStatus>('all');
  const [priorityFilter, setPriorityFilter] = useState<'all' | Priority>('all');
  const [scopeFilter, setScopeFilter] = useState<ScopeFilter>('all');
  const [search, setSearch] = useState('');
  const [offset, setOffset] = useState(0);

  const canView = hasPermission(PERMISSIONS.workOrdersView);
  const hasActiveFilters =
    statusFilter !== 'all' ||
    priorityFilter !== 'all' ||
    scopeFilter !== 'all' ||
    search.trim() !== '';

  const listQuery = useQuery({
    queryKey: [
      'work-orders',
      currentOrgId,
      scopeFilter,
      statusFilter,
      priorityFilter,
      search.trim(),
      offset,
    ],
    queryFn: () => {
      const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(offset) });
      if (statusFilter !== 'all') params.set('status', statusFilter);
      if (priorityFilter !== 'all') params.set('priority', priorityFilter);
      if (scopeFilter === 'mine') params.set('mine', 'true');
      else if (scopeFilter !== 'all') params.set('scope', scopeFilter);
      if (search.trim()) params.set('q', search.trim());
      return fetchData(`/api/v1/work-orders?${params.toString()}`, workOrderListResponseSchema, {
        organizationId: currentOrgId ?? undefined,
      });
    },
    enabled: Boolean(currentOrgId) && canView,
  });

  const clearFilters = () => {
    setStatusFilter('all');
    setPriorityFilter('all');
    setScopeFilter('all');
    setSearch('');
    setOffset(0);
  };

  if (!currentOrgId) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <PageHeader title="Work Orders" description="Work orders for the selected organization." />
        <EmptyState
          icon={Hammer}
          title="No organization selected"
          description="Select an organization to see its work orders. Platform-wide tenant data is never aggregated here."
        />
      </div>
    );
  }

  if (!canView && !isTenantLoading) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <PageHeader title="Work Orders" description="Work orders for the selected organization." />
        <EmptyState
          icon={Hammer}
          title="Work orders are not available for your role"
          description="Your current permissions do not include viewing work orders in this organization."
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
        title="Work Orders"
        description={
          currentOrg
            ? `Work orders in ${currentOrg.name}, newest first. You see work assigned to you, work from requests you reported, or all work if you assign it.`
            : 'Work orders for the selected organization.'
        }
      />

      <form
        className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-[1fr_170px_150px_190px]"
        role="search"
        aria-label="Filter work orders"
        onSubmit={(event) => {
          event.preventDefault();
          setOffset(0);
        }}
      >
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor="work-order-search" className="text-sm font-medium">
            Search
          </label>
          <Input
            id="work-order-search"
            type="search"
            value={search}
            placeholder="Title, WO number, or request number"
            onChange={(event) => {
              setSearch(event.target.value);
              setOffset(0);
            }}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor="work-order-status-filter" className="text-sm font-medium">
            Status
          </label>
          <select
            id="work-order-status-filter"
            className={selectClassName}
            value={statusFilter}
            onChange={(event) => {
              setStatusFilter(event.target.value as 'all' | WorkOrderStatus);
              setOffset(0);
            }}
          >
            <option value="all">All statuses</option>
            {workOrderStatusValues.map((status) => (
              <option key={status} value={status}>
                {WORK_ORDER_STATUS_LABELS[status]}
              </option>
            ))}
          </select>
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor="work-order-priority-filter" className="text-sm font-medium">
            Priority
          </label>
          <select
            id="work-order-priority-filter"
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
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor="work-order-queue-filter" className="text-sm font-medium">
            Queue
          </label>
          <select
            id="work-order-queue-filter"
            className={selectClassName}
            value={scopeFilter}
            onChange={(event) => {
              setScopeFilter(event.target.value as ScopeFilter);
              setOffset(0);
            }}
          >
            <option value="all">All visible work</option>
            <option value="mine">Assigned to me</option>
            <option value="unassigned">Unassigned</option>
            <option value="pending_verification">Awaiting verification</option>
          </select>
        </div>
      </form>

      {listQuery.isPending ? (
        <div className="flex flex-col gap-2" role="status" aria-label="Loading work orders">
          {[0, 1, 2].map((index) => (
            <div key={index} className="h-16 animate-pulse rounded-lg bg-surface-hover" />
          ))}
        </div>
      ) : listQuery.isError || !data ? (
        <EmptyState
          icon={CircleAlert}
          title="Work orders unavailable"
          description="We could not load work orders for this organization. Your session is still valid, please retry."
        >
          <Button type="button" variant="secondary" onClick={() => void listQuery.refetch()}>
            Retry
          </Button>
        </EmptyState>
      ) : data.items.length === 0 ? (
        hasActiveFilters ? (
          <EmptyState
            icon={Hammer}
            title="No work orders match these filters"
            description="Try a different status, priority, queue, or search term."
          >
            <Button type="button" variant="secondary" onClick={clearFilters}>
              Clear filters
            </Button>
          </EmptyState>
        ) : (
          <EmptyState
            icon={Hammer}
            title="No work orders yet"
            description="Work orders are created when an approved maintenance request is converted. Approve a request first, then create its work order from the request page."
          />
        )
      ) : (
        <>
          <ul
            className="min-w-0 divide-y divide-border border-y border-border"
            aria-label="Work orders"
          >
            {data.items.map((workOrder) => (
              <li key={workOrder.id}>
                <Link
                  to={workOrderDetailPath(workOrder.id)}
                  className="flex min-h-11 min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 py-3 hover:text-primary"
                >
                  <span className="font-mono text-xs font-medium text-text-secondary">
                    {workOrder.number}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">
                    {workOrder.title}
                  </span>
                  <Badge tone={PRIORITY_TONES[workOrder.priority]}>
                    {PRIORITY_LABELS[workOrder.priority]} priority
                  </Badge>
                  <Badge tone={WORK_ORDER_STATUS_TONES[workOrder.status]}>
                    {WORK_ORDER_STATUS_LABELS[workOrder.status]}
                  </Badge>
                </Link>
                <p className="min-w-0 truncate pb-3 text-xs text-text-muted">
                  {CATEGORY_LABELS[workOrder.category]} · From {workOrder.requestNumber} · Reported
                  by {workOrder.requesterName ?? 'a member'} ·{' '}
                  {workOrder.assigneeName ? `Assigned to ${workOrder.assigneeName}` : 'Unassigned'}{' '}
                  · {formatDate(workOrder.createdAt)}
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
