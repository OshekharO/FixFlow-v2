import { useState, FormEvent } from 'react';
import { useQuery, useMutation } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, Package, ShieldAlert, Plus, Edit, Trash2, Check, Loader2, CircleAlert } from 'lucide-react';
import { PERMISSIONS, assetCategoryResponseSchema, assetCategoryListResponseSchema, createAssetCategoryRequestSchema, type AssetCategoryResponse } from '@fixflow/shared';
import { Button } from '@/components/ui/button';
import { Input, selectClassName } from '@/components/ui/input';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { fetchData, mutateData } from '@/lib/api';
import { ROUTES, assetCategoriesPath, assetNewPath, assetDetailPath } from '@/lib/routes';
import { useSession } from '@/lib/session';
import { PageHeader } from '@/components/PageHeader';
import { EmptyState } from '@/components/EmptyState';
import { Badge } from '@/components/ui/badge';

export default function AssetCategoriesPage() {
  const { currentOrgId, currentOrg, hasPermission, isTenantLoading } = useSession();
  const navigate = useNavigate();

  const canView = hasPermission(PERMISSIONS.assetsView);
  const canManage = hasPermission(PERMISSIONS.assetsManage);

  const categoriesQuery = useQuery({
    queryKey: ['asset-categories', currentOrgId],
    queryFn: () =>
      fetchData(`/api/v1/assets/categories`, assetCategoryListResponseSchema, {
        organizationId: currentOrgId ?? undefined,
      }),
    enabled: Boolean(currentOrgId) && canView,
  });

  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState<AssetCategoryResponse | null>(null);
  const [formData, setFormData] = useState({
    name: '',
    description: '',
    sortOrder: 0,
    isActive: true,
  });

  const createMutation = useMutation({
    mutationFn: async (data: Record<string, unknown>) => {
      if (!currentOrgId) throw new Error('No organization selected');
      return mutateData('/api/v1/assets/categories', {
        type: 'object',
        properties: {
          id: { type: 'string' },
        },
        required: ['id'],
      } as any, {
        method: 'POST',
        body: data,
        organizationId: currentOrgId,
      });
    },
    onSuccess: () => {
      setIsCreateOpen(false);
      setFormData({ name: '', description: '', sortOrder: 0, isActive: true });
      categoriesQuery.refetch();
    },
  });

  const updateMutation = useMutation({
    mutationFn: async ({ id, data }: { id: string; data: Record<string, unknown> }) => {
      if (!currentOrgId) throw new Error('No organization selected');
      return mutateData(`/api/v1/assets/categories/${id}`, {
        type: 'object',
        properties: {
          id: { type: 'string' },
        },
        required: ['id'],
      } as any, {
        method: 'PATCH',
        body: data,
        organizationId: currentOrgId,
      });
    },
    onSuccess: () => {
      setEditingCategory(null);
      setFormData({ name: '', description: '', sortOrder: 0, isActive: true });
      categoriesQuery.refetch();
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      if (!currentOrgId) throw new Error('No organization selected');
      return mutateData(`/api/v1/assets/categories/${id}`, {
        type: 'object',
        properties: {},
      } as any, {
        method: 'DELETE',
        organizationId: currentOrgId,
      });
    },
    onSuccess: () => {
      categoriesQuery.refetch();
    },
  });

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const payload = {
      name: formData.name,
      description: formData.description || undefined,
      sortOrder: formData.sortOrder,
      isActive: formData.isActive,
    };

    if (editingCategory) {
      updateMutation.mutate({ id: editingCategory.id, data: payload });
    } else {
      createMutation.mutate(payload);
    }
  };

  const handleChange = (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    const { name, value, type } = event.target;
    if (type === 'checkbox') {
      setFormData((prev) => ({ ...prev, [name]: (event.target as HTMLInputElement).checked }));
    } else if (type === 'number') {
      setFormData((prev) => ({ ...prev, [name]: Number(value) }));
    } else {
      setFormData((prev) => ({ ...prev, [name]: value }));
    }
  };

  const startEdit = (category: AssetCategoryResponse) => {
    setEditingCategory(category);
    setFormData({
      name: category.name,
      description: category.description ?? '',
      sortOrder: category.sortOrder,
      isActive: category.isActive,
    });
    setIsCreateOpen(true);
  };

  const startCreate = () => {
    setEditingCategory(null);
    setFormData({ name: '', description: '', sortOrder: 0, isActive: true });
    setIsCreateOpen(true);
  };

  const cancelForm = () => {
    setIsCreateOpen(false);
    setEditingCategory(null);
    setFormData({ name: '', description: '', sortOrder: 0, isActive: true });
  };

  if (!currentOrgId) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <PageHeader
          title="Asset Categories"
          description="Manage asset categories for the selected organization."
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
          description="Select an organization to manage its asset categories."
        />
      </div>
    );
  }

  if (!canView && !isTenantLoading) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <PageHeader
          title="Asset Categories"
          description="Manage asset categories for the selected organization."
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
          title="Categories are not available for your role"
          description="Your current permissions do not include viewing assets in this organization."
        />
      </div>
    );
  }

  const data = categoriesQuery.data ?? null;

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title="Asset Categories"
        description={
          currentOrg
            ? `Manage asset categories in ${currentOrg.name}. Categories help organize assets by type.`
            : 'Asset categories for the selected organization.'
        }
      >
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="sm" asChild>
            <Link to={ROUTES.assets}>
              <ArrowLeft aria-hidden />
              Back to assets
            </Link>
          </Button>
          {canManage && (
            <Button onClick={startCreate}>
              <Plus aria-hidden />
              New category
            </Button>
          )}
        </div>
      </PageHeader>

      {categoriesQuery.isPending ? (
        <div className="flex flex-col gap-2" role="status" aria-label="Loading categories">
          {[0, 1, 2].map((index) => (
            <div key={index} className="h-16 animate-pulse rounded-lg bg-surface-hover" />
          ))}
        </div>
      ) : categoriesQuery.isError || !data ? (
        <EmptyState
          icon={CircleAlert}
          title="Categories unavailable"
          description="We could not load asset categories. Your session is still valid, please retry."
        >
          <Button type="button" variant="secondary" onClick={() => void categoriesQuery.refetch()}>
            Retry
          </Button>
        </EmptyState>
      ) : data.items.length === 0 ? (
        <EmptyState
          icon={Package}
          title="No categories yet"
          description={
            canManage
              ? 'No asset categories have been created. Create the first category to start organizing assets.'
              : 'No asset categories are visible to you in this organization yet.'
          }
        >
          {canManage ? (
            <Button onClick={startCreate}>New category</Button>
          ) : null}
        </EmptyState>
      ) : (
        <>
          <ul className="min-w-0 divide-y divide-border border-y border-border" aria-label="Asset categories">
            {data.items.map((category) => (
              <li key={category.id}>
                <div className="flex min-h-11 min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 py-3 hover:bg-surface-hover">
                  <div className="flex min-w-0 flex-1 items-center gap-x-3">
                    <Badge tone={category.isActive ? 'success' : 'neutral'}>
                      {category.isActive ? 'Active' : 'Inactive'}
                    </Badge>
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">{category.name}</span>
                    <span className="font-mono text-xs text-text-muted">
                      Sort: {category.sortOrder}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    {canManage && (
                      <>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => startEdit(category)}
                          aria-label={`Edit ${category.name}`}
                        >
                          <Edit className="size-4" aria-hidden />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            if (window.confirm(`Delete "${category.name}"? This cannot be undone.`)) {
                              deleteMutation.mutate(category.id);
                            }
                          }}
                          aria-label={`Delete ${category.name}`}
                        >
                          <Trash2 className="size-4 text-destructive" aria-hidden />
                        </Button>
                      </>
                    )}
                  </div>
                </div>
                {category.description && (
                  <p className="min-w-0 truncate pb-3 text-xs text-text-muted px-4">
                    {category.description}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </>
      )}

      {/* Create/Edit modal */}
      {isCreateOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
          <div className="w-full max-w-md rounded-lg bg-background p-6 shadow-lg">
            <h3 className="text-lg font-semibold">
              {editingCategory ? 'Edit category' : 'New category'}
            </h3>
            <form onSubmit={handleSubmit} className="mt-4 space-y-4">
              <div>
                <label htmlFor="name" className="text-sm font-medium">
                  Name <span className="text-destructive">*</span>
                </label>
                <Input
                  id="name"
                  name="name"
                  value={formData.name}
                  onChange={handleChange}
                  placeholder="e.g., HVAC Equipment"
                  required
                  disabled={createMutation.isPending || updateMutation.isPending}
                  autoFocus
                />
              </div>
              <div>
                <label htmlFor="description" className="text-sm font-medium">
                  Description
                </label>
                <textarea
                  id="description"
                  name="description"
                  value={formData.description}
                  onChange={handleChange}
                  placeholder="Optional description..."
                  className="min-h-[80px] w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                  disabled={createMutation.isPending || updateMutation.isPending}
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label htmlFor="sortOrder" className="text-sm font-medium">
                    Sort Order
                  </label>
                  <Input
                    id="sortOrder"
                    name="sortOrder"
                    type="number"
                    min="0"
                    value={formData.sortOrder}
                    onChange={handleChange}
                    disabled={createMutation.isPending || updateMutation.isPending}
                  />
                </div>
                <div className="flex items-center gap-2">
                  <input
                    id="isActive"
                    name="isActive"
                    type="checkbox"
                    checked={formData.isActive}
                    onChange={handleChange}
                    disabled={createMutation.isPending || updateMutation.isPending}
                    className="h-4 w-4 rounded border-input text-primary focus:ring-primary"
                  />
                  <label htmlFor="isActive" className="text-sm font-medium">
                    Active
                  </label>
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <Button type="button" variant="secondary" onClick={cancelForm} disabled={createMutation.isPending || updateMutation.isPending}>
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={createMutation.isPending || updateMutation.isPending || !formData.name.trim()}
                >
                  {createMutation.isPending || updateMutation.isPending ? (
                    <>
                      <Loader2 className="size-4 mr-2 animate-spin" aria-hidden />
                      Saving…
                    </>
                  ) : (
                    editingCategory ? 'Save changes' : 'Create category'
                  )}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}