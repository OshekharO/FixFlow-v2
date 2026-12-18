import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight,
  Building2,
  CalendarDays,
  CircleAlert,
  ClipboardList,
  Hammer,
  History,
  TriangleAlert,
  Users,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { PERMISSIONS, dashboardOverviewResponseSchema } from '@fixflow/shared';
import { CreateOrganizationForm } from '@/components/CreateOrganizationForm';
import { EmptyState } from '@/components/EmptyState';
import { PageHeader } from '@/components/PageHeader';
import { ApiStatusCard, DatabaseStatusCard, StorageStatusCard } from '@/components/SystemStatus';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { fetchData, getPlatformOrganizations } from '@/lib/api';
import { NAV_SECTIONS, roleLabel } from '@/lib/navigation';
import { ROUTES } from '@/lib/routes';
import { useSession } from '@/lib/session';

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function humanizeAction(action: string): string {
  const words = action.replace(/[._]/g, ' ').trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : action;
}

function DashboardSkeleton() {
  return (
    <div className="flex flex-col gap-4" role="status" aria-label="Loading overview">
      <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-3">
        {[0, 1, 2].map((index) => (
          <div key={index} className="h-28 animate-pulse rounded-lg bg-surface-hover" />
        ))}
      </div>
      <div className="h-40 animate-pulse rounded-lg bg-surface-hover" />
    </div>
  );
}

function RequestCountCard({ label, value, hint }: { label: string; value: number; hint: string }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <ClipboardList className="size-4 text-primary" aria-hidden />
          {label}
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-1">
        <p className="text-lg font-semibold">{value}</p>
        <p className="text-sm text-text-muted">{hint}</p>
      </CardContent>
    </Card>
  );
}

function WorkOrderCountCard({
  label,
  value,
  hint,
}: {
  label: string;
  value: number;
  hint: string;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Hammer className="size-4 text-primary" aria-hidden />
          {label}
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-1">
        <p className="text-lg font-semibold">{value}</p>
        <p className="text-sm text-text-muted">{hint}</p>
      </CardContent>
    </Card>
  );
}

function SlaMetricsCard({
  label,
  value,
  hint,
  Icon,
  tone,
}: {
  label: string;
  value: number;
  hint: string;
  Icon: React.ComponentType<{ className?: string }>;
  tone: 'info' | 'warning' | 'danger' | 'success';
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Icon className={`size-4 text-${tone}`} aria-hidden />
          {label}
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-1">
        <p className="text-lg font-semibold">{value}</p>
        <p className="text-sm text-text-muted">{hint}</p>
      </CardContent>
    </Card>
  );
}

function NotificationMetricsCard({
  label,
  value,
  hint,
}: {
  label: string;
  value: number;
  hint: string;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <ClipboardList className="size-4 text-primary" aria-hidden />
          {label}
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-1">
        <p className="text-lg font-semibold">{value}</p>
        <p className="text-sm text-text-muted">{hint}</p>
      </CardContent>
    </Card>
  );
}

function ServiceStatus() {
  return (
    <section aria-label="Service status" className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-semibold">Service status</h2>
        <Badge tone="info">Infrastructure verification</Badge>
      </div>
      <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <ApiStatusCard />
        <DatabaseStatusCard />
        <StorageStatusCard />
      </div>
    </section>
  );
}

/**
 * Dashboard overview. Every number shown comes from persisted records
 * via GET /dashboard/overview (organization, memberships, audit log,
 * visible maintenance-request counts, and visible work-order counts).
 * Slices the caller's
 * permissions do not cover render as unavailable rather than as a
 * misleading zero. Modules that have not shipped show no data.
 */
export default function HomePage() {
  const { user, organizations, currentOrg, currentOrgId, tenant, isSuperAdmin, hasPermission } =
    useSession();

  const overviewQuery = useQuery({
    queryKey: ['dashboard', currentOrgId],
    queryFn: () =>
      fetchData('/api/v1/dashboard/overview', dashboardOverviewResponseSchema, {
        organizationId: currentOrgId ?? undefined,
      }),
    enabled: Boolean(currentOrgId),
  });

  const hasNoOrganization = organizations.length === 0;
  const platformOrgsQuery = useQuery({
    queryKey: ['platform-organizations-overview'],
    queryFn: () => getPlatformOrganizations().then((res) => res.organizations),
    enabled: isSuperAdmin && hasNoOrganization,
  });
  const platformOrgs = platformOrgsQuery.data ?? [];
  const overview = overviewQuery.data ?? null;
  const upcoming = NAV_SECTIONS.flatMap((section) =>
    section.items.map((item) => ({ section, item })),
  )
    .filter(
      ({ section, item }) =>
        // Platform pages are live, so they are navigation targets rather
        // than roadmap entries.
        section.heading !== 'Platform' &&
        Boolean(item.phase) &&
        item.anyOf.some((perm) => hasPermission(perm)),
    )
    .map(({ item }) => item);
  const canManageOrganization =
    hasPermission(PERMISSIONS.organizationSettingsManage) ||
    hasPermission(PERMISSIONS.organizationMembersRead);

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title="Overview"
        description={
          currentOrg
            ? `${currentOrg.name} · ${roleLabel(currentOrg.role)} workspace. Everything below is live, persisted organization data.`
            : 'Your FixFlow workspace at a glance.'
        }
      >
        {tenant?.superAdminView ? <Badge tone="warning">Platform view</Badge> : null}
        {isSuperAdmin && !tenant?.superAdminView ? <Badge tone="info">Super Admin</Badge> : null}
      </PageHeader>

      {hasNoOrganization ? (
        isSuperAdmin ? (
          <Card>
            <CardHeader>
              <CardTitle>Super Admin — platform workspace</CardTitle>
              <CardDescription>
                You are signed in as a platform Super Admin but are not a member of any
                organization. Platform oversight is separate from tenant data: the platform
                dashboard aggregates every organization, while organization data is only visible
                after selecting one.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <dl className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="rounded-lg border border-border p-4">
                  <dt className="text-xs font-medium uppercase tracking-wide text-text-muted">
                    Role
                  </dt>
                  <dd className="mt-1 text-sm font-semibold">Super Admin</dd>
                </div>
                <div className="rounded-lg border border-border p-4">
                  <dt className="text-xs font-medium uppercase tracking-wide text-text-muted">
                    Organization memberships
                  </dt>
                  <dd className="mt-1 text-sm font-semibold">{organizations.length}</dd>
                </div>
                <div className="rounded-lg border border-border p-4">
                  <dt className="text-xs font-medium uppercase tracking-wide text-text-muted">
                    Selected organization
                  </dt>
                  <dd className="mt-1 text-sm font-semibold">None</dd>
                </div>
              </dl>

              {platformOrgsQuery.isPending ? (
                <p className="text-sm text-text-muted" role="status">
                  Loading organizations…
                </p>
              ) : platformOrgsQuery.isError ? (
                <p className="text-sm text-text-secondary">
                  Could not load platform organizations. Refresh to try again.
                </p>
              ) : (
                <ul className="flex flex-col divide-y divide-border border-y border-border">
                  {platformOrgs.length === 0 ? (
                    <li className="py-3 text-sm text-text-secondary">
                      No organizations exist yet.
                    </li>
                  ) : (
                    platformOrgs.slice(0, 5).map((org) => (
                      <li
                        key={org.id}
                        className="flex min-w-0 items-center justify-between gap-3 py-2.5"
                      >
                        <span className="min-w-0 truncate text-sm font-medium">{org.name}</span>
                        <Badge
                          tone={
                            org.status === 'active'
                              ? 'success'
                              : org.status === 'suspended'
                                ? 'warning'
                                : 'neutral'
                          }
                        >
                          {org.status}
                        </Badge>
                      </li>
                    ))
                  )}
                </ul>
              )}

              <div className="flex flex-wrap gap-2">
                <Link to={ROUTES.superAdmin}>
                  <Button>Open platform dashboard</Button>
                </Link>
                <Link to={ROUTES.superAdminOrganizations}>
                  <Button variant="secondary">Manage organizations</Button>
                </Link>
              </div>

              <details className="rounded-lg border border-border p-4">
                <summary className="cursor-pointer text-sm font-medium">
                  Create an organization
                </summary>
                <div className="mt-3">
                  <CreateOrganizationForm />
                </div>
              </details>
            </CardContent>
          </Card>
        ) : (
          <Card>
            <CardHeader>
              <CardTitle>Create your organization</CardTitle>
              <CardDescription>
                You are not a member of any organization yet. Create one to start — you become
                its organization admin. Or open the Organization page for the same form.
              </CardDescription>
            </CardHeader>
            <CardContent className="max-w-md">
              <CreateOrganizationForm />
            </CardContent>
          </Card>
        )
      ) : overviewQuery.isPending ? (
        <DashboardSkeleton />
      ) : overviewQuery.isError || !overview ? (
        <EmptyState
          icon={CircleAlert}
          title="Overview unavailable"
          description="We could not load your organization overview. Your session is still valid — please retry."
        >
          <Button type="button" variant="secondary" onClick={() => void overviewQuery.refetch()}>
            Retry
          </Button>
        </EmptyState>
      ) : (
        <>
          {tenant?.superAdminView ? (
            <p className="max-w-2xl text-sm text-text-secondary">
              You are viewing <strong>{overview.organization.name}</strong> with platform Super
              Admin access. This is not an organization membership — organization-level actions you
              take here are audited as platform access.
            </p>
          ) : null}

          <section aria-label="Organization summary" className="min-w-0">
            <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-3">
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-base">
                    <Building2 className="size-4 text-primary" aria-hidden />
                    Organization
                  </CardTitle>
                </CardHeader>
                <CardContent className="flex flex-col gap-1">
                  <p className="truncate text-lg font-semibold">{overview.organization.name}</p>
                  <p className="text-sm text-text-secondary">
                    {overview.organization.slug} · {overview.organization.status}
                  </p>
                  <p className="text-sm text-text-muted">
                    Created {formatDate(overview.organization.createdAt)}
                  </p>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-base">
                    <Users className="size-4 text-primary" aria-hidden />
                    Members
                  </CardTitle>
                </CardHeader>
                <CardContent className="flex flex-col gap-1">
                  {overview.memberCount !== null ? (
                    <>
                      <p className="text-lg font-semibold">
                        {overview.memberCount}{' '}
                        <span className="text-sm font-normal text-text-secondary">
                          {overview.memberCount === 1 ? 'member' : 'members'}
                        </span>
                      </p>
                      <p className="text-sm text-text-muted">Persisted membership records</p>
                    </>
                  ) : (
                    <>
                      <p className="text-lg font-semibold">Unavailable</p>
                      <p className="text-sm text-text-muted">
                        Member counts are not visible with your current permissions.
                      </p>
                    </>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-base">
                    <CalendarDays className="size-4 text-primary" aria-hidden />
                    Your role
                  </CardTitle>
                </CardHeader>
                <CardContent className="flex flex-col gap-1">
                  <p className="text-lg font-semibold">
                    {overview.membership ? roleLabel(overview.membership.role) : 'Super Admin'}
                  </p>
                  <p className="text-sm text-text-secondary">
                    {overview.membership
                      ? `Member since ${
                          overview.membership.joinedAt
                            ? formatDate(overview.membership.joinedAt)
                            : formatDate(overview.membership.createdAt)
                        }`
                      : 'Platform-level access (no membership)'}
                  </p>
                  {user ? <p className="truncate text-sm text-text-muted">{user.email}</p> : null}
                </CardContent>
              </Card>
            </div>
          </section>

          {overview.requestCounts !== null ? (
            <section aria-label="Request summary" className="min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-semibold">Requests</h2>
                {hasPermission(PERMISSIONS.requestsView) ? (
                  <Button variant="secondary" size="sm" asChild>
                    <Link to={ROUTES.requests}>View requests</Link>
                  </Button>
                ) : null}
              </div>
              <p className="mt-1 max-w-2xl text-sm text-text-secondary">
                Counts cover requests visible to you in this organization, from persisted records
                only.
              </p>
              <div className="mt-3 grid min-w-0 grid-cols-2 gap-4 xl:grid-cols-4">
                <RequestCountCard
                  label="Open"
                  value={overview.requestCounts.open}
                  hint="Submitted, in review, or approved"
                />
                <RequestCountCard
                  label="Awaiting review"
                  value={overview.requestCounts.awaitingReview}
                  hint="Under review right now"
                />
                <RequestCountCard
                  label="In progress"
                  value={overview.requestCounts.inProgress}
                  hint="Work underway"
                />
                <RequestCountCard
                  label="Resolved"
                  value={overview.requestCounts.resolved}
                  hint="Completed, awaiting or past verification"
                />
              </div>
            </section>
          ) : null}

          {overview.workOrderCounts !== null ? (
            <section aria-label="Work order summary" className="min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-semibold">Work orders</h2>
                {hasPermission(PERMISSIONS.workOrdersView) ? (
                  <Button variant="secondary" size="sm" asChild>
                    <Link to={ROUTES.workOrders}>View work orders</Link>
                  </Button>
                ) : null}
              </div>
              <p className="mt-1 max-w-2xl text-sm text-text-secondary">
                Counts cover work orders visible to you in this organization, from persisted records
                only.
              </p>
              <div className="mt-3 grid min-w-0 grid-cols-2 gap-4 xl:grid-cols-3">
                <WorkOrderCountCard
                  label="Open"
                  value={overview.workOrderCounts.open}
                  hint="Not yet started"
                />
                <WorkOrderCountCard
                  label="In progress"
                  value={overview.workOrderCounts.inProgress}
                  hint="Work underway"
                />
                <WorkOrderCountCard
                  label="On hold"
                  value={overview.workOrderCounts.onHold}
                  hint="Paused mid-job"
                />
                <WorkOrderCountCard
                  label="Awaiting verification"
                  value={overview.workOrderCounts.pendingVerification}
                  hint="Completion submitted, decision pending"
                />
                <WorkOrderCountCard
                  label="Unassigned"
                  value={overview.workOrderCounts.unassigned}
                  hint="Active work with nobody assigned"
                />
                <WorkOrderCountCard
                  label="Assigned to you"
                  value={overview.workOrderCounts.mine}
                  hint="Your active assignments"
                />
              </div>
            </section>
          ) : null}

          {overview.slaMetrics !== null ? (
            <section aria-label="SLA summary" className="min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-semibold">SLA status</h2>
                {hasPermission(PERMISSIONS.slaPoliciesManage) ? (
                  <Button variant="secondary" size="sm" asChild>
                    <Link to={ROUTES.requests}>View requests</Link>
                  </Button>
                ) : null}
              </div>
              <p className="mt-1 max-w-2xl text-sm text-text-secondary">
                Counts reflect durable SLA state across requests and work orders in this
                organization.
              </p>
              <div className="mt-3 grid min-w-0 grid-cols-2 gap-4 xl:grid-cols-4">
                <SlaMetricsCard
                  label="Breached"
                  value={overview.slaMetrics.breached}
                  hint="SLA deadline passed"
                  Icon={TriangleAlert}
                  tone="danger"
                />
                <SlaMetricsCard
                  label="Escalated"
                  value={overview.slaMetrics.escalated}
                  hint="Escalation cooldown elapsed"
                  Icon={TriangleAlert}
                  tone="warning"
                />
                <SlaMetricsCard
                  label="At risk"
                  value={overview.slaMetrics.atRisk}
                  hint="SLA due soon"
                  Icon={CalendarDays}
                  tone="info"
                />
                <SlaMetricsCard
                  label="Resolved"
                  value={overview.slaMetrics.resolved}
                  hint="Completed after breach/escalation"
                  Icon={ClipboardList}
                  tone="success"
                />
              </div>
            </section>
          ) : null}

          {overview.notificationMetrics !== null ? (
            <section aria-label="Notification summary" className="min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-semibold">Notifications</h2>
                {hasPermission(PERMISSIONS.notificationsView) ? (
                  <Button variant="secondary" size="sm" asChild>
                    <Link to={ROUTES.notifications}>View notifications</Link>
                  </Button>
                ) : null}
              </div>
              <p className="mt-1 max-w-2xl text-sm text-text-secondary">
                In-app notifications for the current user in this organization.
              </p>
              <div className="mt-3 grid min-w-0 grid-cols-2 gap-4 xl:grid-cols-4">
                <NotificationMetricsCard
                  label="Unread"
                  value={overview.notificationMetrics.unread}
                  hint="Not yet opened"
                />
                <NotificationMetricsCard
                  label="Total"
                  value={overview.notificationMetrics.total}
                  hint="All notifications"
                />
                <NotificationMetricsCard
                  label="SLA breaches"
                  value={overview.notificationMetrics.slaBreaches}
                  hint="SLA breach alerts"
                />
                <NotificationMetricsCard
                  label="SLA escalations"
                  value={overview.notificationMetrics.slaEscalations}
                  hint="Escalation alerts"
                />
              </div>
            </section>
          ) : null}

          {canManageOrganization ? (
            <section aria-label="Quick links" className="flex min-w-0 flex-wrap gap-2">
              <Button variant="secondary" asChild>
                <Link to={ROUTES.organization}>
                  Manage organization
                  <ArrowRight aria-hidden />
                </Link>
              </Button>
            </section>
          ) : null}

          {overview.recentActivity !== null ? (
            <section aria-label="Recent activity" className="min-w-0">
              <h2 className="flex items-center gap-2 text-lg font-semibold">
                <History className="size-5 text-primary" aria-hidden />
                Recent activity
              </h2>
              {overview.recentActivity.length === 0 ? (
                <p className="mt-2 text-sm text-text-secondary">
                  No activity has been recorded in this organization yet.
                </p>
              ) : (
                <ul className="mt-3 divide-y divide-border border-y border-border">
                  {overview.recentActivity.map((entry) => (
                    <li
                      key={entry.id}
                      className="flex min-w-0 flex-wrap items-baseline gap-x-3 py-2.5"
                    >
                      <span className="min-w-0 flex-1 truncate text-sm font-medium">
                        {humanizeAction(entry.action)}
                      </span>
                      <time className="text-xs text-text-muted" dateTime={entry.createdAt}>
                        {formatDate(entry.createdAt)}
                      </time>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ) : null}

          {upcoming.length > 0 ? (
            <section aria-label="Upcoming modules" className="min-w-0">
              <h2 className="text-lg font-semibold">Upcoming modules</h2>
              <p className="mt-1 max-w-2xl text-sm text-text-secondary">
                These areas are part of the roadmap and are not available yet. No data is shown for
                them until each module ships with real records.
              </p>
              <ul className="mt-3 divide-y divide-border border-y border-border">
                {upcoming.map((item) => {
                  const Icon = item.icon;
                  return (
                    <li key={item.to}>
                      <Link
                        to={item.to}
                        className="flex min-h-11 min-w-0 items-center gap-3 py-2.5 hover:text-primary"
                      >
                        <Icon className="size-4 shrink-0 text-text-secondary" aria-hidden />
                        <span className="min-w-0 flex-1 truncate text-sm font-medium">
                          {item.label}
                        </span>
                        <Badge tone="neutral">{item.phase}</Badge>
                        <ArrowRight className="size-4 shrink-0 text-text-muted" aria-hidden />
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}
        </>
      )}

      <ServiceStatus />
    </div>
  );
}
