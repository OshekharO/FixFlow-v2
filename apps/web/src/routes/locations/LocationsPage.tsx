import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Building, CircleAlert, Plus, ShieldAlert, TreePine } from 'lucide-react';
import { Link } from 'react-router-dom';
import {
  PERMISSIONS,
  locationListResponseSchema,
  locationTreeResponseSchema,
  locationTypeSchema,
  type LocationTreeResponse,
  type LocationType,
} from '@fixflow/shared';
import { EmptyState } from '@/components/EmptyState';
import { PageHeader } from '@/components/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input, selectClassName } from '@/components/ui/input';
import { fetchData } from '@/lib/api';
import { ROUTES } from '@/lib/routes';
import { useSession } from '@/lib/session';

const PAGE_SIZE = 20;

const LOCATION_TYPE_LABELS: Record<LocationType, string> = {
  organization: 'Organization',
  building: 'Building',
  floor: 'Floor',
  department: 'Department',
  room: 'Room',
  area: 'Area',
};

const LOCATION_TYPE_TONES: Record<
  LocationType,
  'success' | 'warning' | 'danger' | 'info' | 'neutral'
> = {
  organization: 'info',
  building: 'neutral',
  floor: 'neutral',
  department: 'neutral',
  room: 'neutral',
  area: 'neutral',
};

function badgeTone(tone: 'success' | 'warning' | 'danger' | 'info' | 'neutral') {
  return tone;
}

export default function LocationsPage() {
  const { currentOrgId, currentOrg, hasPermission, isTenantLoading } = useSession();
  const [typeFilter, setTypeFilter] = useState<LocationType | 'all'>('all');
  const [search, setSearch] = useState('');
  const [offset, setOffset] = useState(0);
  const [showTree, setShowTree] = useState(false);

  const canView = hasPermission(PERMISSIONS.locationsManage);
  const canCreate = hasPermission(PERMISSIONS.locationsManage);

  const hasActiveFilters = typeFilter !== 'all' || search.trim() !== '';

  const listQuery = useQuery({
    queryKey: ['locations', currentOrgId, typeFilter, search.trim(), offset],
    queryFn: () => {
      const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(offset) });
      if (typeFilter !== 'all') params.set('type', typeFilter);
      if (search.trim()) params.set('q', search.trim());
      return fetchData(`/api/v1/locations?${params.toString()}`, locationListResponseSchema, {
        organizationId: currentOrgId ?? undefined,
      });
    },
    enabled: Boolean(currentOrgId) && canView,
  });

  const treeQuery = useQuery({
    queryKey: ['location-tree', currentOrgId],
    queryFn: () =>
      fetchData(`/api/v1/locations/tree`, locationTreeResponseSchema, {
        organizationId: currentOrgId ?? undefined,
      }),
    enabled: Boolean(currentOrgId) && canView,
  });

  const clearFilters = () => {
    setTypeFilter('all');
    setSearch('');
    setOffset(0);
  };

  if (!currentOrgId) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <PageHeader
          title="Locations"
          description="The location hierarchy for the selected organization."
        />
        <EmptyState
          icon={Building}
          title="No organization selected"
          description="Select an organization to see its locations."
        />
      </div>
    );
  }

  if (!canView && !isTenantLoading) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <PageHeader
          title="Locations"
          description="The location hierarchy for the selected organization."
        />
        <EmptyState
          icon={ShieldAlert}
          title="Locations are not available for your role"
          description="Your current permissions do not include managing locations in this organization."
        />
      </div>
    );
  }

  const treeData = treeQuery.data ?? null;
  const listData = listQuery.data ?? null;
  const showingFrom = listData && listData.total > 0 ? offset + 1 : 0;
  const showingTo = listData ? Math.min(offset + listData.items.length, listData.total) : 0;

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title="Locations"
        description={
          currentOrg
            ? `Location hierarchy in ${currentOrg.name}. Locations form a tree per organization; assets and requests attach to them.`
            : 'Locations for the selected organization.'
        }
      >
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setShowTree(!showTree)}
            disabled={!canCreate}
          >
            {showTree ? 'List view' : 'Tree view'}
          </Button>
          {canCreate ? (
            <Button asChild>
              <Link to={ROUTES.locations}>
                <Plus aria-hidden />
                New location
              </Link>
            </Button>
          ) : null}
        </div>
      </PageHeader>

      <form
        className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-[1fr_200px]"
        role="search"
        aria-label="Filter locations"
        onSubmit={(event) => {
          event.preventDefault();
          setOffset(0);
        }}
      >
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor="location-search" className="text-sm font-medium">
            Search
          </label>
          <Input
            id="location-search"
            type="search"
            value={search}
            placeholder="Name or code"
            onChange={(event) => {
              setSearch(event.target.value);
              setOffset(0);
            }}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor="location-type-filter" className="text-sm font-medium">
            Type
          </label>
          <select
            id="location-type-filter"
            className={selectClassName}
            value={typeFilter}
            onChange={(event) => {
              setTypeFilter(event.target.value as LocationType | 'all');
              setOffset(0);
            }}
          >
            <option value="all">All types</option>
            {(Object.keys(locationTypeSchema.enum) as LocationType[]).map((type, index) => (
              <option key={index} value={type}>
                {LOCATION_TYPE_LABELS[type]}
              </option>
            ))}
          </select>
        </div>
      </form>

      {listQuery.isPending || treeQuery.isPending ? (
        <div className="flex flex-col gap-2" role="status" aria-label="Loading locations">
          {[0, 1, 2].map((index) => (
            <div key={index} className="h-16 animate-pulse rounded-lg bg-surface-hover" />
          ))}
        </div>
      ) : listQuery.isError || treeQuery.isError || !listData || !treeData ? (
        <EmptyState
          icon={CircleAlert}
          title="Locations unavailable"
          description="We could not load locations for this organization. Your session is still valid, please retry."
        >
          <Button type="button" variant="secondary" onClick={() => void listQuery.refetch()}>
            Retry
          </Button>
        </EmptyState>
      ) : showTree ? (
        <div>
          <h2 className="text-lg font-semibold">Location tree</h2>
          <ul
            className="min-w-0 divide-y divide-border border-y border-border pl-4"
            aria-label="Location tree"
          >
            {renderTreeNodes(treeData.roots)}
          </ul>
          <p className="text-sm text-text-secondary mt-2" aria-live="polite">
            {treeData.total} locations total
          </p>
        </div>
      ) : listData.items.length === 0 ? (
        hasActiveFilters ? (
          <EmptyState
            icon={TreePine}
            title="No locations match these filters"
            description="Try a different type or search term."
          >
            <Button type="button" variant="secondary" onClick={clearFilters}>
              Clear filters
            </Button>
          </EmptyState>
        ) : (
          <EmptyState
            icon={TreePine}
            title="No locations yet"
            description={
              canCreate
                ? 'No locations have been defined in this organization yet. Create the first location to start building your site hierarchy.'
                : 'No locations are visible to you in this organization yet.'
            }
          >
            {canCreate ? (
              <Button asChild>
                <Link to={ROUTES.locations}>New location</Link>
              </Button>
            ) : null}
          </EmptyState>
        )
      ) : (
        <>
          <ul
            className="min-w-0 divide-y divide-border border-y border-border"
            aria-label="Locations"
          >
            {listData.items.map((location) => (
              <li key={location.id}>
                <div className="flex min-h-11 min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 py-3 hover:text-primary">
                  <Badge tone={badgeTone(LOCATION_TYPE_TONES[location.type])}>
                    {LOCATION_TYPE_LABELS[location.type]}
                  </Badge>
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">
                    {location.name}
                  </span>
                  {location.code && (
                    <span className="font-mono text-xs text-text-muted">{location.code}</span>
                  )}
                  <span className="text-xs text-text-muted">
                    {location.childCount} child{location.childCount !== 1 ? 'ren' : ''}
                  </span>
                </div>
                <p className="min-w-0 truncate pb-3 text-xs text-text-muted">
                  {location.parentId ? 'Has parent location' : 'Top-level location'} ·{' '}
                  {formatDate(location.createdAt)}
                </p>
              </li>
            ))}
          </ul>
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-text-secondary" aria-live="polite">
              Showing {showingFrom} to {showingTo} of {listData.total}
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
                disabled={offset + listData.items.length >= listData.total}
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

  function renderTreeNodes(nodes: LocationTreeResponse['roots']): Array<React.ReactElement> {
    return nodes.map((node) => (
      <li key={node.id} className="py-2">
        <div className="flex items-center gap-2">
          <Badge tone={badgeTone(LOCATION_TYPE_TONES[node.type])}>
            {LOCATION_TYPE_LABELS[node.type]}
          </Badge>
          <span className="font-medium">{node.name}</span>
          {node.code && <span className="font-mono text-xs text-text-muted">({node.code})</span>}
          <span className="text-xs text-text-muted ml-auto">{node.childCount} children</span>
        </div>
        {node.children.length > 0 && (
          <ul className="ml-6 divide-y divide-border border-y border-border">
            {renderTreeNodes(node.children)}
          </ul>
        )}
      </li>
    ));
  }
}

function formatDate(value: string): string {
  return new Date(value).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}
