import { Link } from 'react-router-dom';
import { ShieldAlert, type LucideIcon } from 'lucide-react';
import type { PermissionKey } from '@fixflow/shared';
import { EmptyState } from '@/components/EmptyState';
import { PageHeader } from '@/components/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useSession } from '@/lib/session';
import { ROUTES } from '@/lib/routes';

interface ComingSoonPageProps {
  title: string;
  description: string;
  phase: string;
  icon: LucideIcon;
  /** Permission required to view even this placeholder definition. */
  permission: PermissionKey;
}

/**
 * Honest not-yet-available page for future modules (Phase 3): no fake
 * CRUD, no simulated data. Direct URL access without the module
 * permission renders a permission-denied state instead (the backend
 * remains authoritative when the module ships).
 */
export function ComingSoonPage({
  title,
  description,
  phase,
  icon: Icon,
  permission,
}: ComingSoonPageProps) {
  const { hasPermission, isTenantLoading } = useSession();

  if (isTenantLoading) {
    return (
      <div className="flex flex-col gap-4" role="status" aria-label="Loading">
        <div className="h-8 w-56 animate-pulse rounded-md bg-surface-hover" />
        <div className="h-40 animate-pulse rounded-lg bg-surface-hover" />
      </div>
    );
  }

  if (!hasPermission(permission)) {
    return (
      <div className="flex flex-col gap-4">
        <PageHeader title={title} description={description} />
        <EmptyState
          icon={ShieldAlert}
          title="Access not available"
          description="Your current role does not include access to this area. If you believe this is wrong, ask an organization administrator."
        >
          <Button variant="secondary" asChild>
            <Link to={ROUTES.overview}>Back to Overview</Link>
          </Button>
        </EmptyState>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={title} description={description}>
        <Badge tone="info">{phase}</Badge>
      </PageHeader>
      <EmptyState
        icon={Icon}
        title={`${title} is not yet available`}
        description={`This module ships in ${phase} (see the development roadmap). Nothing is simulated here — when it lands, this page becomes the real ${title.toLowerCase()} workspace.`}
      >
        <Button variant="secondary" asChild>
          <Link to={ROUTES.overview}>Back to Overview</Link>
        </Button>
      </EmptyState>
    </div>
  );
}
