import { useQuery } from '@tanstack/react-query';
import { CircleAlert, Users } from 'lucide-react';
import { PERMISSIONS, technicianDirectoryResponseSchema } from '@fixflow/shared';
import { EmptyState } from '@/components/EmptyState';
import { PageHeader } from '@/components/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { fetchData } from '@/lib/api';
import { useSession } from '@/lib/session';

const STATUS_LABELS: Record<string, string> = {
  active: 'Active',
  suspended: 'Suspended',
  deactivated: 'Deactivated',
};

function statusLabel(status: string): string {
  return STATUS_LABELS[status] ?? status;
}

/**
 * Technician directory (Phase 5). Entries are derived server-side from
 * organization memberships with role `technician` (ADR-0016: there is
 * no separate technician identity record), enriched with live counts
 * of active assignments. Only active memberships are eligible for new
 * assignments. No skills, certifications, availability, or ratings
 * are shown because none are recorded.
 */
export default function TechniciansPage() {
  const { currentOrgId, currentOrg, hasPermission, isTenantLoading } = useSession();
  const canView = hasPermission(PERMISSIONS.techniciansView);

  const techniciansQuery = useQuery({
    queryKey: ['technicians', currentOrgId],
    queryFn: () =>
      fetchData('/api/v1/technicians', technicianDirectoryResponseSchema, {
        organizationId: currentOrgId ?? undefined,
      }),
    enabled: Boolean(currentOrgId) && canView,
  });

  if (!currentOrgId) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <PageHeader title="Technicians" description="Technicians in the selected organization." />
        <EmptyState
          icon={Users}
          title="No organization selected"
          description="Select an organization to see its technicians."
        />
      </div>
    );
  }

  if (!canView && !isTenantLoading) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <PageHeader title="Technicians" description="Technicians in the selected organization." />
        <EmptyState
          icon={Users}
          title="Technicians are not available for your role"
          description="Your current permissions do not include viewing the technician directory in this organization."
        />
      </div>
    );
  }

  const items = techniciansQuery.data?.items ?? null;

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title="Technicians"
        description={
          currentOrg
            ? `Members with the technician role in ${currentOrg.name}. Workload counts reflect current assignments only.`
            : 'Members with the technician role in the selected organization.'
        }
      />

      {techniciansQuery.isPending ? (
        <div className="flex flex-col gap-2" role="status" aria-label="Loading technicians">
          {[0, 1, 2].map((index) => (
            <div key={index} className="h-16 animate-pulse rounded-lg bg-surface-hover" />
          ))}
        </div>
      ) : techniciansQuery.isError || !items ? (
        <EmptyState
          icon={CircleAlert}
          title="Technicians unavailable"
          description="We could not load the technician directory for this organization. Your session is still valid, please retry."
        >
          <Button type="button" variant="secondary" onClick={() => void techniciansQuery.refetch()}>
            Retry
          </Button>
        </EmptyState>
      ) : items.length === 0 ? (
        <EmptyState
          icon={Users}
          title="No technicians yet"
          description="Nobody in this organization has the technician role yet. Members given that role appear here automatically."
        />
      ) : (
        <ul
          className="min-w-0 divide-y divide-border border-y border-border"
          aria-label="Technicians"
        >
          {items.map((technician) => (
            <li
              key={technician.membershipId}
              className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 py-3"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">
                  {technician.name ?? technician.email ?? 'Technician'}
                </span>
                {technician.name && technician.email ? (
                  <span className="block truncate text-xs text-text-muted">{technician.email}</span>
                ) : null}
              </span>
              <Badge tone={technician.status === 'active' ? 'success' : 'neutral'}>
                {statusLabel(technician.status)}
              </Badge>
              <span className="text-xs whitespace-nowrap text-text-secondary">
                {technician.eligible ? 'Eligible for assignment' : 'Not eligible'}
              </span>
              <span className="text-xs whitespace-nowrap text-text-secondary">
                {technician.activeWorkOrders}{' '}
                {technician.activeWorkOrders === 1 ? 'active job' : 'active jobs'} ·{' '}
                {technician.inProgressWorkOrders} in progress
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
