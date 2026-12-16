import { useQuery } from '@tanstack/react-query';
import { Database, HardDrive, Loader2, RefreshCw, Server } from 'lucide-react';
import type { ReactNode } from 'react';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { getHealth, getReady } from '@/lib/api';

function StatusCardShell({
  icon,
  title,
  description,
  badge,
  children,
  onRetry,
  retryLabel,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  badge: ReactNode;
  children?: ReactNode;
  onRetry?: () => void;
  retryLabel?: string;
}) {
  return (
    <Card className="min-w-0">
      <CardHeader>
        <div className="flex items-start justify-between gap-3">
          <CardTitle className="flex items-center gap-2">
            {icon}
            {title}
          </CardTitle>
          {badge}
        </div>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap items-center gap-3">
        {children}
        {onRetry ? (
          <Button variant="ghost" size="sm" onClick={onRetry} aria-label={retryLabel ?? 'Retry'}>
            <RefreshCw aria-hidden />
            Retry
          </Button>
        ) : null}
      </CardContent>
    </Card>
  );
}

function toneBadge(tone: BadgeTone, label: string): ReactNode {
  return <Badge tone={tone}>{label}</Badge>;
}

function checkedAt(date: Date | undefined): ReactNode {
  return date ? (
    <span className="text-xs text-text-muted tabular-nums">
      Checked {date.toLocaleTimeString()}
    </span>
  ) : null;
}

/** Live API connectivity via GET /api/v1/health. */
export function ApiStatusCard() {
  const query = useQuery({ queryKey: ['health'], queryFn: getHealth, retry: false });

  if (query.isPending) {
    return (
      <StatusCardShell
        icon={<Server className="size-5 text-primary" aria-hidden />}
        title="API connectivity"
        description="GET /api/v1/health"
        badge={toneBadge('neutral', 'Checking')}
      >
        <Loader2 className="size-4 animate-spin text-text-muted" aria-hidden />
      </StatusCardShell>
    );
  }

  if (query.isError) {
    return (
      <StatusCardShell
        icon={<Server className="size-5 text-primary" aria-hidden />}
        title="API connectivity"
        description="GET /api/v1/health"
        badge={toneBadge('danger', 'Unreachable')}
        onRetry={() => void query.refetch()}
        retryLabel="Retry API connectivity check"
      >
        <span className="text-sm text-danger">The API did not respond. Is the Worker running?</span>
      </StatusCardShell>
    );
  }

  return (
    <StatusCardShell
      icon={<Server className="size-5 text-primary" aria-hidden />}
      title="API connectivity"
      description="GET /api/v1/health"
      badge={toneBadge('success', 'Connected')}
      onRetry={() => void query.refetch()}
      retryLabel="Re-check API connectivity"
    >
      <span className="text-sm text-text-secondary tabular-nums">
        {query.data.service} v{query.data.version}
      </span>
      {checkedAt(query.dataUpdatedAt ? new Date(query.dataUpdatedAt) : undefined)}
    </StatusCardShell>
  );
}

/** Database readiness via GET /api/v1/ready (checks.database). */
export function DatabaseStatusCard() {
  const query = useQuery({ queryKey: ['ready'], queryFn: getReady, retry: false });

  if (query.isPending) {
    return (
      <StatusCardShell
        icon={<Database className="size-5 text-primary" aria-hidden />}
        title="Database"
        description="Neon PostgreSQL via GET /api/v1/ready"
        badge={toneBadge('neutral', 'Checking')}
      >
        <Loader2 className="size-4 animate-spin text-text-muted" aria-hidden />
      </StatusCardShell>
    );
  }

  if (query.isError) {
    return (
      <StatusCardShell
        icon={<Database className="size-5 text-primary" aria-hidden />}
        title="Database"
        description="Neon PostgreSQL via GET /api/v1/ready"
        badge={toneBadge('danger', 'Status unknown')}
        onRetry={() => void query.refetch()}
        retryLabel="Retry database readiness check"
      >
        <span className="text-sm text-danger">Readiness endpoint did not respond.</span>
      </StatusCardShell>
    );
  }

  const check = query.data.checks.database;
  const badge =
    check === 'ok'
      ? toneBadge('success', 'Connected')
      : check === 'not_configured'
        ? toneBadge('warning', 'Not configured')
        : toneBadge('danger', 'Unreachable');

  return (
    <StatusCardShell
      icon={<Database className="size-5 text-primary" aria-hidden />}
      title="Database"
      description="Neon PostgreSQL via GET /api/v1/ready"
      badge={badge}
      onRetry={() => void query.refetch()}
      retryLabel="Re-check database readiness"
    >
      <span className="text-sm text-text-secondary">
        {check === 'ok'
          ? 'SELECT 1 succeeded through Drizzle (neon-http).'
          : check === 'not_configured'
            ? 'DATABASE_URL is not set for the API Worker.'
            : 'The database probe failed. See API logs for detail.'}
      </span>
      {checkedAt(query.dataUpdatedAt ? new Date(query.dataUpdatedAt) : undefined)}
    </StatusCardShell>
  );
}

/** Object storage configuration via GET /api/v1/ready (checks.storage). */
export function StorageStatusCard() {
  const query = useQuery({ queryKey: ['ready'], queryFn: getReady, retry: false });

  if (query.isPending) {
    return (
      <StatusCardShell
        icon={<HardDrive className="size-5 text-primary" aria-hidden />}
        title="Object storage"
        description="Neon Object Storage (private bucket)"
        badge={toneBadge('neutral', 'Checking')}
      >
        <Loader2 className="size-4 animate-spin text-text-muted" aria-hidden />
      </StatusCardShell>
    );
  }

  if (query.isError) {
    return (
      <StatusCardShell
        icon={<HardDrive className="size-5 text-primary" aria-hidden />}
        title="Object storage"
        description="Neon Object Storage (private bucket)"
        badge={toneBadge('danger', 'Status unknown')}
        onRetry={() => void query.refetch()}
        retryLabel="Retry storage readiness check"
      >
        <span className="text-sm text-danger">Readiness endpoint did not respond.</span>
      </StatusCardShell>
    );
  }

  const configured = query.data.checks.storage === 'configured';
  return (
    <StatusCardShell
      icon={<HardDrive className="size-5 text-primary" aria-hidden />}
      title="Object storage"
      description="Neon Object Storage (private bucket)"
      badge={configured ? toneBadge('info', 'Configured') : toneBadge('neutral', 'Not configured')}
      onRetry={() => void query.refetch()}
      retryLabel="Re-check storage configuration"
    >
      <span className="text-sm text-text-secondary">
        {configured
          ? 'Credentials present on the API. Live transfer is verified by the spike script, not this probe.'
          : 'Storage env is incomplete on the API Worker; the memory adapter serves dev routes only.'}
      </span>
    </StatusCardShell>
  );
}
