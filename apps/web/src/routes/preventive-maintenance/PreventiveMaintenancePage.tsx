import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CalendarClock, CircleAlert, Plus, ShieldAlert, Zap } from 'lucide-react';
import { Link } from 'react-router-dom';
import {
  PERMISSIONS,
  generateOccurrenceResponseSchema,
  maintenanceCategoryListResponseSchema,
  maintenanceCategoryResponseSchema,
  prioritySchema,
  slaPolicyListResponseSchema,
  slaPolicyResponseSchema,
  type MaintenanceCategoryResponse,
  type Priority,
  pmCadenceSchema,
  preventiveMaintenanceListResponseSchema,
  type PMCadence,
  type PreventiveMaintenanceResponse,
  type SlaPolicyResponse,
} from '@fixflow/shared';
import { EmptyState } from '@/components/EmptyState';
import { PageHeader } from '@/components/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input, selectClassName } from '@/components/ui/input';
import { fetchData, mutateData } from '@/lib/api';
import { ROUTES, preventiveMaintenanceNewPath } from '@/lib/routes';
import { useSession } from '@/lib/session';

const PAGE_SIZE = 20;

const CADENCE_LABELS: Record<PMCadence, string> = {
  weekly: 'Weekly',
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  yearly: 'Yearly',
  custom_days: 'Custom days',
};

export default function PreventiveMaintenancePage() {
  const { currentOrgId, currentOrg, hasPermission, isTenantLoading } = useSession();
  const [cadenceFilter, setCadenceFilter] = useState<PMCadence | 'all'>('all');
  const [search, setSearch] = useState('');
  const [offset, setOffset] = useState(0);
  const [activeTab, setActiveTab] = useState<'schedules' | 'categories' | 'sla-policies'>(
    'schedules',
  );

  const canManage = hasPermission(PERMISSIONS.schedulesManage);
  const canGenerate = canManage && hasPermission(PERMISSIONS.workOrdersCreate);

  const hasActiveFilters = cadenceFilter !== 'all' || search.trim() !== '';

  const schedulesQuery = useQuery({
    queryKey: ['pm-schedules', currentOrgId, cadenceFilter, search.trim(), offset],
    queryFn: () => {
      const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(offset) });
      if (cadenceFilter !== 'all') params.set('cadence', cadenceFilter);
      if (search.trim()) params.set('q', search.trim());
      return fetchData(
        `/api/v1/preventive-maintenance?${params.toString()}`,
        preventiveMaintenanceListResponseSchema,
        {
          organizationId: currentOrgId ?? undefined,
        },
      );
    },
    enabled: Boolean(currentOrgId) && canManage,
  });

  const [generating, setGenerating] = useState<Set<string>>(new Set());
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const isGenerating = (scheduleId: string) => generating.has(scheduleId);

  const handleGenerate = async (schedule: PreventiveMaintenanceResponse) => {
    setErrorMessage(null);
    setGenerating((prev) => new Set([...prev, schedule.id]));
    try {
      await mutateData(
        `/api/v1/preventive-maintenance/${schedule.id}/generate`,
        generateOccurrenceResponseSchema,
        {
          method: 'POST',
          body: { expectedVersion: schedule.version },
          organizationId: currentOrgId ?? undefined,
        },
      );
      await schedulesQuery.refetch();
      setErrorMessage(null);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Failed to generate occurrence. Please retry.',
      );
    } finally {
      setGenerating((prev) => {
        const next = new Set(prev);
        next.delete(schedule.id);
        return next;
      });
    }
  };

  const categoriesQuery = useQuery({
    queryKey: ['pm-categories', currentOrgId],
    queryFn: () =>
      fetchData(
        `/api/v1/preventive-maintenance/categories`,
        maintenanceCategoryListResponseSchema,
        {
          organizationId: currentOrgId ?? undefined,
        },
      ),
    enabled: Boolean(currentOrgId) && canManage,
  });

  const slaPoliciesQuery = useQuery({
    queryKey: ['pm-sla-policies', currentOrgId],
    queryFn: () =>
      fetchData(`/api/v1/preventive-maintenance/sla-policies`, slaPolicyListResponseSchema, {
        organizationId: currentOrgId ?? undefined,
      }),
    enabled: Boolean(currentOrgId) && canManage,
  });

  const clearFilters = () => {
    setCadenceFilter('all');
    setSearch('');
    setOffset(0);
  };

  if (!currentOrgId) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <PageHeader
          title="Preventive Maintenance"
          description="Recurring scheduled maintenance for the selected organization."
        />
        <EmptyState
          icon={CalendarClock}
          title="No organization selected"
          description="Select an organization to see its preventive maintenance schedules."
        />
      </div>
    );
  }

  if (!canManage && !isTenantLoading) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <PageHeader
          title="Preventive Maintenance"
          description="Recurring scheduled maintenance for the selected organization."
        />
        <EmptyState
          icon={ShieldAlert}
          title="Preventive maintenance is not available for your role"
          description="Your current permissions do not include managing preventive maintenance schedules in this organization."
        />
      </div>
    );
  }

  const scheduleData = schedulesQuery.data ?? null;
  const categoryData = categoriesQuery.data ?? null;
  const slaData = slaPoliciesQuery.data ?? null;
  const showingFrom = scheduleData && scheduleData.total > 0 ? offset + 1 : 0;
  const showingTo = scheduleData
    ? Math.min(offset + scheduleData.items.length, scheduleData.total)
    : 0;

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title="Preventive Maintenance"
        description={
          currentOrg
            ? `Recurring scheduled maintenance in ${currentOrg.name}. Schedules generate work orders on their cadence.`
            : 'Preventive maintenance for the selected organization.'
        }
      >
        <div className="flex gap-2">
          <Button
            type="button"
            variant={activeTab === 'schedules' ? 'primary' : 'ghost'}
            size="sm"
            onClick={() => setActiveTab('schedules')}
            disabled={!canManage}
          >
            Schedules
          </Button>
          <Button
            type="button"
            variant={activeTab === 'categories' ? 'primary' : 'ghost'}
            size="sm"
            onClick={() => setActiveTab('categories')}
            disabled={!canManage}
          >
            Categories
          </Button>
          <Button
            type="button"
            variant={activeTab === 'sla-policies' ? 'primary' : 'ghost'}
            size="sm"
            onClick={() => setActiveTab('sla-policies')}
            disabled={!canManage}
          >
            SLA policies
          </Button>
          {canManage ? (
            <Button asChild>
              <Link to={preventiveMaintenanceNewPath()}>
                <Plus aria-hidden />
                New schedule
              </Link>
            </Button>
          ) : null}
        </div>
      </PageHeader>

      {activeTab === 'schedules' ? (
        <ScheduleList
          data={scheduleData}
          isPending={
            schedulesQuery.isPending || categoriesQuery.isPending || slaPoliciesQuery.isPending
          }
          isError={schedulesQuery.isError || categoriesQuery.isError || slaPoliciesQuery.isError}
          cadenceFilter={cadenceFilter}
          setCadenceFilter={setCadenceFilter}
          search={search}
          setSearch={setSearch}
          offset={offset}
          setOffset={setOffset}
          clearFilters={clearFilters}
          hasActiveFilters={hasActiveFilters}
          showingFrom={showingFrom}
          showingTo={showingTo}
          canGenerate={canGenerate}
          onGenerate={handleGenerate}
          isGenerating={isGenerating}
          errorMessage={errorMessage}
          onErrorClear={() => setErrorMessage(null)}
        />
      ) : activeTab === 'categories' ? (
        <div className="flex min-w-0 flex-col gap-4">
          <CategoryCreateForm
            organizationId={currentOrgId}
            onCreated={() => void categoriesQuery.refetch()}
          />
          <CategoryList
            data={categoryData}
            isPending={categoriesQuery.isPending}
            isError={categoriesQuery.isError}
          />
        </div>
      ) : (
        <div className="flex min-w-0 flex-col gap-4">
          <SlaPolicyCreateForm
            organizationId={currentOrgId}
            categories={(categoryData?.items ?? []).map((category) => ({
              id: category.id,
              name: category.name,
            }))}
            onCreated={() => void slaPoliciesQuery.refetch()}
          />
          <SlaPolicyList
            data={slaData}
            isPending={slaPoliciesQuery.isPending}
            isError={slaPoliciesQuery.isError}
          />
        </div>
      )}
    </div>
  );
}

function ScheduleList({
  data,
  isPending,
  isError,
  cadenceFilter,
  setCadenceFilter,
  search,
  setSearch,
  offset,
  setOffset,
  clearFilters,
  hasActiveFilters,
  showingFrom,
  showingTo,
  canGenerate,
  onGenerate,
  isGenerating,
  errorMessage,
  onErrorClear,
}: {
  data: { items: PreventiveMaintenanceResponse[]; total: number } | null;
  isPending: boolean;
  isError: boolean;
  cadenceFilter: PMCadence | 'all';
  setCadenceFilter: (value: PMCadence | 'all') => void;
  search: string;
  setSearch: (value: string) => void;
  offset: number;
  setOffset: (value: number) => void;
  clearFilters: () => void;
  hasActiveFilters: boolean;
  showingFrom: number;
  showingTo: number;
  canGenerate: boolean;
  onGenerate: (schedule: PreventiveMaintenanceResponse) => void;
  isGenerating: (scheduleId: string) => boolean;
  errorMessage: string | null;
  onErrorClear: () => void;
}) {
  const PAGE_SIZE = 20;
  const now = new Date();
  return (
    <>
      {errorMessage && (
        <div className="flex min-w-0 flex-col gap-1.5">
          <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-red-800 text-sm">
            <CircleAlert size={16} strokeWidth={1.5} />
            <span>{errorMessage}</span>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={onErrorClear}
              aria-label="Dismiss error"
            >
              Dismiss
            </Button>
          </div>
        </div>
      )}
      <form
        className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-[1fr_200px_200px]"
        role="search"
        aria-label="Filter preventive maintenance schedules"
        onSubmit={(event) => {
          event.preventDefault();
          setOffset(0);
        }}
      >
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor="pm-search" className="text-sm font-medium">
            Search
          </label>
          <Input
            id="pm-search"
            type="search"
            value={search}
            placeholder="Schedule name or asset tag"
            onChange={(event) => {
              setSearch(event.target.value);
              setOffset(0);
            }}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor="pm-cadence-filter" className="text-sm font-medium">
            Cadence
          </label>
          <select
            id="pm-cadence-filter"
            className={selectClassName}
            value={cadenceFilter}
            onChange={(event) => {
              setCadenceFilter(event.target.value as PMCadence | 'all');
              setOffset(0);
            }}
          >
            <option value="all">All cadences</option>
            {Object.keys(pmCadenceSchema.enum).map((cadence, index) => (
              <option key={index} value={cadence as PMCadence}>
                {CADENCE_LABELS[cadence as PMCadence]}
              </option>
            ))}
          </select>
        </div>
      </form>

      {isPending ? (
        <div className="flex flex-col gap-2" role="status" aria-label="Loading schedules">
          {[0, 1, 2].map((index) => (
            <div key={index} className="h-16 animate-pulse rounded-lg bg-surface-hover" />
          ))}
        </div>
      ) : isError || !data ? (
        <EmptyState
          icon={CircleAlert}
          title="Schedules unavailable"
          description="We could not load preventive maintenance schedules. Your session is still valid, please retry."
        >
          <Button type="button" variant="secondary" onClick={() => void null}>
            Retry
          </Button>
        </EmptyState>
      ) : data.items.length === 0 ? (
        hasActiveFilters ? (
          <EmptyState
            icon={CalendarClock}
            title="No schedules match these filters"
            description="Try a different cadence or search term."
          >
            <Button type="button" variant="secondary" onClick={clearFilters}>
              Clear filters
            </Button>
          </EmptyState>
        ) : (
          <EmptyState
            icon={CalendarClock}
            title="No schedules yet"
            description="No preventive maintenance schedules have been defined in this organization yet."
          />
        )
      ) : (
        <>
          <ul
            className="min-w-0 divide-y divide-border border-y border-border"
            aria-label="Preventive maintenance schedules"
          >
            {data.items.map((schedule) => {
              const isDue = schedule.nextDueAt ? new Date(schedule.nextDueAt) <= now : false;
              const canGenerateNow = canGenerate && schedule.isActive && isDue;
              return (
                <li key={schedule.id}>
                  <div className="flex min-h-11 min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 py-3 hover:text-primary">
                    <Badge tone="info">{CADENCE_LABELS[schedule.cadence]}</Badge>
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">
                      {schedule.name}
                    </span>
                    {schedule.assetName && (
                      <span className="text-xs text-text-muted">{schedule.assetName}</span>
                    )}
                    {schedule.categoryName && (
                      <span className="text-xs text-text-muted">{schedule.categoryName}</span>
                    )}
                    {schedule.slaPolicyName && (
                      <span className="text-xs text-text-muted">SLA: {schedule.slaPolicyName}</span>
                    )}
                    {canGenerate ? (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={!canGenerateNow || isGenerating(schedule.id)}
                        onClick={() => onGenerate(schedule)}
                      >
                        {isGenerating(schedule.id) ? (
                          <>
                            <Zap size={14} strokeWidth={1.5} className="animate-spin" />
                            Generating…
                          </>
                        ) : canGenerateNow ? (
                          'Generate'
                        ) : !schedule.isActive ? (
                          'Inactive'
                        ) : !isDue ? (
                          'Not due'
                        ) : (
                          'Generate'
                        )}
                      </Button>
                    ) : null}
                  </div>
                  <p className="min-w-0 truncate pb-3 text-xs text-text-muted">
                    Next due:{' '}
                    {schedule.nextDueAt
                      ? new Date(schedule.nextDueAt).toLocaleDateString()
                      : 'Not scheduled'}{' '}
                    · Last generated:{' '}
                    {schedule.lastGeneratedAt
                      ? new Date(schedule.lastGeneratedAt).toLocaleDateString()
                      : 'Never'}{' '}
                    · {schedule.isActive ? 'Active' : 'Inactive'}
                  </p>
                </li>
              );
            })}
          </ul>
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-text-secondary" aria-live="polite">
              Showing {showingFrom} to {showingTo} of {data.total}
            </p>
<div className="flex flex-wrap gap-2">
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
    </>
  );
}

function CategoryCreateForm({
  organizationId,
  onCreated,
}: {
  organizationId: string;
  onCreated: () => void;
}) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [defaultPriority, setDefaultPriority] = useState<Priority | ''>('medium');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await mutateData(
        '/api/v1/preventive-maintenance/categories',
        maintenanceCategoryResponseSchema,
        {
          method: 'POST',
          body: {
            name,
            description: description || null,
            defaultPriority: defaultPriority || null,
            slaPolicyId: null,
          },
          organizationId,
        },
      );
      setName('');
      setDescription('');
      setDefaultPriority('medium');
      onCreated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create category. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Add category</CardTitle>
        <CardDescription>Create a maintenance category for schedules.</CardDescription>
      </CardHeader>
      <CardContent>
        <form className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2" onSubmit={submit}>
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor="new-category-name" className="text-sm font-medium">
              Name <span className="text-destructive">*</span>
            </label>
            <Input
              id="new-category-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              required
              disabled={busy}
            />
          </div>
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor="new-category-priority" className="text-sm font-medium">
              Default priority
            </label>
            <select
              id="new-category-priority"
              className={selectClassName}
              value={defaultPriority}
              onChange={(event) =>
                setDefaultPriority(event.target.value as Priority | '')
              }
              disabled={busy}
            >
              {prioritySchema.options.map((priority) => (
                <option key={priority} value={priority}>
                  {priority}
                </option>
              ))}
            </select>
          </div>
          <div className="flex min-w-0 flex-col gap-1.5 sm:col-span-2">
            <label htmlFor="new-category-description" className="text-sm font-medium">
              Description
            </label>
            <Input
              id="new-category-description"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              disabled={busy}
            />
          </div>
          {error ? (
            <p className="text-sm text-destructive sm:col-span-2">{error}</p>
          ) : null}
          <div className="sm:col-span-2">
            <Button type="submit" disabled={busy || !name.trim()}>
              {busy ? 'Adding...' : 'Add category'}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

function SlaPolicyCreateForm({
  organizationId,
  categories,
  onCreated,
}: {
  organizationId: string;
  categories: { id: string; name: string }[];
  onCreated: () => void;
}) {
  const [name, setName] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [priority, setPriority] = useState<Priority | ''>('medium');
  const [responseHours, setResponseHours] = useState('');
  const [resolutionHours, setResolutionHours] = useState('');
  const [escalationHours, setEscalationHours] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await mutateData(
        '/api/v1/preventive-maintenance/sla-policies',
        slaPolicyResponseSchema,
        {
          method: 'POST',
          body: {
            name,
            categoryId: categoryId || null,
            priority: priority || null,
            responseHours: responseHours ? Number(responseHours) : null,
            resolutionHours: resolutionHours ? Number(resolutionHours) : null,
            escalationHours: escalationHours ? Number(escalationHours) : null,
          },
          organizationId,
        },
      );
      setName('');
      setCategoryId('');
      setPriority('medium');
      setResponseHours('');
      setResolutionHours('');
      setEscalationHours('');
      onCreated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create SLA policy. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Add SLA policy</CardTitle>
        <CardDescription>Create response, resolution, and escalation targets.</CardDescription>
      </CardHeader>
      <CardContent>
        <form className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2" onSubmit={submit}>
          <div className="flex min-w-0 flex-col gap-1.5 sm:col-span-2">
            <label htmlFor="new-sla-name" className="text-sm font-medium">
              Name <span className="text-destructive">*</span>
            </label>
            <Input
              id="new-sla-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              required
              disabled={busy}
            />
          </div>
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor="new-sla-category" className="text-sm font-medium">
              Category
            </label>
            <select
              id="new-sla-category"
              className={selectClassName}
              value={categoryId}
              onChange={(event) => setCategoryId(event.target.value)}
              disabled={busy}
            >
              <option value="">No category</option>
              {categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor="new-sla-priority" className="text-sm font-medium">
              Priority
            </label>
            <select
              id="new-sla-priority"
              className={selectClassName}
              value={priority}
              onChange={(event) => setPriority(event.target.value as Priority | '')}
              disabled={busy}
            >
              <option value="">None</option>
              {prioritySchema.options.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          </div>
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor="new-sla-response" className="text-sm font-medium">
              Response hours
            </label>
            <Input
              id="new-sla-response"
              type="number"
              min="0"
              value={responseHours}
              onChange={(event) => setResponseHours(event.target.value)}
              disabled={busy}
            />
          </div>
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor="new-sla-resolution" className="text-sm font-medium">
              Resolution hours
            </label>
            <Input
              id="new-sla-resolution"
              type="number"
              min="0"
              value={resolutionHours}
              onChange={(event) => setResolutionHours(event.target.value)}
              disabled={busy}
            />
          </div>
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor="new-sla-escalation" className="text-sm font-medium">
              Escalation hours
            </label>
            <Input
              id="new-sla-escalation"
              type="number"
              min="0"
              value={escalationHours}
              onChange={(event) => setEscalationHours(event.target.value)}
              disabled={busy}
            />
          </div>
          {error ? (
            <p className="text-sm text-destructive sm:col-span-2">{error}</p>
          ) : null}
          <div className="sm:col-span-2">
            <Button type="submit" disabled={busy || !name.trim()}>
              {busy ? 'Adding...' : 'Add SLA policy'}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

function CategoryList({
  data,
  isPending,
  isError,
}: {
  data: { items: MaintenanceCategoryResponse[]; total: number } | null;
  isPending: boolean;
  isError: boolean;
}) {
  if (isPending) {
    return (
      <div className="flex flex-col gap-2" role="status" aria-label="Loading categories">
        {[0, 1, 2].map((index) => (
          <div key={index} className="h-16 animate-pulse rounded-lg bg-surface-hover" />
        ))}
      </div>
    );
  }
  if (isError || !data) {
    return (
      <EmptyState
        icon={CircleAlert}
        title="Categories unavailable"
        description="We could not load maintenance categories. Please retry."
      >
        <Button type="button" variant="secondary" onClick={() => void null}>
          Retry
        </Button>
      </EmptyState>
    );
  }
  if (data.items.length === 0) {
    return (
      <EmptyState
        icon={CalendarClock}
        title="No categories yet"
        description="No maintenance categories defined."
      />
    );
  }
  return (
    <ul
      className="min-w-0 divide-y divide-border border-y border-border"
      aria-label="Maintenance categories"
    >
      {data.items.map((cat) => (
        <li key={cat.id}>
          <div className="flex min-h-11 min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 py-3 hover:text-primary">
            <span className="min-w-0 flex-1 truncate text-sm font-medium">{cat.name}</span>
            {cat.defaultPriority && (
              <span className="text-xs text-text-muted">{cat.defaultPriority}</span>
            )}
          </div>
          <p className="min-w-0 truncate pb-3 text-xs text-text-muted">
            {cat.description ?? 'No description'} · {cat.isActive ? 'Active' : 'Inactive'}
          </p>
        </li>
      ))}
    </ul>
  );
}

function SlaPolicyList({
  data,
  isPending,
  isError,
}: {
  data: { items: SlaPolicyResponse[]; total: number } | null;
  isPending: boolean;
  isError: boolean;
}) {
  if (isPending) {
    return (
      <div className="flex flex-col gap-2" role="status" aria-label="Loading SLA policies">
        {[0, 1, 2].map((index) => (
          <div key={index} className="h-16 animate-pulse rounded-lg bg-surface-hover" />
        ))}
      </div>
    );
  }
  if (isError || !data) {
    return (
      <EmptyState
        icon={CircleAlert}
        title="SLA policies unavailable"
        description="We could not load SLA policies. Please retry."
      >
        <Button type="button" variant="secondary" onClick={() => void null}>
          Retry
        </Button>
      </EmptyState>
    );
  }
  if (data.items.length === 0) {
    return (
      <EmptyState
        icon={CalendarClock}
        title="No SLA policies yet"
        description="No SLA policies defined."
      />
    );
  }
  return (
    <ul className="min-w-0 divide-y divide-border border-y border-border" aria-label="SLA policies">
      {data.items.map((policy) => (
        <li key={policy.id}>
          <div className="flex min-h-11 min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 py-3 hover:text-primary">
            <span className="min-w-0 flex-1 truncate text-sm font-medium">{policy.name}</span>
            {policy.categoryName && (
              <span className="text-xs text-text-muted">{policy.categoryName}</span>
            )}
          </div>
          <p className="min-w-0 truncate pb-3 text-xs text-text-muted">
            Respond: {policy.responseHours ?? '—'}h · Resolve: {policy.resolutionHours ?? '—'}h ·
            Escalate: {policy.escalationHours ?? '—'}h · {policy.isActive ? 'Active' : 'Inactive'}
          </p>
        </li>
      ))}
    </ul>
  );
}
