import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CircleAlert, Package, Plus, ShieldAlert } from 'lucide-react';
import { Link } from 'react-router-dom';
import {
  PERMISSIONS,
  assetListResponseSchema,
  assetCategoryListResponseSchema,
  assetStatusSchema,
  type AssetStatus,
} from '@fixflow/shared';
import { EmptyState } from '@/components/EmptyState';
import { PageHeader } from '@/components/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input, selectClassName } from '@/components/ui/input';
import { fetchData } from '@/lib/api';
import { ROUTES, assetNewPath, assetCategoriesPath, assetDetailPath } from '@/lib/routes';
import { useSession } from '@/lib/session';

const PAGE_SIZE = 20;

const ASSET_STATUS_LABELS: Record<AssetStatus, string> = {
  active: 'Active',
  out_of_service: 'Out of service',
  retired: 'Retired',
};

const ASSET_STATUS_TONES: Record<
  AssetStatus,
  'success' | 'warning' | 'danger' | 'info' | 'neutral'
> = {
  active: 'info',
  out_of_service: 'warning',
  retired: 'danger',
};

function badgeTone(tone: 'success' | 'warning' | 'danger' | 'info' | 'neutral') {
  return tone;
}

export default function AssetsPage() {
  const { currentOrgId, currentOrg, hasPermission, isTenantLoading } = useSession();
  const [statusFilter, setStatusFilter] = useState<AssetStatus | 'all'>('all');
  const [search, setSearch] = useState('');
  const [offset, setOffset] = useState(0);

  const canView = hasPermission(PERMISSIONS.assetsView);
  const canManage = hasPermission(PERMISSIONS.assetsManage);

  const hasActiveFilters = statusFilter !== 'all' || search.trim() !== '';

  const assetsQuery = useQuery({
    queryKey: ['assets', currentOrgId, statusFilter, search.trim(), offset],
    queryFn: () => {
      const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(offset) });
      if (statusFilter !== 'all') params.set('status', statusFilter);
      if (search.trim()) params.set('q', search.trim());
      return fetchData(`/api/v1/assets?${params.toString()}`, assetListResponseSchema, {
        organizationId: currentOrgId ?? undefined,
      });
    },
    enabled: Boolean(currentOrgId) && canView,
  });

  const categoriesQuery = useQuery({
    queryKey: ['asset-categories', currentOrgId],
    queryFn: () =>
      fetchData(`/api/v1/assets/categories`, assetCategoryListResponseSchema, {
        organizationId: currentOrgId ?? undefined,
      }),
    enabled: Boolean(currentOrgId) && canView,
  });

  const clearFilters = () => {
    setStatusFilter('all');
    setSearch('');
    setOffset(0);
  };

  if (!currentOrgId) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <PageHeader
          title="Assets"
          description="Equipment and assets for the selected organization."
        />
        <EmptyState
          icon={Package}
          title="No organization selected"
          description="Select an organization to see its assets."
        />
      </div>
    );
  }

  if (!canView && !isTenantLoading) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <PageHeader
          title="Assets"
          description="Equipment and assets for the selected organization."
        />
        <EmptyState
          icon={ShieldAlert}
          title="Assets are not available for your role"
          description="Your current permissions do not include viewing assets in this organization."
        />
      </div>
    );
  }

  const data = assetsQuery.data ?? null;
  const categories = categoriesQuery.data ?? null;
  const showingFrom = data && data.total > 0 ? offset + 1 : 0;
  const showingTo = data ? Math.min(offset + data.items.length, data.total) : 0;

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title="Assets"
        description={
          currentOrg
            ? `Assets in ${currentOrg.name}. Assets belong to an organization and optionally a category and location.`
            : 'Assets for the selected organization.'
        }
      >
        <div className="flex items-center gap-2">
          {categories && canManage ? (
            <Button asChild>
              <Link to={assetCategoriesPath()}>
                <Package aria-hidden />
                Asset categories
              </Link>
            </Button>
          ) : null}
          {canManage ? (
            <Button asChild>
              <Link to={assetNewPath()}>
                <Plus aria-hidden />
                New asset
              </Link>
            </Button>
          ) : null}
        </div>
      </PageHeader>

      <form
        className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-[1fr_200px_200px]"
        role="search"
        aria-label="Filter assets"
        onSubmit={(event) => {
          event.preventDefault();
          setOffset(0);
        }}
      >
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor="asset-search" className="text-sm font-medium">
            Search
          </label>
          <Input
            id="asset-search"
            type="search"
            value={search}
            placeholder="Name, tag, or serial number"
            onChange={(event) => {
              setSearch(event.target.value);
              setOffset(0);
            }}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor="asset-status-filter" className="text-sm font-medium">
            Status
          </label>
          <select
            id="asset-status-filter"
            className={selectClassName}
            value={statusFilter}
            onChange={(event) => {
              setStatusFilter(event.target.value as AssetStatus | 'all');
              setOffset(0);
            }}
          >
            <option value="all">All statuses</option>
            {(Object.keys(assetStatusSchema.enum) as AssetStatus[]).map((status, index) => (
              <option key={index} value={status}>
                {ASSET_STATUS_LABELS[status]}
              </option>
            ))}
          </select>
        </div>
      </form>

      {assetsQuery.isPending || categoriesQuery.isPending ? (
        <div className="flex flex-col gap-2" role="status" aria-label="Loading assets">
          {[0, 1, 2].map((index) => (
            <div key={index} className="h-16 animate-pulse rounded-lg bg-surface-hover" />
          ))}
        </div>
      ) : assetsQuery.isError || !data || !categories ? (
        <EmptyState
          icon={CircleAlert}
          title="Assets unavailable"
          description="We could not load assets for this organization. Your session is still valid, please retry."
        >
          <Button type="button" variant="secondary" onClick={() => void assetsQuery.refetch()}>
            Retry
          </Button>
        </EmptyState>
      ) : data.items.length === 0 ? (
        hasActiveFilters ? (
          <EmptyState
            icon={Package}
            title="No assets match these filters"
            description="Try a different status or search term."
          >
            <Button type="button" variant="secondary" onClick={clearFilters}>
              Clear filters
            </Button>
          </EmptyState>
        ) : (
          <EmptyState
            icon={Package}
            title="No assets yet"
            description={
              canManage
                ? 'No assets have been registered in this organization yet. Create the first asset when equipment needs tracking.'
                : 'No assets are visible to you in this organization yet.'
            }
          >
            {canManage ? (
              <Button asChild>
                <Link to={assetNewPath()}>New asset</Link>
              </Button>
            ) : null}
          </EmptyState>
        )
      ) : (
        <>
          <ul className="min-w-0 divide-y divide-border border-y border-border" aria-label="Assets">
            {data.items.map((asset) => (
              <li key={asset.id}>
                <Link
                  to={assetDetailPath(asset.id)}
                  className="flex min-h-11 min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 py-3 hover:text-primary hover:bg-surface-hover transition-colors"
                >
                  <Badge tone={badgeTone(ASSET_STATUS_TONES[asset.status])}>
                    {ASSET_STATUS_LABELS[asset.status]}
                  </Badge>
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">{asset.name}</span>
                  <span className="font-mono text-xs text-text-muted">{asset.assetTag}</span>
                  {asset.serialNumber && (
                    <span className="font-mono text-xs text-text-muted">
                      SN: {asset.serialNumber}
                    </span>
                  )}
                  {asset.categoryName && (
                    <span className="text-xs text-text-muted">{asset.categoryName}</span>
                  )}
                </Link>
                <p className="min-w-0 truncate pb-3 text-xs text-text-muted">
                  {asset.locationName ?? 'No location assigned'} · {asset.manufacturer ?? ''}{' '}
                  {asset.model ?? ''} ·{' '}
                  {new Date(asset.createdAt).toLocaleDateString(undefined, {
                    year: 'numeric',
                    month: 'short',
                    day: 'numeric',
                  })}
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
