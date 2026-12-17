import { useState } from 'react';
import { useQuery, useMutation } from '@tanstack/react-query';
import { Link, useParams, useNavigate } from 'react-router-dom';
import { ArrowLeft, Package, ShieldAlert, Calendar, MapPin, DollarSign, Tag, Hash, Info, CircleAlert, Edit, Trash2, Clock } from 'lucide-react';
import { PERMISSIONS, assetResponseSchema, assetStatusSchema, type AssetStatus } from '@fixflow/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { fetchData, mutateData } from '@/lib/api';
import { ROUTES, assetDetailPath, assetNewPath, assetCategoriesPath } from '@/lib/routes';
import { useSession } from '@/lib/session';
import { PageHeader } from '@/components/PageHeader';
import { EmptyState } from '@/components/EmptyState';

const ASSET_STATUS_LABELS: Record<AssetStatus, string> = {
  active: 'Active',
  out_of_service: 'Out of Service',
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

export default function AssetDetailPage() {
  const { currentOrgId, currentOrg, hasPermission, isTenantLoading } = useSession();
  const { assetId } = useParams<{ assetId: string }>();

  const canView = hasPermission(PERMISSIONS.assetsView);
  const canManage = hasPermission(PERMISSIONS.assetsManage);

  const assetQuery = useQuery({
    queryKey: ['asset', currentOrgId, assetId],
    queryFn: () =>
      fetchData(`/api/v1/assets/${assetId}`, assetResponseSchema, {
        organizationId: currentOrgId ?? undefined,
      }),
    enabled: Boolean(currentOrgId) && Boolean(assetId) && canView,
  });

  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);

  const deleteMutation = useMutation({
    mutationFn: async () => {
      if (!currentOrgId || !assetId) throw new Error('Missing org or asset');
      return mutateData(`/api/v1/assets/${assetId}`, {
        type: 'object',
        properties: {},
      } as any, {
        method: 'DELETE',
        organizationId: currentOrgId,
      });
    },
    onSuccess: () => {
      navigate(ROUTES.assets, { replace: true });
    },
  });

  const navigate = useNavigate();

  if (!currentOrgId) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <PageHeader
          title="Asset"
          description="Asset details for the selected organization."
        >
          <Button variant="ghost" size="sm" asChild>
            <Link to={ROUTES.assets}>
              <ArrowLeft aria-hidden />
              Back to assets
            </Link>
          </Button>
        </PageHeader>
        <EmptyState
          icon={Package}
          title="No organization selected"
          description="Select an organization to view asset details."
        />
      </div>
    );
  }

  if (!canView && !isTenantLoading) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <PageHeader
          title="Asset"
          description="Asset details for the selected organization."
        >
          <Button variant="ghost" size="sm" asChild>
            <Link to={ROUTES.assets}>
              <ArrowLeft aria-hidden />
              Back to assets
            </Link>
          </Button>
        </PageHeader>
        <EmptyState
          icon={ShieldAlert}
          title="Asset is not available for your role"
          description="Your current permissions do not include viewing assets in this organization."
        />
      </div>
    );
  }

  if (assetQuery.isPending) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <PageHeader
          title="Asset"
          description={currentOrg ? `Asset in ${currentOrg.name}.` : 'Asset details.'}
        >
          <Button variant="ghost" size="sm" asChild>
            <Link to={ROUTES.assets}>
              <ArrowLeft aria-hidden />
              Back to assets
            </Link>
          </Button>
        </PageHeader>
        <div className="flex flex-col gap-2" role="status" aria-label="Loading asset">
          {[0, 1, 2].map((index) => (
            <div key={index} className="h-16 animate-pulse rounded-lg bg-surface-hover" />
          ))}
        </div>
      </div>
    );
  }

  if (assetQuery.isError || !assetQuery.data) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <PageHeader
          title="Asset"
          description={currentOrg ? `Asset in ${currentOrg.name}.` : 'Asset details.'}
        >
          <Button variant="ghost" size="sm" asChild>
            <Link to={ROUTES.assets}>
              <ArrowLeft aria-hidden />
              Back to assets
            </Link>
          </Button>
        </PageHeader>
        <EmptyState
          icon={CircleAlert}
          title="Asset unavailable"
          description="We could not load this asset. Your session is still valid, please retry."
        >
          <Button type="button" variant="secondary" onClick={() => void assetQuery.refetch()}>
            Retry
          </Button>
        </EmptyState>
      </div>
    );
  }

  const asset = assetQuery.data;

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title="Asset"
        description={currentOrg ? `Asset in ${currentOrg.name}.` : 'Asset details.'}
      >
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="sm" asChild>
            <Link to={ROUTES.assets}>
              <ArrowLeft aria-hidden />
              Back to assets
            </Link>
          </Button>
          {canManage ? (
            <>
              <Button asChild variant="secondary">
                <Link to={assetDetailPath(asset.id)}>
                  <Edit aria-hidden />
                  Edit
                </Link>
              </Button>
              <Button variant="secondary" onClick={() => setDeleteConfirmOpen(true)}>
                <Trash2 aria-hidden />
                Delete
              </Button>
            </>
          ) : null}
        </div>
      </PageHeader>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Package className="size-5" aria-hidden />
            {asset.name}
          </CardTitle>
          <CardDescription>
            {asset.assetTag} · {ASSET_STATUS_LABELS[asset.status]}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid min-w-0 grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
            <div className="space-y-3">
              <h4 className="text-sm font-medium text-text-secondary">Identification</h4>
              <dl className="space-y-2 text-sm">
                <div className="flex items-center gap-2">
                  <Hash className="size-4 text-text-muted" aria-hidden />
                  <dt className="text-text-muted">Asset Tag</dt>
                  <dd className="font-mono ml-auto">{asset.assetTag}</dd>
                </div>
                {asset.serialNumber && (
                  <div className="flex items-center gap-2">
                    <Info className="size-4 text-text-muted" aria-hidden />
                    <dt className="text-text-muted">Serial Number</dt>
                    <dd className="font-mono ml-auto">{asset.serialNumber}</dd>
                  </div>
                )}
              </dl>
            </div>

            <div className="space-y-3">
              <h4 className="text-sm font-medium text-text-secondary">Classification</h4>
              <dl className="space-y-2 text-sm">
                <div className="flex items-center gap-2">
                  <Badge tone={badgeTone(ASSET_STATUS_TONES[asset.status])}>
                    {ASSET_STATUS_LABELS[asset.status]}
                  </Badge>
                  <dt className="text-text-muted">Status</dt>
                  <dd className="ml-auto font-medium">
                    {ASSET_STATUS_LABELS[asset.status]}
                  </dd>
                </div>
                {asset.categoryName && (
                  <div className="flex items-center gap-2">
                    <Package className="size-4 text-text-muted" aria-hidden />
                    <dt className="text-text-muted">Category</dt>
                    <dd className="ml-auto">{asset.categoryName}</dd>
                  </div>
                )}
                {asset.locationName && (
                  <div className="flex items-center gap-2">
                    <MapPin className="size-4 text-text-muted" aria-hidden />
                    <dt className="text-text-muted">Location</dt>
                    <dd className="ml-auto">{asset.locationName}</dd>
                  </div>
                )}
              </dl>
            </div>

            <div className="space-y-3">
              <h4 className="text-sm font-medium text-text-secondary">Details</h4>
              <dl className="space-y-2 text-sm">
                {asset.manufacturer && (
                  <div className="flex items-center gap-2">
                    <Info className="size-4 text-text-muted" aria-hidden />
                    <dt className="text-text-muted">Manufacturer</dt>
                    <dd className="ml-auto">{asset.manufacturer}</dd>
                  </div>
                )}
                {asset.model && (
                  <div className="flex items-center gap-2">
                    <Info className="size-4 text-text-muted" aria-hidden />
                    <dt className="text-text-muted">Model</dt>
                    <dd className="ml-auto">{asset.model}</dd>
                  </div>
                )}
                {asset.purchaseDate && (
                  <div className="flex items-center gap-2">
                    <Calendar className="size-4 text-text-muted" aria-hidden />
                    <dt className="text-text-muted">Purchase Date</dt>
                    <dd className="ml-auto">
                      {new Date(asset.purchaseDate).toLocaleDateString(undefined, {
                        year: 'numeric',
                        month: 'short',
                        day: 'numeric',
                      })}
                    </dd>
                  </div>
                )}
                {asset.purchaseCost !== null && asset.purchaseCost !== undefined && (
                  <div className="flex items-center gap-2">
                    <DollarSign className="size-4 text-text-muted" aria-hidden />
                    <dt className="text-text-muted">Purchase Cost</dt>
                    <dd className="ml-auto font-mono">
                      ${Number(asset.purchaseCost).toLocaleString(undefined, {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}
                    </dd>
                  </div>
                )}
                {asset.warrantyExpiresAt && (
                  <div className="flex items-center gap-2">
                    <Calendar className="size-4 text-text-muted" aria-hidden />
                    <dt className="text-text-muted">Warranty Expires</dt>
                    <dd className="ml-auto">
                      {new Date(asset.warrantyExpiresAt).toLocaleDateString(undefined, {
                        year: 'numeric',
                        month: 'short',
                        day: 'numeric',
                      })}
                    </dd>
                  </div>
                )}
                {asset.notes && (
                  <div className="flex items-start gap-2">
                    <Info className="size-4 text-text-muted mt-0.5" aria-hidden />
                    <dt className="text-text-muted">Notes</dt>
                    <dd className="ml-auto text-text-muted">{asset.notes}</dd>
                  </div>
                )}
              </dl>
            </div>

            <div className="space-y-3">
              <h4 className="text-sm font-medium text-text-secondary">Timestamps</h4>
              <dl className="space-y-2 text-sm">
                <div className="flex items-center gap-2">
                  <Clock className="size-4 text-text-muted" aria-hidden />
                  <dt className="text-text-muted">Created</dt>
                  <dd className="ml-auto">
                    {new Date(asset.createdAt).toLocaleDateString(undefined, {
                      year: 'numeric',
                      month: 'short',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </dd>
                </div>
                <div className="flex items-center gap-2">
                  <Clock className="size-4 text-text-muted" aria-hidden />
                  <dt className="text-text-muted">Updated</dt>
                  <dd className="ml-auto">
                    {new Date(asset.updatedAt).toLocaleDateString(undefined, {
                      year: 'numeric',
                      month: 'short',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </dd>
                </div>
              </dl>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Delete confirmation dialog */}
      {deleteConfirmOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
          <div className="w-full max-w-md rounded-lg bg-background p-6 shadow-lg">
            <h3 className="text-lg font-semibold">Delete asset?</h3>
            <p className="mt-2 text-text-muted">
              This will permanently delete <strong>{asset.name}</strong> ({asset.assetTag}).
              Assets referenced by work orders or schedules cannot be deleted; they must be retired instead.
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setDeleteConfirmOpen(false)}>
                Cancel
              </Button>
              <Button
                variant="danger"
                onClick={() => deleteMutation.mutate(undefined)}
                disabled={deleteMutation.isPending}
              >
                {deleteMutation.isPending ? 'Deleting…' : 'Delete asset'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}