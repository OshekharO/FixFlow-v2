import { useState, FormEvent } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Link } from 'react-router-dom';
import { ArrowLeft, CalendarClock, ShieldAlert, Loader2 } from 'lucide-react';
import { PERMISSIONS, pmCadenceSchema, createPreventiveMaintenanceRequestSchema, type PMCadence } from '@fixflow/shared';
import { Button } from '@/components/ui/button';
import { Input, selectClassName } from '@/components/ui/input';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { fetchData, mutateData } from '@/lib/api';
import { ROUTES, preventiveMaintenanceNewPath } from '@/lib/routes';
import { useSession } from '@/lib/session';
import { PageHeader } from '@/components/PageHeader';
import { EmptyState } from '@/components/EmptyState';

const CADENCE_LABELS: Record<PMCadence, string> = {
  weekly: 'Weekly',
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  yearly: 'Yearly',
  custom_days: 'Custom days',
};

export default function PreventiveMaintenanceNewPage() {
  const { currentOrgId, currentOrg, hasPermission, isTenantLoading } = useSession();
  const navigate = useNavigate();

  const canManage = hasPermission(PERMISSIONS.schedulesManage);
  const canCreate = canManage && hasPermission(PERMISSIONS.workOrdersCreate);

  const [formData, setFormData] = useState({
    assetId: '',
    name: '',
    cadence: 'monthly' as PMCadence,
    intervalDays: '',
    nextDueAt: '',
    categoryId: '',
    slaPolicyId: '',
  });

  const [assets, setAssets] = useState<Array<{ id: string; name: string; assetTag: string }>>([]);
  const [categories, setCategories] = useState<Array<{ id: string; name: string }>>([]);
  const [slaPolicies, setSlaPolicies] = useState<Array<{ id: string; name: string }>>([]);

  const loadAssets = async () => {
    if (!currentOrgId) return;
    try {
      const res = await fetchData(`/api/v1/assets`, {
        type: 'object',
        properties: {
          items: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                name: { type: 'string' },
                assetTag: { type: 'string' },
              },
              required: ['id', 'name', 'assetTag'],
            },
          },
          total: { type: 'number' },
        },
        required: ['items', 'total'],
      } as any, { organizationId: currentOrgId });
      setAssets((res as any).items ?? []);
    } catch {
      // Ignore - assets are optional
    }
  };

  const loadCategories = async () => {
    if (!currentOrgId) return;
    try {
      const res = await fetchData(`/api/v1/preventive-maintenance/categories`, {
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

  const loadSlaPolicies = async () => {
    if (!currentOrgId) return;
    try {
      const res = await fetchData(`/api/v1/preventive-maintenance/sla-policies`, {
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
      setSlaPolicies((res as any).items ?? []);
    } catch {
      // Ignore - sla policies are optional
    }
  };

  // Load assets, categories, and sla policies on mount
  if (currentOrgId && assets.length === 0) {
    loadAssets();
  }
  if (currentOrgId && categories.length === 0) {
    loadCategories();
  }
  if (currentOrgId && slaPolicies.length === 0) {
    loadSlaPolicies();
  }

  const createMutation = useMutation({
    mutationFn: async (data: Record<string, unknown>) => {
      if (!currentOrgId) throw new Error('No organization selected');
      return mutateData('/api/v1/preventive-maintenance', {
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
      navigate(ROUTES.preventiveMaintenance, { replace: true });
    },
  });

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const payload = {
      assetId: formData.assetId,
      name: formData.name,
      cadence: formData.cadence,
      intervalDays: formData.cadence === 'custom_days' && formData.intervalDays ? Number(formData.intervalDays) : undefined,
      nextDueAt: new Date(formData.nextDueAt).toISOString(),
      categoryId: formData.categoryId || undefined,
      slaPolicyId: formData.slaPolicyId || undefined,
    };
    createMutation.mutate(payload);
  };

  const handleChange = (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    const { name, value } = event.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
  };

  const handleCadenceChange = (cadence: PMCadence) => {
    setFormData((prev) => ({ ...prev, cadence }));
  };

  if (!currentOrgId) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <PageHeader
          title="New Schedule"
          description="Create a new preventive maintenance schedule."
        >
          <Button variant="ghost" size="sm" asChild>
            <Link to={ROUTES.preventiveMaintenance}>
              <ArrowLeft aria-hidden />
              Back to schedules
            </Link>
          </Button>
        </PageHeader>
        <EmptyState
          icon={CalendarClock}
          title="No organization selected"
          description="Select an organization to create schedules."
        />
      </div>
    );
  }

  if (!canManage && !isTenantLoading) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <PageHeader
          title="New Schedule"
          description="Create a new preventive maintenance schedule."
        >
          <Button variant="ghost" size="sm" asChild>
            <Link to={ROUTES.preventiveMaintenance}>
              <ArrowLeft aria-hidden />
              Back to schedules
            </Link>
          </Button>
        </PageHeader>
        <EmptyState
          icon={ShieldAlert}
          title="Cannot create schedules"
          description="Your current permissions do not include managing schedules in this organization."
        />
      </div>
    );
  }

  if (!canCreate) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <PageHeader
          title="New Schedule"
          description="Create a new preventive maintenance schedule."
        >
          <Button variant="ghost" size="sm" asChild>
            <Link to={ROUTES.preventiveMaintenance}>
              <ArrowLeft aria-hidden />
              Back to schedules
            </Link>
          </Button>
        </PageHeader>
        <EmptyState
          icon={ShieldAlert}
          title="Cannot create schedules"
          description="Creating schedules requires both schedule management and work order creation permissions."
        />
      </div>
    );
  }

  // Set default nextDueAt to tomorrow if empty
  const defaultNextDueAt = formData.nextDueAt || (() => {
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    return tomorrow.toISOString().slice(0, 16);
  })();

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title="New Schedule"
        description={currentOrg ? `Create a new preventive maintenance schedule in ${currentOrg.name}.` : 'Create a new preventive maintenance schedule.'}
      >
        <Button variant="ghost" size="sm" asChild>
          <Link to={ROUTES.preventiveMaintenance}>
            <ArrowLeft aria-hidden />
            Back to schedules
          </Link>
        </Button>
      </PageHeader>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <CalendarClock className="size-5" aria-hidden />
            Schedule Details
          </CardTitle>
          <CardDescription>
            Required fields are marked with an asterisk.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form className="grid min-w-0 w-full grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3" onSubmit={handleSubmit}>
            <div className="sm:col-span-2 lg:col-span-3">
              <label htmlFor="assetId">Asset <span className="text-destructive">*</span></label>
              <select
                id="assetId"
                name="assetId"
                className={selectClassName}
                value={formData.assetId}
                onChange={handleChange}
                required
                disabled={createMutation.isPending}
              >
                <option value="">Select asset (required)</option>
                {assets.map((asset) => (
                  <option key={asset.id} value={asset.id}>{asset.name} ({asset.assetTag})</option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2 lg:col-span-3">
              <label htmlFor="name">Schedule Name <span className="text-destructive">*</span></label>
              <Input
                id="name"
                name="name"
                value={formData.name}
                onChange={handleChange}
                placeholder="e.g., Monthly HVAC Inspection"
                required
                disabled={createMutation.isPending}
              />
            </div>

            <div>
              <label htmlFor="cadence">Cadence <span className="text-destructive">*</span></label>
              <select
                id="cadence"
                name="cadence"
                className={selectClassName}
                value={formData.cadence}
                onChange={handleChange}
                required
                disabled={createMutation.isPending}
              >
                {(Object.keys(CADENCE_LABELS) as PMCadence[]).map((cadence, index) => (
                  <option key={index} value={cadence}>{CADENCE_LABELS[cadence]}</option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="intervalDays">Interval (days) <span className="text-destructive">{formData.cadence === 'custom_days' ? '*' : ''}</span></label>
              <Input
                id="intervalDays"
                name="intervalDays"
                type="number"
                min="1"
                value={formData.intervalDays}
                onChange={handleChange}
                placeholder="e.g., 30"
                disabled={createMutation.isPending || formData.cadence !== 'custom_days'}
              />
            </div>

            <div>
              <label htmlFor="nextDueAt">Next Due Date <span className="text-destructive">*</span></label>
              <Input
                id="nextDueAt"
                name="nextDueAt"
                type="datetime-local"
                value={formData.nextDueAt || defaultNextDueAt}
                onChange={handleChange}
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
              <label htmlFor="slaPolicyId">SLA Policy</label>
              <select
                id="slaPolicyId"
                name="slaPolicyId"
                className={selectClassName}
                value={formData.slaPolicyId}
                onChange={handleChange}
                disabled={createMutation.isPending}
              >
                <option value="">Select SLA policy (optional)</option>
                {slaPolicies.map((policy) => (
                  <option key={policy.id} value={policy.id}>{policy.name}</option>
                ))}
              </select>
            </div>

<div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-center sm:col-span-2 lg:col-span-3">
              <Button type="submit" className="w-full sm:w-auto" disabled={createMutation.isPending || !formData.assetId || !formData.name || !formData.nextDueAt}>
                {createMutation.isPending ? 'Creating...' : 'Create schedule'}
              </Button>
              <Button type="button" variant="secondary" asChild className="w-full sm:w-auto" disabled={createMutation.isPending}>
                <Link to={ROUTES.preventiveMaintenance}>Cancel</Link>
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}