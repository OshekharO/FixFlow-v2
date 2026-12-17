import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Users } from 'lucide-react';
import { z } from 'zod';
import { PERMISSIONS, membershipResponseSchema, type MembershipResponse } from '@fixflow/shared';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { fetchData, mutateData } from '@/lib/api';
import { useSession } from '@/lib/session';

function statusTone(status: string): BadgeTone {
  if (status === 'active') return 'success';
  if (status === 'suspended') return 'warning';
  return 'neutral';
}

export default function OrganizationMembersPage() {
  const session = useSession();
  const currentOrgId = session.currentOrgId;
  const user = session.user;
  const hasReadPermission = session.hasPermission(PERMISSIONS.organizationMembersRead);
  const hasDeactivatePermission = session.hasPermission(PERMISSIONS.organizationMembersDeactivate);

  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const membersQuery = useQuery({
    queryKey: ['org-members', currentOrgId],
    queryFn: () =>
      fetchData('/api/v1/organization/members', z.array(membershipResponseSchema), {
        organizationId: currentOrgId ?? undefined,
      }),
    enabled: Boolean(currentOrgId) && hasReadPermission,
  });

  const members: MembershipResponse[] = membersQuery.data ?? [];

  const onSetStatus = async (member: MembershipResponse, status: 'active' | 'suspended') => {
    if (!currentOrgId) return;
    setBusyId(member.id);
    setActionError(null);
    setNotice(null);
    try {
      await mutateData(
        `/api/v1/organization/members/${member.id}/${
          status === 'suspended' ? 'deactivate' : 'reactivate'
        }`,
        membershipResponseSchema,
        { method: 'POST', organizationId: currentOrgId },
      );
      setNotice(
        `${member.email ?? member.name ?? 'Member'} ${
          status === 'suspended' ? 'deactivated' : 'reactivated'
        }.`,
      );
      await membersQuery.refetch();
    } catch {
      setActionError(
        status === 'suspended'
          ? 'Could not deactivate that member.'
          : 'Could not reactivate that member.',
      );
    } finally {
      setBusyId(null);
    }
  };

  if (!hasReadPermission) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <h1 className="text-2xl font-semibold tracking-tight">Members</h1>
        <p className="text-sm text-text-secondary">
          You do not have permission to view the member list.
        </p>
      </div>
    );
  }

  if (membersQuery.isPending) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <h1 className="text-2xl font-semibold tracking-tight">Members</h1>
        <p className="text-sm text-text-secondary">Loading members…</p>
      </div>
    );
  }

  if (membersQuery.isError) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <h1 className="text-2xl font-semibold tracking-tight">Members</h1>
        <p className="text-sm text-text-secondary">Could not load members. Please refresh.</p>
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Members</h1>
        <p className="mt-1 max-w-2xl text-sm text-text-secondary">
          Manage membership status for{' '}
          <span className="font-medium">{session.currentOrg?.name}</span>.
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
            <CardTitle className="text-sm">{actionError}</CardTitle>
          </CardHeader>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Users className="size-5" aria-hidden />
            Members
          </CardTitle>
          <CardDescription>
            {members.length} member{members.length !== 1 ? 's' : ''}.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {members.length === 0 ? (
            <p className="text-sm text-text-secondary">No members yet.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-border">
              {members.map((member) => {
                const isSelf = member.userId === user?.id;
                const busy = busyId === member.id;
                return (
                  <li
                    key={member.id}
                    className="flex min-w-0 flex-wrap items-center justify-between gap-3 py-3"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium truncate">
                        {member.name ?? member.email ?? 'Member'}
                        {isSelf ? (
                          <span className="text-xs font-normal text-text-muted ml-2">(you)</span>
                        ) : null}
                      </p>
                      <p className="text-xs text-text-secondary truncate">
                        {member.email ?? ''} · {member.role.replace(/_/g, ' ')}
                      </p>
                    </div>
                    <Badge tone={statusTone(member.status)}>{member.status}</Badge>
                    {hasDeactivatePermission && !isSelf ? (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={busy}
                        onClick={() =>
                          void onSetStatus(
                            member,
                            member.status === 'active' ? 'suspended' : 'active',
                          )
                        }
                      >
                        {busy
                          ? 'Processing…'
                          : member.status === 'active'
                            ? 'Deactivate'
                            : 'Reactivate'}
                      </Button>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
