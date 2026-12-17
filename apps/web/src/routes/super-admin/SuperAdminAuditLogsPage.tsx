import { useQuery } from '@tanstack/react-query';
import { ShieldAlert } from 'lucide-react';
import { z } from 'zod';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { fetchData } from '@/lib/api';

interface PlatformAuditLog {
  id: string;
  organizationId: string | null;
  actorUserId: string | null;
  action: string;
  entityType: string | null;
  entityId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function SuperAdminAuditLogsPage() {
  const auditQuery = useQuery({
    queryKey: ['platform-audit-logs'],
    queryFn: () =>
      fetchData(
        '/api/v1/platform/audit-logs?page=1&pageSize=50',
        z.object({
          data: z.array(
            z.object({
              id: z.string(),
              organizationId: z.string().nullable(),
              actorUserId: z.string().nullable(),
              action: z.string(),
              entityType: z.string().nullable(),
              entityId: z.string().nullable(),
              metadata: z.record(z.string(), z.unknown()),
              createdAt: z.string(),
            }),
          ),
          meta: z.object({
            pagination: z.object({
              page: z.number(),
              pageSize: z.number(),
              totalItems: z.number(),
              totalPages: z.number(),
            }),
          }),
        }),
      ).then((res) => res.data),
  });

  const logs: PlatformAuditLog[] = auditQuery.data ?? [];

  if (auditQuery.isPending) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <h1 className="text-2xl font-semibold tracking-tight">Platform Audit Logs</h1>
        <p className="text-sm text-text-secondary">Loading audit events…</p>
      </div>
    );
  }

  if (auditQuery.isError) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <h1 className="text-2xl font-semibold tracking-tight">Platform Audit Logs</h1>
        <p className="text-sm text-text-secondary">Could not load audit events. Please refresh.</p>
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Platform Audit Logs</h1>
        <p className="mt-1 max-w-2xl text-sm text-text-secondary">
          Platform-level audit events across all organizations.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldAlert className="size-5" aria-hidden />
            Platform audit events
          </CardTitle>
          <CardDescription>
            {logs.length} event{logs.length !== 1 ? 's' : ''} recorded.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {logs.length === 0 ? (
            <p className="text-sm text-text-secondary">No audited platform activity yet.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-border">
              {logs.map((entry) => (
                <li
                  key={entry.id}
                  className="flex min-w-0 flex-wrap gap-x-3 gap-y-0.5 py-2 text-sm"
                >
                  <span className="font-mono text-xs text-text-muted">{entry.action}</span>
                  <span className="text-text-muted">{formatDate(entry.createdAt)}</span>
                  {entry.entityType && (
                    <span className="text-xs text-text-secondary">
                      {entry.entityType}#{entry.entityId ?? '—'}
                    </span>
                  )}
                  {entry.organizationId && (
                    <span className="text-xs text-text-secondary">org:{entry.organizationId}</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
