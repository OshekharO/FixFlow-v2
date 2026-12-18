import { useState, FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Mail, Clock, RefreshCw } from 'lucide-react';
import { PERMISSIONS } from '@fixflow/shared';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { createInvitation, getInvitations, revokeInvitation } from '@/lib/api';
import { useSession } from '@/lib/session';

function statusTone(status: string): BadgeTone {
  if (status === 'pending') return 'warning';
  if (status === 'used') return 'success';
  if (status === 'revoked') return 'neutral';
  return 'neutral';
}

export default function OrganizationInvitationsPage() {
  const session = useSession();
  const currentOrgId = session.currentOrgId;
  const hasInvitePermission = session.hasPermission(PERMISSIONS.organizationMembersInvite);

  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [newEmail, setNewEmail] = useState('');
  const [newRole, setNewRole] = useState('requester');

  const invitationsQuery = useQuery({
    queryKey: ['org-invitations', currentOrgId],
    queryFn: () => getInvitations(currentOrgId ?? '').then((res) => res.invitations),
    enabled: Boolean(currentOrgId) && hasInvitePermission,
  });

  const invitations = invitationsQuery.data ?? [];

  const onCreate = async (event: FormEvent) => {
    event.preventDefault();
    if (!currentOrgId) return;
    setActionError(null);
    setNotice(null);
    try {
      await createInvitation(currentOrgId, { email: newEmail, role: newRole });
      setNotice(`Invitation sent to ${newEmail}.`);
      setNewEmail('');
      await invitationsQuery.refetch();
    } catch {
      setActionError('Could not send invitation. It may already exist or have expired.');
    }
  };

  const onRevoke = async (id: string) => {
    setBusyId(id);
    setActionError(null);
    setNotice(null);
    try {
      await revokeInvitation(currentOrgId ?? '', id);
      setNotice('Invitation revoked.');
      await invitationsQuery.refetch();
    } catch {
      setActionError('Could not revoke invitation.');
    } finally {
      setBusyId(null);
    }
  };

  if (!hasInvitePermission) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <h1 className="text-2xl font-semibold tracking-tight">Invitations</h1>
        <p className="text-sm text-text-secondary">
          You do not have permission to manage invitations.
        </p>
      </div>
    );
  }

  if (invitationsQuery.isPending) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <h1 className="text-2xl font-semibold tracking-tight">Invitations</h1>
        <p className="text-sm text-text-secondary">Loading invitations…</p>
      </div>
    );
  }

  if (invitationsQuery.isError) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <h1 className="text-2xl font-semibold tracking-tight">Invitations</h1>
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              <RefreshCw className="size-4 text-destructive" aria-hidden />
              Could not load invitations
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center gap-3">
            <p className="text-sm text-text-secondary">
              The invitation list could not be loaded. Please try again.
            </p>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={invitationsQuery.isFetching}
              onClick={() => void invitationsQuery.refetch()}
            >
              <RefreshCw className="size-4" aria-hidden />
              Refresh
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Invitations</h1>
        <p className="mt-1 max-w-2xl text-sm text-text-secondary">
          Invite new members to <span className="font-medium">{session.currentOrg?.name}</span>.
          Invitations expire after 7 days.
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
            <Mail className="size-5" aria-hidden />
            Send invitation
          </CardTitle>
        </CardHeader>
        <CardContent>
          <form className="flex max-w-md flex-wrap gap-3 items-end" onSubmit={onCreate} noValidate>
            <div className="flex flex-col gap-2 min-w-[200px]">
              <label className="text-sm font-medium text-text-secondary block">Email address</label>
              <Input
                id="invite-email"
                type="email"
                value={newEmail}
                onChange={(event) => setNewEmail(event.target.value)}
                placeholder="name@example.com"
                required
              />
            </div>
            <div className="flex flex-col gap-2 min-w-[150px]">
              <label className="text-sm font-medium text-text-secondary block">Role</label>
              <Input
                id="invite-role"
                type="text"
                value={newRole}
                onChange={(event) => setNewRole(event.target.value)}
                placeholder="requester"
                required
              />
              <p className="text-xs text-text-muted">
                org_admin, facility_manager, technician, or requester
              </p>
            </div>
            <Button type="submit" className="self-end">
              Send invitation
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Clock className="size-5" aria-hidden />
            Pending invitations
          </CardTitle>
          <CardDescription>
            {invitations.length} invitation{invitations.length !== 1 ? 's' : ''}.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {invitations.length === 0 ? (
            <p className="text-sm text-text-secondary">No invitations yet.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-border">
              {invitations.map((inv) => (
                <li
                  key={inv.id}
                  className="flex min-w-0 flex-wrap items-center justify-between gap-3 py-3"
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium truncate">{inv.email}</p>
                    <p className="text-xs text-text-secondary truncate">
                      {inv.role} · Expires{' '}
                      {new Date(inv.expiresAt).toLocaleDateString(undefined, {
                        month: 'short',
                        day: 'numeric',
                        year: 'numeric',
                      })}
                    </p>
                  </div>
                  <Badge tone={statusTone(inv.status)}>{inv.status}</Badge>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={busyId === inv.id}
                    onClick={() => void onRevoke(inv.id)}
                  >
                    {busyId === inv.id ? 'Revoking…' : 'Revoke'}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
