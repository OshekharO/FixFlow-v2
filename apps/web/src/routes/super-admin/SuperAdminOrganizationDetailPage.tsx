import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, CircleAlert, RefreshCw, Users } from 'lucide-react';
import {
  type PlatformMembershipResponse,
  type PlatformOrganizationResponse,
} from '@fixflow/shared';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { PageHeader } from '@/components/PageHeader';
import { ApiClientError } from '@/lib/api';
import {
  deactivatePlatformMembership,
  getPlatformMembers,
  getPlatformOrganization,
  reactivatePlatformMembership,
  reactivatePlatformOrganization,
  suspendPlatformOrganization,
} from '@/lib/api';

function statusTone(status: string): BadgeTone {
  if (status === 'active') return 'success';
  if (status === 'suspended') return 'warning';
  return 'neutral';
}

function memberName(member: PlatformMembershipResponse): string {
  return member.name ?? member.email ?? 'Unknown member';
}

function formatDate(value: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleDateString();
}

export default function SuperAdminOrganizationDetailPage() {
  const { organizationId } = useParams<{ organizationId: string }>();
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyMembershipId, setBusyMembershipId] = useState<string | null>(null);
  const [busyOrganization, setBusyOrganization] = useState(false);

  const orgQuery = useQuery({
    queryKey: ['platform-organization', organizationId],
    enabled: Boolean(organizationId),
    queryFn: () => getPlatformOrganization(organizationId!),
  });

  const membersQuery = useQuery({
    queryKey: ['platform-members', organizationId],
    enabled: Boolean(organizationId),
    queryFn: () => getPlatformMembers(organizationId!),
  });

  const org: PlatformOrganizationResponse | undefined = orgQuery.data;
  const members: PlatformMembershipResponse[] = membersQuery.data?.members ?? [];

  const refresh = async () => {
    await Promise.all([orgQuery.refetch(), membersQuery.refetch()]);
  };

  const onSuspendOrganization = async () => {
    if (!org) return;
    setActionError(null);
    setNotice(null);
    setBusyOrganization(true);
    try {
      await suspendPlatformOrganization(org.id);
      setNotice(`${org.name} suspended.`);
      await refresh();
    } catch {
      setActionError(`Could not suspend ${org.name}. Please try again.`);
    } finally {
      setBusyOrganization(false);
    }
  };

  const onReactivateOrganization = async () => {
    if (!org) return;
    setActionError(null);
    setNotice(null);
    setBusyOrganization(true);
    try {
      await reactivatePlatformOrganization(org.id);
      setNotice(`${org.name} reactivated.`);
      await refresh();
    } catch {
      setActionError(`Could not reactivate ${org.name}. Please try again.`);
    } finally {
      setBusyOrganization(false);
    }
  };

  const onToggleMembership = async (member: PlatformMembershipResponse) => {
    if (!org) return;
    const action = member.status === 'suspended' ? 'reactivate' : 'deactivate';
    const label = member.status === 'suspended' ? 'Reactivate' : 'Deactivate';
    if (!window.confirm(`${label} ${memberName(member)}? This cannot be undone.`)) return;

    setActionError(null);
    setNotice(null);
    setBusyMembershipId(member.id);
    try {
      if (member.status === 'suspended') {
        await reactivatePlatformMembership(org.id, member.id);
        setNotice(`${memberName(member)} reactivated.`);
      } else {
        await deactivatePlatformMembership(org.id, member.id);
        setNotice(`${memberName(member)} deactivated.`);
      }
      await refresh();
    } catch (err) {
      setActionError(
        err instanceof ApiClientError
          ? err.message
          : `Could not ${action} ${memberName(member)}. Please try again.`,
      );
    } finally {
      setBusyMembershipId(null);
    }
  };

  if (!organizationId) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <PageHeader title="Organization" description="The organization identifier is missing." />
        <Card>
          <CardContent className="flex items-center gap-3 text-sm text-text-secondary">
            <CircleAlert className="size-4 text-destructive" aria-hidden />
            The organization could not be identified. Return to the organization list.
          </CardContent>
        </Card>
        <div>
          <Button type="button" variant="secondary" asChild>
            <Link to="/super-admin/organizations">Organizations</Link>
          </Button>
        </div>
      </div>
    );
  }

  if (orgQuery.isPending) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <PageHeader title="Organization" description="Loading organization..." />
        <Card>
          <CardContent className="text-sm text-text-secondary">Loading members...</CardContent>
        </Card>
      </div>
    );
  }

  if (orgQuery.isError) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <PageHeader title="Organization" description="The organization could not be loaded." />
        <Card>
          <CardContent className="flex flex-wrap items-center gap-3 text-sm text-text-secondary">
            <CircleAlert className="size-4 text-destructive" aria-hidden />
            Could not load this organization. Please refresh.
          </CardContent>
          <CardContent className="pt-0">
            <Button
              type="button"
              variant="secondary"
              onClick={() => void orgQuery.refetch()}
            >
              <RefreshCw className="size-4" aria-hidden />
              Refresh
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (!org) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <PageHeader title="Organization" description="The organization is unavailable." />
        <Card>
          <CardContent className="text-sm text-text-secondary">
            This organization is no longer available.
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <Link
          to="/super-admin/organizations"
          className="inline-flex items-center gap-2 text-sm text-text-secondary hover:text-text"
        >
          <ArrowLeft className="size-4" aria-hidden />
          Organizations
        </Link>
      </div>

      <PageHeader
        title={org.name}
        description={`${org.slug} · ${org.membershipCount} member${
          org.membershipCount !== 1 ? 's' : ''
        }`}
      >
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={statusTone(org.status)}>{org.status}</Badge>
          {org.status === 'active' ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={busyOrganization}
              onClick={() => void onSuspendOrganization()}
            >
              {busyOrganization ? 'Suspending...' : 'Suspend organization'}
            </Button>
          ) : (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busyOrganization}
              onClick={() => void onReactivateOrganization()}
            >
              {busyOrganization ? 'Reactivating...' : 'Reactivate organization'}
            </Button>
          )}
        </div>
      </PageHeader>

      {org.suspendedAt ? (
        <Card className="border-input bg-muted/50">
          <CardHeader>
            <CardTitle className="text-sm">Organization suspended</CardTitle>
            <CardDescription>
              Suspended on {formatDate(org.suspendedAt)}
              {org.suspensionReason ? ` · ${org.suspensionReason}` : ''}.
            </CardDescription>
          </CardHeader>
        </Card>
      ) : null}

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
            <CardTitle className="flex items-center gap-2 text-sm text-text-secondary">
              <CircleAlert className="size-4 text-destructive" aria-hidden />
              {actionError}
            </CardTitle>
          </CardHeader>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Users className="size-4" aria-hidden />
            Members
          </CardTitle>
          <CardDescription>
            {members.length} member{members.length !== 1 ? 's' : ''} in this organization.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {membersQuery.isPending ? (
            <p className="text-sm text-text-secondary">Loading members...</p>
          ) : membersQuery.isError ? (
            <div className="flex flex-wrap items-center gap-3">
              <p className="text-sm text-text-secondary">
                Could not load members. Please refresh.
              </p>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => void membersQuery.refetch()}
              >
                <RefreshCw className="size-4" aria-hidden />
                Refresh members
              </Button>
            </div>
          ) : members.length === 0 ? (
            <p className="text-sm text-text-secondary">No members found.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-border">
              {members.map((member) => (
                <li
                  key={member.id}
                  className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{memberName(member)}</p>
                    <p className="truncate text-xs text-text-secondary">
                      {member.email ?? 'No email available'}
                    </p>
                    <p className="mt-1 text-xs text-text-muted">
                      Role: {member.role} · Joined: {formatDate(member.joinedAt)}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={statusTone(member.status)}>{member.status}</Badge>
                    <Badge tone="neutral">{member.role}</Badge>
                    <Button
                      type="button"
                      variant={member.status === 'suspended' ? 'secondary' : 'ghost'}
                      size="sm"
                      disabled={busyMembershipId === member.id}
                      onClick={() => void onToggleMembership(member)}
                    >
                      {busyMembershipId === member.id
                        ? member.status === 'suspended'
                          ? 'Reactivating...'
                          : 'Deactivating...'
                        : member.status === 'suspended'
                          ? 'Reactivate'
                          : 'Deactivate'}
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