import { useQuery } from '@tanstack/react-query';
import { ShieldAlert } from 'lucide-react';
import { z } from 'zod';
import { PERMISSIONS, auditLogResponseSchema, type AuditLogResponse } from '@fixflow/shared';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { fetchData } from '@/lib/api';
import { useSession } from '@/lib/session';

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function OrganizationAuditLogsPage() {
  const session = useSession();
  const currentOrgId = session.currentOrgId;
  const hasAuditPermission = session.hasPermission(PERMISSIONS.organizationAuditView);

  const auditQuery = useQuery({
    queryKey: ['org-audit', currentOrgId],
    queryFn: () =>
      fetchData('/api/v1/organization/audit?page=1&pageSize=50', z.array(auditLogResponseSchema), {
        organizationId: currentOrgId ?? undefined,
      }),
    enabled: Boolean(currentOrgId) && hasAuditPermission,
  });

  const logs: AuditLogResponse[] = auditQuery.data ?? [];

  if (!hasAuditPermission) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <h1 className="text-2xl font-semibold tracking-tight">Audit Logs</h1>
        <p className="text-sm text-text-secondary">
          You do not have permission to view the audit log.
        </p>
      </div>
    );
  }

  if (auditQuery.isPending) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <h1 className="text-2xl font-semibold tracking-tight">Audit Logs</h1>
        <p className="text-sm text-text-secondary">Loading audit events…</p>
      </div>
    );
  }

  if (auditQuery.isError) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <h1 className="text-2xl font-semibold tracking-tight">Audit Logs</h1>
        <p className="text-sm text-text-secondary">Could not load audit events. Please refresh.</p>
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Audit Logs</h1>
        <p className="mt-1 max-w-2xl text-sm text-text-secondary">
          Organization-level audit events for{' '}
          <span className="font-medium">{session.currentOrg?.name}</span>.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldAlert className="size-5" aria-hidden />
            Audit events
          </CardTitle>
          <CardDescription>
            {logs.length} event{logs.length !== 1 ? 's' : ''} recorded.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {logs.length === 0 ? (
            <p className="text-sm text-text-secondary">No audited activity yet.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-border">
              {logs.map((entry) => (
                <li
                  key={entry.id}
                  className="flex min-w-0 flex-wrap gap-x-3 gap-y-0.5 py-2 text-sm"
                >
                  <span className="font-mono text-xs text-text-muted">{entry.action}</span>
                  <span className="text-text-muted">{formatDate(entry.createdAt)}</span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
