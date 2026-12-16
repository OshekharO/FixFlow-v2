import { ClipboardList } from 'lucide-react';
import { ApiStatusCard, DatabaseStatusCard, StorageStatusCard } from '@/components/SystemStatus';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

const TOKEN_DEMOS = [
  { label: 'Primary', swatch: 'bg-primary', text: 'text-primary-foreground' },
  { label: 'Surface', swatch: 'bg-surface border border-border', text: 'text-foreground' },
  { label: 'Success', swatch: 'bg-success-bg', text: 'text-success' },
  { label: 'Warning', swatch: 'bg-warning-bg', text: 'text-warning' },
] as const;

/**
 * Phase 1 verification page: proves web ↔ API ↔ database ↔ storage wiring
 * with live probe results. No operational data is fabricated here.
 */
export default function HomePage() {
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold tracking-tight">Welcome to FixFlow</h1>
        <p className="mt-1 max-w-2xl text-sm text-text-secondary">
          A maintenance request management platform for facility teams. This Phase 1 shell verifies
          the technical foundation — frontend, API, database, and file storage — before business
          modules land in later phases.
        </p>
      </div>

      <section aria-label="System status" className="flex min-w-0 flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-lg font-semibold">System status</h2>
          <Badge tone="info">Infrastructure verification</Badge>
        </div>
        <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          <ApiStatusCard />
          <DatabaseStatusCard />
          <StorageStatusCard />
        </div>
      </section>

      <section aria-label="Maintenance requests" className="min-w-0">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ClipboardList className="size-5 text-primary" aria-hidden />
              Maintenance requests
            </CardTitle>
            <CardDescription>
              Request intake, triage, and verification workflows are implemented in Phase 4.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col items-start gap-3">
            <p className="text-sm text-text-secondary">
              No maintenance requests exist yet. When the requests module ships, this area becomes
              the live queue — nothing is simulated here.
            </p>
            <Button variant="secondary" disabled title="Available in Phase 4">
              Create request — Phase 4
            </Button>
          </CardContent>
        </Card>
      </section>

      <section
        aria-label="Responsive layout and theme tokens"
        className="flex min-w-0 flex-col gap-4"
      >
        <h2 className="text-lg font-semibold">Layout &amp; theme tokens</h2>
        <p className="max-w-2xl text-sm text-text-secondary">
          One column on phones, two on small tablets, four on wide screens. Toggle the theme (top
          right) to preview the dark token set — every surface below flips without code changes.
        </p>
        <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {TOKEN_DEMOS.map((token) => (
            <div
              key={token.label}
              className={`flex h-16 min-w-0 items-end rounded-lg p-3 ${token.swatch} ${token.text}`}
            >
              <span className="text-xs font-medium">{token.label}</span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
