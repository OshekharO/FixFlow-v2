import { useQuery } from '@tanstack/react-query';
import { Shield, Users, Building2, Clock } from 'lucide-react';
import { platformOverviewResponseSchema, type PlatformOverviewResponse } from '@fixflow/shared';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { fetchData } from '@/lib/api';

type StatCardProps = {
  title: string;
  value: string | number;
  delta?: string;
  icon: React.ComponentType<{ className?: string }>;
};

function StatCard({ title, value, delta, icon: Icon }: StatCardProps) {
  return (
    <Card className="min-w-[150px]">
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
        <CardTitle className="text-sm font-medium text-text-secondary">{title}</CardTitle>
        <Icon className="size-4 text-text-muted" aria-hidden />
      </CardHeader>
      <CardContent>
        <div className="text-2xl font-bold">{value}</div>
        {delta && <p className="text-xs text-text-secondary mt-1">{delta}</p>}
      </CardContent>
    </Card>
  );
}

export default function SuperAdminDashboardPage() {
  const overviewQuery = useQuery({
    queryKey: ['platform-overview'],
    queryFn: () => fetchData('/api/v1/platform/overview', platformOverviewResponseSchema),
  });

  if (overviewQuery.isPending) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <h1 className="text-2xl font-semibold tracking-tight">Platform Dashboard</h1>
        <p className="text-sm text-text-secondary">Loading platform metrics…</p>
      </div>
    );
  }

  if (overviewQuery.isError) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <h1 className="text-2xl font-semibold tracking-tight">Platform Dashboard</h1>
        <p className="text-sm text-destructive">Could not load platform metrics. Please refresh.</p>
      </div>
    );
  }

  const data: PlatformOverviewResponse = overviewQuery.data;

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Platform Dashboard</h1>
        <p className="mt-1 max-w-2xl text-sm text-text-secondary">
          Super Admin view: organization lifecycle, memberships, and platform audit across all
          organizations.
        </p>
      </div>

      <div className="grid w-full grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard title="Total organizations" value={data.totalOrganizations} icon={Building2} />
        <StatCard
          title="Active"
          value={data.activeOrganizations}
          delta={`${data.totalOrganizations - data.activeOrganizations} not active`}
          icon={Shield}
        />
        <StatCard title="Suspended" value={data.suspendedOrganizations} icon={Clock} />
        <StatCard title="Total users" value={data.totalUsers} icon={Users} />
      </div>

      <div className="grid w-full grid-cols-1 md:grid-cols-2 gap-4">
        <Card>
          <CardHeader>
            <CardTitle>Active memberships</CardTitle>
            <CardDescription>Members with active status across all organizations.</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{data.activeMemberships}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Pending invitations</CardTitle>
            <CardDescription>Invitations sent but not yet accepted.</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{data.pendingInvitations}</div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
