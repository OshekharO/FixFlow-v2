import { useState, FormEvent } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Link } from 'react-router-dom';
import { ArrowLeft, Package, ShieldAlert } from 'lucide-react';
import { PERMISSIONS } from '@fixflow/shared';
import { Button } from '@/components/ui/button';
import { Input, selectClassName } from '@/components/ui/input';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { fetchData, mutateData } from '@/lib/api';
import { ROUTES } from '@/lib/routes';
import { useSession } from '@/lib/session';
import { PageHeader } from '@/components/PageHeader';
import { EmptyState } from '@/components/EmptyState';

const ROLE_OPTIONS = [
  { value: 'org_admin', label: 'Organization Admin' },
  { value: 'facility_manager', label: 'Facility Manager' },
  { value: 'technician', label: 'Technician' },
  { value: 'requester', label: 'Requester' },
] as const;

export default function NewAssetPage() {
  const { currentOrgId, currentOrg, hasPermission, isTenantLoading } = useSession();
  const navigate = useNavigate();

  const canManage = hasPermission(PERMISSIONS.assetsManage);

  const [formData, setFormData] = useState({
    categoryId: '',
    locationId: '',
    name: '',
    assetTag: '',
    serialNumber: '',
    manufacturer: '',
    model: '',
    purchaseDate: '',
    purchaseCost: '',
    warrantyExpiresAt: '',
    status: 'active' as const,
    notes: '',
  });

  const [categories, setCategories] = useState<Array<{ id: string; name: string }>>([]);
  const [locations, setLocations] = useState<Array<{ id: string; name: string }>>([]);

  const loadCategories = async () => {
    if (!currentOrgId) return;
    try {
      const res = await fetchData(`/api/v1/assets/categories`, {
        type: 'object',
        properties: {
          items: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                name: { type: 'string' },
              },
              required: ['id', 'name'],
            },
          },
          total: { type: 'number' },
        },
        required: ['items', 'total'],
      } as any, { organizationId: currentOrgId });
      setCategories((res as any).items ?? []);
    } catch {
      // Ignore - categories are optional
    }
  };

  const loadLocations = async () => {
    if (!currentOrgId) return;
    try {
      const res = await fetchData(`/api/v1/locations`, {
        type: 'object',
        properties: {
          items: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                name: { type: 'string' },
              },
              required: ['id', 'name'],
            },
          },
          total: { type: 'number' },
        },
        required: ['items', 'total'],
      } as any, { organizationId: currentOrgId });
      setLocations((res as any).items ?? []);
    } catch {
      // Ignore - locations are optional
    }
  };

  // Load categories and locations on mount
  if (currentOrgId && categories.length === 0) {
    loadCategories();
  }
  if (currentOrgId && locations.length === 0) {
    loadLocations();
  }

  const createMutation = useMutation({
    mutationFn: async (data: Record<string, unknown>) => {
      if (!currentOrgId) throw new Error('No organization selected');
      return mutateData('/api/v1/assets', {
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
      navigate(ROUTES.assets, { replace: true });
    },
  });

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const payload = {
      categoryId: formData.categoryId || undefined,
      locationId: formData.locationId || undefined,
      name: formData.name,
      assetTag: formData.assetTag,
      serialNumber: formData.serialNumber || undefined,
      manufacturer: formData.manufacturer || undefined,
      model: formData.model || undefined,
      purchaseDate: formData.purchaseDate || undefined,
      purchaseCost: formData.purchaseCost ? Number(formData.purchaseCost) : undefined,
      warrantyExpiresAt: formData.warrantyExpiresAt || undefined,
      status: formData.status,
      notes: formData.notes || undefined,
    };
    createMutation.mutate(payload);
  };

  const handleChange = (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    const { name, value } = event.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
  };

  if (!currentOrgId) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <PageHeader
          title="New Asset"
          description="Create a new asset for the selected organization."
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
          description="Select an organization to create assets."
        />
      </div>
    );
  }

  if (!canManage && !isTenantLoading) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <PageHeader
          title="New Asset"
          description="Create a new asset for the selected organization."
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
          title="Cannot create assets"
          description="Your current permissions do not include managing assets in this organization."
        />
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title="New Asset"
        description={currentOrg ? `Create a new asset in ${currentOrg.name}.` : 'Create a new asset.'}
      >
        <Button variant="ghost" size="sm" asChild>
          <Link to={ROUTES.assets}>
            <ArrowLeft aria-hidden />
            Back to assets
          </Link>
        </Button>
      </PageHeader>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Package className="size-5" aria-hidden />
            Asset Details
          </CardTitle>
          <CardDescription>
            Required fields are marked with an asterisk.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form className="grid min-w-0 grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3" onSubmit={handleSubmit}>
            <div className="sm:col-span-2 lg:col-span-3">
              <label htmlFor="name">Name <span className="text-destructive">*</span></label>
              <Input
                id="name"
                name="name"
                value={formData.name}
                onChange={handleChange}
                placeholder="e.g., HVAC Unit #3"
                required
                disabled={createMutation.isPending}
              />
            </div>

            <div className="sm:col-span-2 lg:col-span-3">
              <label htmlFor="assetTag">Asset Tag <span className="text-destructive">*</span></label>
              <Input
                id="assetTag"
                name="assetTag"
                value={formData.assetTag}
                onChange={handleChange}
                placeholder="e.g., HVAC-003"
                required
                disabled={createMutation.isPending}
              />
            </div>

            <div>
              <label htmlFor="categoryId">Category</label>
              <select
                id="categoryId"
                name="categoryId"
                className={selectClassName}
                value={formData.categoryId}
                onChange={handleChange}
                disabled={createMutation.isPending}
              >
                <option value="">Select category (optional)</option>
                {categories.map((cat) => (
                  <option key={cat.id} value={cat.id}>{cat.name}</option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="locationId">Location</label>
              <select
                id="locationId"
                name="locationId"
                className={selectClassName}
                value={formData.locationId}
                onChange={handleChange}
                disabled={createMutation.isPending}
              >
                <option value="">Select location (optional)</option>
                {locations.map((loc) => (
                  <option key={loc.id} value={loc.id}>{loc.name}</option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="serialNumber">Serial Number</label>
              <Input
                id="serialNumber"
                name="serialNumber"
                value={formData.serialNumber}
                onChange={handleChange}
                placeholder="e.g., SN123456"
                disabled={createMutation.isPending}
              />
            </div>

            <div>
              <label htmlFor="manufacturer">Manufacturer</label>
              <Input
                id="manufacturer"
                name="manufacturer"
                value={formData.manufacturer}
                onChange={handleChange}
                placeholder="e.g., Carrier"
                disabled={createMutation.isPending}
              />
            </div>

            <div>
              <label htmlFor="model">Model</label>
              <Input
                id="model"
                name="model"
                value={formData.model}
                onChange={handleChange}
                placeholder="e.g., 38MURAQ"
                disabled={createMutation.isPending}
              />
            </div>

            <div>
              <label htmlFor="purchaseDate">Purchase Date</label>
              <Input
                id="purchaseDate"
                name="purchaseDate"
                type="date"
                value={formData.purchaseDate}
                onChange={handleChange}
                disabled={createMutation.isPending}
              />
            </div>

            <div>
              <label htmlFor="purchaseCost">Purchase Cost (USD)</label>
              <Input
                id="purchaseCost"
                name="purchaseCost"
                type="number"
                step="0.01"
                min="0"
                value={formData.purchaseCost}
                onChange={handleChange}
                placeholder="0.00"
                disabled={createMutation.isPending}
              />
            </div>

            <div>
              <label htmlFor="warrantyExpiresAt">Warranty Expires</label>
              <Input
                id="warrantyExpiresAt"
                name="warrantyExpiresAt"
                type="date"
                value={formData.warrantyExpiresAt}
                onChange={handleChange}
                disabled={createMutation.isPending}
              />
            </div>

            <div>
              <label htmlFor="status">Status</label>
              <select
                id="status"
                name="status"
                className={selectClassName}
                value={formData.status}
                onChange={handleChange}
                disabled={createMutation.isPending}
              >
                <option value="active">Active</option>
                <option value="out_of_service">Out of Service</option>
                <option value="retired">Retired</option>
              </select>
            </div>

            <div className="sm:col-span-2 lg:col-span-3">
              <label htmlFor="notes">Notes</label>
              <textarea
                id="notes"
                name="notes"
                className="min-h-[80px] w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                value={formData.notes}
                onChange={handleChange}
                placeholder="Additional notes about this asset..."
                disabled={createMutation.isPending}
              />
            </div>

            <div className="sm:col-span-2 lg:col-span-3 flex items-center gap-3">
              <Button type="submit" disabled={createMutation.isPending}>
                {createMutation.isPending ? 'Creating…' : 'Create asset'}
              </Button>
              <Button type="button" variant="secondary" asChild disabled={createMutation.isPending}>
                <Link to={ROUTES.assets}>Cancel</Link>
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}