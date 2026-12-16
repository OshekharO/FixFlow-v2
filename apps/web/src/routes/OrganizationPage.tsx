import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2 } from 'lucide-react';
import { z } from 'zod';
import {
  ORGANIZATION_ROLES,
  PERMISSIONS,
  auditLogResponseSchema,
  canGrantRole,
  memberMutationResponseSchema,
  membershipResponseSchema,
  updateMemberRoleRequestSchema,
  updateOrganizationResponseSchema,
  type MembershipResponse,
  type OrganizationRole,
  type PermissionKey,
} from '@fixflow/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, selectClassName } from '@/components/ui/input';
import { CreateOrganizationForm } from '@/components/CreateOrganizationForm';
import { fetchData, mutateData } from '@/lib/api';
import { useSession } from '@/lib/session';
import { cn } from '@/lib/utils';
import { Field, FormError } from '@/routes/auth/AuthLayout';

const ROLE_LABELS: Record<OrganizationRole, string> = {
  org_admin: 'Organization admin',
  facility_manager: 'Facility manager',
  technician: 'Technician',
  requester: 'Requester',
};

const renameSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Organization name must be at least 2 characters')
    .max(120, 'Organization name must be at most 120 characters'),
});

type RenameValues = z.infer<typeof renameSchema>;

function statusTone(status: string): 'success' | 'warning' | 'info' | 'neutral' {
  if (status === 'active') return 'success';
  if (status === 'suspended') return 'warning';
  if (status === 'invited') return 'info';
  return 'neutral';
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export default function OrganizationPage() {
  const session = useSession();
  const queryClient = useQueryClient();
  const { user, organizations, currentOrg, currentOrgId, tenant, hasPermission, isSuperAdmin } =
    session;

  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyMembershipId, setBusyMembershipId] = useState<string | null>(null);
  const [confirmingDeactivateId, setConfirmingDeactivateId] = useState<string | null>(null);

  const canReadMembers = hasPermission(PERMISSIONS.organizationMembersRead);
  const canAudit = hasPermission(PERMISSIONS.organizationAuditView);

  const membersQuery = useQuery({
    queryKey: ['members', currentOrgId],
    queryFn: () =>
      fetchData('/api/v1/organization/members', z.array(membershipResponseSchema), {
        organizationId: currentOrgId ?? undefined,
      }),
    enabled: Boolean(currentOrgId) && canReadMembers,
  });

  const auditQuery = useQuery({
    queryKey: ['audit', currentOrgId],
    queryFn: () =>
      fetchData('/api/v1/organization/audit?page=1&pageSize=20', z.array(auditLogResponseSchema), {
        organizationId: currentOrgId ?? undefined,
      }),
    enabled: Boolean(currentOrgId) && canAudit,
  });

  const renameForm = useForm<RenameValues>({ resolver: zodResolver(renameSchema) });
  useEffect(() => {
    if (tenant) renameForm.setValue('name', tenant.organization.name);
  }, [tenant, renameForm]);

  const invalidateTenant = async () => {
    await queryClient.invalidateQueries({ queryKey: ['tenant', currentOrgId] });
    await queryClient.invalidateQueries({ queryKey: ['members', currentOrgId] });
    await queryClient.invalidateQueries({ queryKey: ['audit', currentOrgId] });
    await queryClient.invalidateQueries({ queryKey: ['me'] });
  };

  const onRename = async (values: RenameValues) => {
    if (!currentOrgId) return;
    setActionError(null);
    setNotice(null);
    try {
      await mutateData('/api/v1/organization', updateOrganizationResponseSchema, {
        method: 'PATCH',
        body: { name: values.name },
        organizationId: currentOrgId,
      });
      await invalidateTenant();
      setNotice('Organization name updated.');
    } catch {
      setActionError('Could not update the organization name. Please try again.');
    }
  };

  const onRoleChange = async (member: MembershipResponse, role: OrganizationRole) => {
    if (!currentOrgId) return;
    setActionError(null);
    setNotice(null);
    setBusyMembershipId(member.id);
    try {
      await mutateData(
        `/api/v1/organization/members/${member.id}/role`,
        memberMutationResponseSchema,
        {
          method: 'PATCH',
          body: updateMemberRoleRequestSchema.parse({ role }),
          organizationId: currentOrgId,
        },
      );
      await invalidateTenant();
      setNotice(`Role updated for ${member.email ?? member.name ?? 'member'}.`);
    } catch {
      setActionError(
        'Could not update that role. The last organization admin cannot be demoted, and you can only grant roles within your own permissions.',
      );
      await queryClient.invalidateQueries({ queryKey: ['members', currentOrgId] });
    } finally {
      setBusyMembershipId(null);
    }
  };

  const onSetStatus = async (member: MembershipResponse, status: 'active' | 'suspended') => {
    if (!currentOrgId) return;
    setActionError(null);
    setNotice(null);
    setBusyMembershipId(member.id);
    setConfirmingDeactivateId(null);
    try {
      await mutateData(
        `/api/v1/organization/members/${member.id}/${status === 'suspended' ? 'deactivate' : 'reactivate'}`,
        memberMutationResponseSchema,
        { method: 'POST', organizationId: currentOrgId },
      );
      await invalidateTenant();
      setNotice(
        status === 'suspended'
          ? `${member.email ?? member.name ?? 'Member'} deactivated.`
          : `${member.email ?? member.name ?? 'Member'} reactivated.`,
      );
    } catch {
      setActionError(
        status === 'suspended'
          ? 'Could not deactivate that member. The last organization admin cannot be deactivated.'
          : 'Could not reactivate that member. Please try again.',
      );
      await queryClient.invalidateQueries({ queryKey: ['members', currentOrgId] });
    } finally {
      setBusyMembershipId(null);
    }
  };

  if (organizations.length === 0) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Your organization</h1>
          <p className="mt-1 max-w-2xl text-sm text-text-secondary">
            You are not a member of any organization yet. Create one to start managing maintenance
            for your facility — you become its organization admin.
          </p>
        </div>
        <Card className="max-w-xl">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Building2 className="size-5 text-primary" aria-hidden />
              Create your organization
            </CardTitle>
            <CardDescription>
              Members are added in a later phase. Your teammates can register and be given roles
              from the member list once they exist.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <CreateOrganizationForm />
          </CardContent>
        </Card>
      </div>
    );
  }

  const organization = tenant?.organization ?? null;
  const canManageSettings = hasPermission(PERMISSIONS.organizationSettingsManage);
  const canUpdateRole = hasPermission(PERMISSIONS.organizationMembersUpdateRole);
  const canDeactivate = hasPermission(PERMISSIONS.organizationMembersDeactivate);
  const actorPermissions = (tenant?.permissions ?? []) as PermissionKey[];

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Organization</h1>
        <p className="mt-1 max-w-2xl text-sm text-text-secondary">
          Settings and membership for{' '}
          <span className="font-medium text-foreground">{currentOrg?.name}</span>.
        </p>
      </div>

      {tenant?.superAdminView ? (
        <FormError
          tone="info"
          message="Platform Super Admin view: you are browsing this organization without a membership. Actions are audited."
        />
      ) : null}
      {notice ? <FormError tone="success" message={notice} /> : null}
      {actionError ? <FormError message={actionError} /> : null}

      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2">
            <Building2 className="size-5 text-primary" aria-hidden />
            {organization?.name ?? currentOrg?.name}
            {organization ? (
              <Badge tone={statusTone(organization.status)}>{organization.status}</Badge>
            ) : null}
          </CardTitle>
          <CardDescription>
            {organization
              ? `Slug ${organization.slug} · Member since ${formatDate(organization.createdAt)} · Your role: ${ROLE_LABELS[currentOrg?.role ?? 'requester']}`
              : 'Loading organization details…'}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {canManageSettings && organization ? (
            <form
              className="flex max-w-md flex-col gap-3"
              onSubmit={renameForm.handleSubmit(onRename)}
              noValidate
            >
              <Field
                label="Organization name"
                htmlFor="org-name"
                error={renameForm.formState.errors.name?.message}
              >
                <Input
                  id="org-name"
                  type="text"
                  autoComplete="organization"
                  aria-invalid={Boolean(renameForm.formState.errors.name)}
                  {...renameForm.register('name')}
                />
              </Field>
              <Button
                type="submit"
                disabled={renameForm.formState.isSubmitting}
                className="self-start"
              >
                {renameForm.formState.isSubmitting ? 'Saving…' : 'Save name'}
              </Button>
            </form>
          ) : (
            <p className="text-sm text-text-secondary">
              You do not have permission to change organization settings.
            </p>
          )}
        </CardContent>
      </Card>

      <section aria-label="Members" className="min-w-0">
        <Card>
          <CardHeader>
            <CardTitle>Members</CardTitle>
            <CardDescription>
              Roles can only be granted within the permissions you hold. Inviting members by email
              arrives with the Phase 7 mailer.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {!canReadMembers ? (
              <p className="text-sm text-text-secondary">
                You do not have permission to view the member list.
              </p>
            ) : membersQuery.isPending ? (
              <p role="status" className="text-sm text-text-secondary">
                Loading members…
              </p>
            ) : membersQuery.isError ? (
              <FormError message="Could not load members. Please refresh the page." />
            ) : (
              <ul className="flex flex-col divide-y divide-border">
                {(membersQuery.data ?? []).map((member) => {
                  const isSelf = member.userId === user?.id;
                  const busy = busyMembershipId === member.id;
                  const confirming = confirmingDeactivateId === member.id;
                  return (
                    <li key={member.id} className="flex min-w-0 flex-wrap items-center gap-3 py-3">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">
                          {member.name ?? member.email ?? 'Member'}{' '}
                          {isSelf ? (
                            <span className="text-xs font-normal text-text-muted">(you)</span>
                          ) : null}
                        </p>
                        <p className="truncate text-xs text-text-secondary">
                          {member.email ?? ''} · Joined{' '}
                          {member.joinedAt ? formatDate(member.joinedAt) : '—'}
                        </p>
                      </div>
                      <Badge tone={statusTone(member.status)}>{member.status}</Badge>
                      {canUpdateRole && !isSelf ? (
                        <label className="flex items-center gap-2 text-sm">
                          <span className="sr-only">Role for {member.email ?? 'member'}</span>
                          <select
                            aria-label={`Role for ${member.email ?? member.name ?? 'member'}`}
                            className={cn(selectClassName, 'h-9 w-auto')}
                            value={member.role}
                            disabled={busy}
                            onChange={(event) => {
                              void onRoleChange(member, event.target.value as OrganizationRole);
                            }}
                          >
                            {ORGANIZATION_ROLES.map((role) => {
                              const grantable = canGrantRole(actorPermissions, role, isSuperAdmin);
                              return (
                                <option key={role} value={role} disabled={!grantable}>
                                  {ROLE_LABELS[role]}
                                </option>
                              );
                            })}
                          </select>
                        </label>
                      ) : (
                        <span className="text-sm text-text-secondary">
                          {ROLE_LABELS[member.role]}
                        </span>
                      )}
                      {canDeactivate && !isSelf ? (
                        member.status === 'active' ? (
                          confirming ? (
                            <span className="flex items-center gap-2">
                              <Button
                                type="button"
                                variant="danger"
                                size="sm"
                                disabled={busy}
                                onClick={() => void onSetStatus(member, 'suspended')}
                              >
                                Confirm deactivate
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                disabled={busy}
                                onClick={() => setConfirmingDeactivateId(null)}
                              >
                                Cancel
                              </Button>
                            </span>
                          ) : (
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              disabled={busy}
                              onClick={() => setConfirmingDeactivateId(member.id)}
                            >
                              Deactivate
                            </Button>
                          )
                        ) : (
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            disabled={busy}
                            onClick={() => void onSetStatus(member, 'active')}
                          >
                            Reactivate
                          </Button>
                        )
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>
      </section>

      {canAudit ? (
        <section aria-label="Audit log" className="min-w-0">
          <Card>
            <CardHeader>
              <CardTitle>Audit log</CardTitle>
              <CardDescription>Most recent organization activity.</CardDescription>
            </CardHeader>
            <CardContent>
              {auditQuery.isPending ? (
                <p role="status" className="text-sm text-text-secondary">
                  Loading audit log…
                </p>
              ) : auditQuery.isError ? (
                <FormError message="Could not load the audit log." />
              ) : (auditQuery.data ?? []).length === 0 ? (
                <p className="text-sm text-text-secondary">No audited activity yet.</p>
              ) : (
                <ul className="flex flex-col gap-1 text-sm">
                  {(auditQuery.data ?? []).map((entry) => (
                    <li key={entry.id} className="flex min-w-0 flex-wrap gap-x-3 gap-y-0.5 py-1">
                      <span className="font-mono text-xs">{entry.action}</span>
                      <span className="text-text-muted">{formatDate(entry.createdAt)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </section>
      ) : null}

      <Card className="max-w-xl">
        <CardHeader>
          <CardTitle>Create another organization</CardTitle>
          <CardDescription>
            Useful for managing multiple properties. You become admin of the new organization and it
            becomes active.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <CreateOrganizationForm />
        </CardContent>
      </Card>
    </div>
  );
}
