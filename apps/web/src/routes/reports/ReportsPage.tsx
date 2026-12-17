/**
 * Phase 8 Reports & Analytics page.
 *
 * Fetches real aggregates from /api/v1/analytics/* endpoints and renders
 * Recharts visualizations. All data is server-side computed; the frontend
 * never fabricates metrics — null/unavailable values render as "unavailable"
 * rather than zero. Export triggers POST /reports/exports and streams the
 * CSV/JSON download via GET /reports/exports/:id/download.
 */
import {
  BarChart,
  Bar,
  LineChart,
  Line,
  PieChart,
  Pie,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  CartesianGrid,
  Legend,
  Cell,
} from 'recharts';
import { useCallback, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Calendar,
  ClipboardList,
  DollarSign,
  Hammer,
  History,
  Package,
  PieChart as PieChartIcon,
  RefreshCw,
  TriangleAlert,
  Users,
} from 'lucide-react';
import { PERMISSIONS } from '@fixflow/shared';
import { EmptyState } from '@/components/EmptyState';
import { PageHeader } from '@/components/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  getOverview,
  getRequestsReport,
  getWorkOrdersReport,
  getSlaReport,
  getCostsReport,
  getAssetsReport,
  createExport,
} from '@/lib/api';
import { useSession } from '@/lib/session';

const DEFAULT_GROUP_BY = 'day' as const;

/** ISO date string for `days` days ago. */
function daysAgo(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString();
}

/** Format a number with thousands separators, or "--" when null. */
function formatNumber(value: number | null | undefined): string {
  if (value === null || value === undefined) return '--';
  return value.toLocaleString();
}

/** Format percent, or "--" when null. */
function formatPercent(value: number | null | undefined): string {
  if (value === null || value === undefined) return '--';
  return `${value.toFixed(1)}%`;
}

/** Color palette for Recharts series. */
const SERIES_COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#06b6d4'];

/** A single MetricCard: a headline number with a label and optional hint. */
function MetricCard({
  label,
  value,
  hint,
  icon: Icon,
  tone,
}: {
  label: string;
  value: string | number;
  hint?: string;
  icon: React.ComponentType<{ className?: string }>;
  tone?: 'primary' | 'success' | 'warning' | 'danger' | 'info';
}) {
  const toneClass = {
    primary: 'text-primary',
    success: 'text-success',
    warning: 'text-warning',
    danger: 'text-danger',
    info: 'text-info',
  }[tone ?? 'primary'];
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Icon className={`size-4 ${toneClass}`} aria-hidden />
          {label}
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-1">
        <p className="text-lg font-semibold">
          {typeof value === 'number' ? value.toLocaleString() : value}
        </p>
        {hint ? <p className="text-sm text-text-muted">{hint}</p> : null}
      </CardContent>
    </Card>
  );
}

/** Line chart for a timeseries. Returns null-friendly empty state when no data. */
function TimeseriesChart({
  title,
  data,
  height = 220,
}: {
  title: string;
  data: Array<{ period: string; value: number }>;
  height?: number;
}) {
  const hasData = data.length > 0 && data.some((d) => d.value > 0);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base font-semibold">{title}</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="min-h-[220px]">
          {!hasData ? (
            <EmptyState
              icon={History}
              title="No data"
              description="No records in the selected range."
              className="h-48"
            />
          ) : (
            <ResponsiveContainer height={height}>
              <LineChart data={data}>
                <CartesianGrid strokeDasharray="3 3" className="text-border" vertical={false} />
                <XAxis dataKey="period" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Legend />
                <Line
                  type="monotone"
                  dataKey="value"
                  stroke="#3b82f6"
                  strokeWidth={2}
                  dot={false}
                  activeDot={{ r: 4 }}
                />
              </LineChart>
            </ResponsiveContainer>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

/** Donut chart for a distribution. */
function DistributionChart({
  title,
  data,
  height = 220,
}: {
  title: string;
  data: Array<{ label: string; value: number }>;
  height?: number;
}) {
  const total = data.reduce((sum, d) => sum + d.value, 0);
  const hasData = total > 0;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base font-semibold">{title}</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="min-h-[220px]">
          {!hasData ? (
            <EmptyState
              icon={PieChartIcon}
              title="No data"
              description="No records in the selected range."
              className="h-48"
            />
          ) : (
            <div className="flex flex-col lg:flex-row gap-6 items-center">
              <ResponsiveContainer width={320} height={height}>
                <PieChart>
                  <Tooltip />
                  <Pie
                    dataKey="value"
                    nameKey="label"
                    cx="50%"
                    cy="50%"
                    innerRadius={60}
                    outerRadius={90}
                    fill="#888"
                    data={data}
                  >
                    {data.map((entry, index) => (
                      <Cell
                        key={`cell-${index}`}
                        fill={SERIES_COLORS[index % SERIES_COLORS.length] as string}
                      />
                    ))}
                  </Pie>
                  <Legend />
                </PieChart>
              </ResponsiveContainer>
              <div className="min-w-0 flex-1 overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr>
                      <th className="text-left pb-2 text-text-secondary">Label</th>
                      <th className="text-right pb-2 text-text-secondary">Value</th>
                      <th className="text-right pb-2 text-text-secondary">%</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.map((entry) => (
                      <tr key={entry.label} className="border-t border-border">
                        <td className="py-2">{entry.label}</td>
                        <td className="py-2 text-right">{entry.value}</td>
                        <td className="py-2 text-right text-text-muted">
                          {total > 0
                            ? formatPercent(((entry.value / total) * 100) as number)
                            : '--'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

/** Bar chart for cost by category. */
function CostByCategoryChart({
  data,
  currency,
}: {
  data: Array<{ category: string; amount: number }>;
  currency: string;
}) {
  const total = data.reduce((sum, d) => sum + d.amount, 0);
  const hasData = total > 0;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base font-semibold">Cost by category</CardTitle>
        <p className="text-xs text-text-secondary">
          Total: {formatNumber(total)}
          {currency ? ` ${currency}` : ''}
        </p>
      </CardHeader>
      <CardContent>
        <div className="min-h-[260px]">
          {!hasData ? (
            <EmptyState
              icon={DollarSign}
              title="No cost data"
              description="No cost entries recorded in the selected range."
              className="h-56"
            />
          ) : (
            <ResponsiveContainer height={260}>
              <BarChart data={data}>
                <CartesianGrid strokeDasharray="3 3" className="text-border" vertical={false} />
                <XAxis dataKey="category" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="amount" fill="#10b981" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

export default function ReportsPage() {
  const { currentOrgId, hasPermission, isTenantLoading, tenant } = useSession();
  const canViewCosts = hasPermission(PERMISSIONS.maintenanceCostsView);
  const canExport = hasPermission(PERMISSIONS.analyticsExport);

  const [startDate, setStartDate] = useState(daysAgo(30));
  const [endDate, setEndDate] = useState(new Date().toISOString());
  const [groupBy, setGroupBy] = useState(DEFAULT_GROUP_BY);

  const queryParams = useMemo(() => {
    const search = new URLSearchParams();
    search.set('startDate', startDate);
    search.set('endDate', endDate);
    search.set('groupBy', groupBy);
    return search;
  }, [startDate, endDate, groupBy]);

  const overviewQuery = useQuery({
    queryKey: ['analytics', 'overview', currentOrgId, queryParams.toString()],
    queryFn: () =>
      getOverview(currentOrgId ?? '', {
        startDate,
        endDate,
        groupBy,
      }),
    enabled: Boolean(currentOrgId),
  });

  const requestsQuery = useQuery({
    queryKey: ['analytics', 'requests', currentOrgId, queryParams.toString()],
    queryFn: () =>
      getRequestsReport(currentOrgId ?? '', {
        startDate,
        endDate,
        groupBy,
      }),
    enabled: Boolean(currentOrgId),
  });

  const workOrdersQuery = useQuery({
    queryKey: ['analytics', 'work-orders', currentOrgId, queryParams.toString()],
    queryFn: () =>
      getWorkOrdersReport(currentOrgId ?? '', {
        startDate,
        endDate,
        groupBy,
      }),
    enabled: Boolean(currentOrgId),
  });

  const slaQuery = useQuery({
    queryKey: ['analytics', 'sla', currentOrgId, queryParams.toString()],
    queryFn: () =>
      getSlaReport(currentOrgId ?? '', {
        startDate,
        endDate,
        groupBy,
      }),
    enabled: Boolean(currentOrgId),
  });

  const costsQuery = useQuery({
    queryKey: ['analytics', 'costs', currentOrgId, queryParams.toString()],
    queryFn: () =>
      getCostsReport(currentOrgId ?? '', {
        startDate,
        endDate,
        groupBy,
      }),
    enabled: Boolean(currentOrgId) && canViewCosts,
  });

  const assetsQuery = useQuery({
    queryKey: ['analytics', 'assets', currentOrgId, queryParams.toString()],
    queryFn: () =>
      getAssetsReport(currentOrgId ?? '', {
        startDate,
        endDate,
        groupBy,
      }),
    enabled: Boolean(currentOrgId),
  });

  const handleExport = useCallback(
    async (reportType: 'overview' | 'requests' | 'work-orders' | 'sla' | 'costs' | 'assets') => {
      if (!currentOrgId) return;
      try {
        const result = await createExport(currentOrgId, {
          reportType,
          format: 'csv',
          startDate,
          endDate,
        });
        window.location.assign(result.downloadUrl);
      } catch {
        // Error surfaced by the API client; show a toast-like alert in a
        // future enhancement. For now, log to console.
        console.error(`Export failed for ${reportType}`);
      }
    },
    [currentOrgId, startDate, endDate, groupBy],
  );

  const hasError =
    overviewQuery.isError ||
    requestsQuery.isError ||
    workOrdersQuery.isError ||
    slaQuery.isError ||
    (canViewCosts && costsQuery.isError) ||
    assetsQuery.isError;

  const overview = overviewQuery.data ?? null;
  const requests = requestsQuery.data ?? null;
  const workOrders = workOrdersQuery.data ?? null;
  const sla = slaQuery.data ?? null;
  const costs = costsQuery.data ?? null;
  const assets = assetsQuery.data ?? null;

  if (isTenantLoading) {
    return (
      <div className="flex flex-col gap-4" role="status" aria-label="Loading reports">
        <div className="h-8 w-56 animate-pulse rounded-md bg-surface-hover" />
        <div className="h-40 animate-pulse rounded-lg bg-surface-hover" />
      </div>
    );
  }

  // Tenant not yet resolved: show loading state.
  if (isTenantLoading) {
    return (
      <div className="flex flex-col gap-4">
        <PageHeader title="Reports & Analytics" description="Loading reporting data…" />
        <EmptyState
          icon={RefreshCw}
          title="Loading reports"
          description="Fetching organization context and permissions."
        />
      </div>
    );
  }

  // No permission: show access denied.
  if (!hasPermission(PERMISSIONS.analyticsView)) {
    return (
      <div className="flex flex-col gap-4">
        <PageHeader title="Reports & Analytics" description="Access not available." />
        <EmptyState
          icon={TriangleAlert}
          title="Access not available"
          description="You do not have permission to view reports and analytics."
        />
      </div>
    );
  }

  if (!currentOrgId) {
    return (
      <div className="flex flex-col gap-4">
        <PageHeader
          title="Reports & Analytics"
          description="Select an organization to view reports."
        />
        <EmptyState
          icon={Users}
          title="No organization selected"
          description="Please select an organization from the organization switcher to view reports."
        />
      </div>
    );
  }

  if (hasError) {
    return (
      <div className="flex flex-col gap-4">
        <PageHeader
          title="Reports & Analytics"
          description="Operational reporting over persisted maintenance history."
        />
        <EmptyState
          icon={TriangleAlert}
          title="Unable to load reports"
          description="We could not load some or all report data. Your session is still valid — please retry."
        >
          <Button type="button" variant="secondary" onClick={() => void window.location.reload()}>
            <RefreshCw className="size-4 mr-2" aria-hidden />
            Retry
          </Button>
        </EmptyState>
      </div>
    );
  }

  // Timeseries data with safe defaults.
  const requestsOverTime = (requests?.createdOverTime ?? []).map((d) => ({
    period: d.period,
    value: d.value,
  }));
  const workOrdersOverTime = (workOrders?.completedOverTime ?? []).map((d) => ({
    period: d.period,
    value: d.value,
  }));
  const slaBreachesOverTime = (sla?.breachesOverTime ?? []).map((d) => ({
    period: d.period,
    value: d.value,
  }));
  const costTrend = (costs?.costTrend ?? []).map((d) => ({
    period: d.period,
    value: Math.round(d.value),
  }));

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title="Reports & Analytics"
        description={
          currentOrgId
            ? `Live operational reporting for the selected organization. All figures are computed server-side from persisted records.`
            : 'Select an organization to view reports.'
        }
      >
        <div className="flex items-center gap-2">
          <Badge tone="info">Phase 8</Badge>
          {tenant?.superAdminView ? <Badge tone="warning">Platform view</Badge> : null}
        </div>
      </PageHeader>

      {/* Filters */}
      <Card>
        <CardContent className="p-5 pt-0">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-4 md:grid-cols-6">
            <div className="flex flex-col gap-2">
              <label className="text-xs font-medium text-text-secondary">Start date</label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="h-9 rounded-md border border-border bg-surface px-3 text-sm"
              />
            </div>
            <div className="flex flex-col gap-2">
              <label className="text-xs font-medium text-text-secondary">End date</label>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="h-9 rounded-md border border-border bg-surface px-3 text-sm"
              />
            </div>
            <div className="flex flex-col gap-2">
              <label className="text-xs font-medium text-text-secondary">Group by</label>
              <select
                value={groupBy}
                onChange={(e) => setGroupBy(e.target.value as typeof groupBy)}
                className="h-9 rounded-md border border-border bg-surface px-3 text-sm"
              >
                <option value="day">Day</option>
                <option value="week">Week</option>
                <option value="month">Month</option>
              </select>
            </div>
            <div className="flex items-end gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setStartDate(daysAgo(30));
                  setEndDate(new Date().toISOString());
                }}
              >
                Reset range
              </Button>
              <Button onClick={() => void overviewQuery.refetch()}>
                <RefreshCw className="size-4 mr-2" aria-hidden />
                Refresh
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Overview metrics */}
      {overview ? (
        <section
          aria-label="Overview metrics"
          className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-3 lg:grid-cols-4"
        >
          <MetricCard
            label="Total requests"
            value={formatNumber(overview.totalRequests)}
            hint="Visible maintenance requests"
            icon={ClipboardList}
          />
          <MetricCard
            label="Open requests"
            value={formatNumber(overview.openRequests)}
            hint="Non-terminal status"
            icon={ClipboardList}
            tone="warning"
          />
          <MetricCard
            label="Work orders"
            value={formatNumber(overview.inProgressWorkOrders)}
            hint="In progress"
            icon={Hammer}
          />
          <MetricCard
            label="Completed WOs"
            value={formatNumber(overview.completedWorkOrders)}
            hint="Completed pending verification"
            icon={Hammer}
            tone="success"
          />
          <MetricCard
            label="SLA at risk"
            value={formatNumber(overview.atRiskSla)}
            hint="Requests + work orders"
            icon={TriangleAlert}
            tone="warning"
          />
          <MetricCard
            label="SLA breached"
            value={formatNumber(overview.breachedSla)}
            hint="Requests + work orders"
            icon={TriangleAlert}
            tone="danger"
          />
          <MetricCard
            label="Active assets"
            value={formatNumber(overview.activeAssets)}
            hint="Status = active"
            icon={Package}
          />
          <MetricCard
            label="Active PM schedules"
            value={formatNumber(overview.activePmSchedules)}
            hint="Preventive maintenance"
            icon={Calendar}
          />
        </section>
      ) : null}

      {/* Timeseries charts */}
      <section aria-label="Trends" className="grid min-w-0 grid-cols-1 lg:grid-cols-2 gap-6">
        <TimeseriesChart title="Requests over time" data={requestsOverTime} />
        <TimeseriesChart title="Work orders completed over time" data={workOrdersOverTime} />
      </section>

      {/* Distribution charts */}
      <section aria-label="Distributions" className="grid min-w-0 grid-cols-1 lg:grid-cols-2 gap-6">
        {requests ? (
          <DistributionChart
            title="Requests by status"
            data={(requests.statusDistribution ?? []).map((d) => ({
              label: d.label,
              value: d.value,
            }))}
          />
        ) : null}
        {workOrders ? (
          <DistributionChart
            title="Work orders by status"
            data={(workOrders.statusDistribution ?? []).map((d) => ({
              label: d.label,
              value: d.value,
            }))}
          />
        ) : null}
      </section>

      {/* SLA compliance */}
      {sla ? (
        <section
          aria-label="SLA compliance"
          className="grid min-w-0 grid-cols-1 lg:grid-cols-3 gap-6"
        >
          <MetricCard
            label="First response compliance"
            value={formatPercent(sla.firstResponseCompliance?.percent)}
            hint={
              sla.firstResponseCompliance
                ? `${sla.firstResponseCompliance.met} / ${sla.firstResponseCompliance.total}`
                : 'No obligations in range'
            }
            icon={Users}
            tone={(sla.firstResponseCompliance?.percent ?? 0) >= 90 ? 'success' : 'warning'}
          />
          <MetricCard
            label="Resolution compliance"
            value={formatPercent(sla.resolutionCompliance?.percent)}
            hint={
              sla.resolutionCompliance
                ? `${sla.resolutionCompliance.met} / ${sla.resolutionCompliance.total}`
                : 'No obligations in range'
            }
            icon={ClipboardList}
            tone={(sla.resolutionCompliance?.percent ?? 0) >= 90 ? 'success' : 'warning'}
          />
          <TimeseriesChart title="SLA breaches over time" data={slaBreachesOverTime} />
        </section>
      ) : null}

      {/* Costs (permission-gated) */}
      {canViewCosts && costs ? (
        <section
          aria-label="Maintenance costs"
          className="grid min-w-0 grid-cols-1 lg:grid-cols-3 gap-6"
        >
          {costs.totalRecordedCost ? (
            <>
              {costs.totalRecordedCost.map((tc) => (
                <MetricCard
                  key={tc.currency}
                  label={`Total cost (${tc.currency})`}
                  value={tc.amount.toLocaleString()}
                  hint={`${tc.count} entries`}
                  icon={DollarSign}
                  tone="info"
                />
              ))}
            </>
          ) : (
            <MetricCard
              label="Total cost"
              value="--"
              hint="No cost entries recorded"
              icon={DollarSign}
            />
          )}
          <CostByCategoryChart
            data={(costs.costByCategory ?? []).map((d) => ({
              category: d.category,
              amount: d.amount,
            }))}
            currency={costs.totalRecordedCost?.[0]?.currency ?? ''}
          />
          <TimeseriesChart title="Cost trend over time" data={costTrend} />
        </section>
      ) : canViewCosts ? (
        <section aria-label="Maintenance costs">
          <EmptyState
            icon={DollarSign}
            title="No cost data"
            description="No cost entries recorded in the selected range."
          />
        </section>
      ) : null}

      {/* Assets & PM */}
      {assets ? (
        <section
          aria-label="Assets & preventive maintenance"
          className="grid min-w-0 grid-cols-1 lg:grid-cols-3 gap-6"
        >
          <DistributionChart
            title="Assets by status"
            data={(assets.assetsByStatus ?? []).map((d) => ({
              label: d.label,
              value: d.value,
            }))}
          />
          <MetricCard
            label="PM generated vs completed"
            value={
              assets.pmGeneratedVsCompleted
                ? `${assets.pmGeneratedVsCompleted.completed} / ${assets.pmGeneratedVsCompleted.generated}`
                : '--'
            }
            hint="Work orders from PM schedules"
            icon={Calendar}
          />
          <MetricCard
            label="Upcoming PM"
            value={formatNumber(assets.upcomingPm)}
            hint="Schedules due in range"
            icon={Calendar}
          />
        </section>
      ) : null}

      {/* Export actions */}
      {canExport && (
        <section aria-label="Export reports" className="flex min-w-0 flex-wrap gap-2">
          <h2 className="text-lg font-semibold">Export reports</h2>
          <p className="mt-1 max-w-2xl text-sm text-text-secondary">
            Export CSV snapshots of report data. Limited to 5,000 records per export.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void handleExport('overview')}
              disabled={!overview}
            >
              Overview
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void handleExport('requests')}
              disabled={!requests}
            >
              Requests
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void handleExport('work-orders')}
              disabled={!workOrders}
            >
              Work orders
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void handleExport('sla')}
              disabled={!sla}
            >
              SLA
            </Button>
            {canViewCosts && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void handleExport('costs')}
                disabled={!costs}
              >
                Costs
              </Button>
            )}
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void handleExport('assets')}
              disabled={!assets}
            >
              Assets
            </Button>
          </div>
        </section>
      )}
    </div>
  );
}
