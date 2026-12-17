import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight } from 'lucide-react';
import { type PlatformOrganizationResponse } from '@fixflow/shared';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  getPlatformOrganizations,
  reactivatePlatformOrganization,
  suspendPlatformOrganization,
} from '@/lib/api';

function statusTone(status: string): BadgeTone {
  if (status === 'active') return 'success';
  if (status === 'suspended') return 'warning';
  return 'neutral';
}

export default function SuperAdminOrganizationsPage() {
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyOrgId, setBusyOrgId] = useState<string | null>(null);

  const orgsQuery = useQuery({
    queryKey: ['platform-organizations'],
    queryFn: () => getPlatformOrganizations().then((res) => res.organizations),
  });

  const orgs: PlatformOrganizationResponse[] = orgsQuery.data ?? [];

  const onSuspend = async (org: PlatformOrganizationResponse) => {
    setActionError(null);
    setNotice(null);
    setBusyOrgId(org.id);
    try {
      await suspendPlatformOrganization(org.id);
      setNotice(`${org.name} suspended.`);
      await orgsQuery.refetch();
    } catch {
      setActionError(`Could not suspend ${org.name}. Please try again.`);
    } finally {
      setBusyOrgId(null);
    }
  };

  const onReactivate = async (org: PlatformOrganizationResponse) => {
    setActionError(null);
    setNotice(null);
    setBusyOrgId(org.id);
    try {
      await reactivatePlatformOrganization(org.id);
      setNotice(`${org.name} reactivated.`);
      await orgsQuery.refetch();
    } catch {
      setActionError(`Could not reactivate ${org.name}. Please try again.`);
    } finally {
      setBusyOrgId(null);
    }
  };

  if (orgsQuery.isPending) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <h1 className="text-2xl font-semibold tracking-tight">Organizations</h1>
        <p className="text-sm text-text-secondary">Loading organizations…</p>
      </div>
    );
  }

  if (orgsQuery.isError) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <h1 className="text-2xl font-semibold tracking-tight">Organizations</h1>
        <p className="text-sm text-text-secondary">Could not load organizations. Please refresh.</p>
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Organizations</h1>
        <p className="mt-1 max-w-2xl text-sm text-text-secondary">
          Suspend or reactivate organizations across the platform. Suspended organizations cannot
          sign in or create work until reactivated.
        </p>
      </div>

      {notice ? (
        <Card className="border-border bg-muted/50">
          <CardHeader>
            <CardTitle className="text-sm">{notice}</CardTitle>
          </CardHeader>
        </Card>
      ) : null}
      {actionError ? (
        <Card className="border-input bg-destructive/10">
          <CardHeader>
            <CardTitle className="text-sm text-text-secondary">{actionError}</CardTitle>
          </CardHeader>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>All organizations</CardTitle>
          <CardDescription>
            {orgs.length} organization{orgs.length !== 1 ? 's' : ''} across the platform.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {orgs.length === 0 ? (
            <p className="text-sm text-text-secondary">No organizations found.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-border">
              {orgs.map((org) => (
                <li
                  key={org.id}
                  className={`flex min-w-0 flex-wrap items-center justify-between gap-3 py-4 ${
                    org.status === 'suspended' ? 'bg-muted/30' : ''
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium truncate">
                      {org.name}
                      <span className="text-xs font-normal text-text-muted ml-2">({org.slug})</span>
                    </p>
                    <p className="text-xs text-text-secondary truncate">
                      {org.membershipCount} member{org.membershipCount !== 1 ? 's' : ''}
                      {org.suspendedAt
                        ? ` · Suspended ${new Date(org.suspendedAt).toLocaleDateString()}`
                        : ''}
                    </p>
                  </div>
                  <Badge tone={statusTone(org.status)}>{org.status}</Badge>
                  <div className="flex items-center gap-2">
                    {org.status === 'active' ? (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={busyOrgId === org.id}
                        onClick={() => void onSuspend(org)}
                      >
                        {busyOrgId === org.id ? 'Suspending…' : 'Suspend'}
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={busyOrgId === org.id}
                        onClick={() => void onReactivate(org)}
                      >
                        {busyOrgId === org.id ? 'Reactivating…' : 'Reactivate'}
                      </Button>
                    )}
                    <Button type="button" variant="ghost" size="sm" asChild>
                      <a href={`/super-admin/organizations/${org.id}`}>
                        <ArrowRight className="size-4" aria-hidden />
                      </a>
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
