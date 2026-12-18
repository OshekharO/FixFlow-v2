import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { backgroundJobStatusSchema, type BackgroundJobResponse } from '@fixflow/shared';
import { PageHeader } from '@/components/PageHeader';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { getPlatformJobs, processOutbox } from '@/lib/api';

const PAGE_TITLE = 'Background jobs';

function statusBadge(status: string): string {
  const variants: Record<string, string> = {
    pending: 'bg-muted text-text-secondary',
    processing: 'bg-primary/10 text-primary border border-primary/20',
    completed: 'bg-success/10 text-success border border-success/20',
    failed: 'bg-destructive/10 text-destructive border border-destructive/20',
  };
  return variants[status] ?? 'bg-muted text-text-secondary';
}

function statusLabel(status: string): string {
  return status.charAt(0).toUpperCase() + status.slice(1).replace(/_/g, ' ');
}

export default function SuperAdminJobsPage() {
  const [filters, setFilters] = useState<{
    jobType: string | undefined;
    status: string | undefined;
  }>({ jobType: undefined, status: undefined });

  const {
    data: jobsData,
    isLoading: jobsLoading,
    isError: jobsError,
    isFetching,
    refetch: refetchJobs,
  } = useQuery({
    queryKey: ['platform-jobs', filters.jobType, filters.status],
    queryFn: async () => {
      return getPlatformJobs({
        jobType: filters.jobType || undefined,
        status: filters.status || undefined,
        limit: 50,
      });
    },
  });

  const processMutation = useMutation({
    mutationFn: () => processOutbox(),
    onSuccess: async () => {
      await refetchJobs();
    },
  });

  const jobs: BackgroundJobResponse[] = jobsData?.items ?? [];

  const statusValues = backgroundJobStatusSchema.options;
  const jobTypes = Array.from(new Set(jobs.map((j) => j.jobType)));

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title={PAGE_TITLE}
        description="View and manage background jobs across all organizations. Super Admin only."
      >
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void processMutation.mutateAsync().catch(() => undefined)}
            disabled={processMutation.isPending}
          >
            {processMutation.isPending ? 'Processing…' : 'Process outbox now'}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => void refetchJobs()}
            aria-label="Refresh jobs"
          >
            <RefreshCw size={14} aria-hidden />
          </Button>
        </div>
      </PageHeader>

      {jobsError ? (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              <RefreshCw className="size-4 text-destructive" aria-hidden />
              Could not load background jobs
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center gap-3">
            <p className="text-sm text-text-secondary">
              The jobs request failed. Please try again.
            </p>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={isFetching}
              onClick={() => void refetchJobs()}
            >
<RefreshCw size={14} className={isFetching ? 'animate-spin' : ''} aria-hidden />
              Retry
            </Button>
          </CardContent>
        </Card>
      ) : jobsLoading ? (
        <div className="flex flex-col gap-2" role="status" aria-label="Loading jobs">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-20 animate-pulse rounded-lg bg-surface-hover" />
          ))}
        </div>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-sm font-medium text-text-secondary">
                  Total jobs
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{jobsData?.total ?? 0}</div>
              </CardContent>
            </Card>
            {statusValues.map((status) => {
              const count = jobs.filter((j) => j.status === status).length;
              return (
                <Card key={status}>
                  <CardHeader>
                    <CardTitle className="text-sm font-medium text-text-secondary">
                      {statusLabel(status)} jobs
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="text-2xl font-bold">{count}</div>
                  </CardContent>
                </Card>
              );
            })}
          </div>

          <div className="flex flex-col gap-4">
            <div className="grid grid-cols-2 gap-2 sm:flex sm:items-end">
              <div className="flex min-w-0 flex-col gap-1 sm:flex-row sm:items-center sm:gap-2">
                <span className="text-xs text-text-secondary font-medium">Job type</span>
                <select
                  value={filters.jobType ?? ''}
                  onChange={(e) =>
                    setFilters((f) => ({
                      ...f,
                      jobType: e.target.value || undefined,
                    }))
                  }
                  className="w-full text-xs bg-input border border-input rounded px-2 py-1 focus:outline-none sm:w-auto"
                >
                  <option value="">All types</option>
                  {jobTypes.map((jt) => (
                    <option key={jt} value={jt}>
                      {jt}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex min-w-0 flex-col gap-1 sm:flex-row sm:items-center sm:gap-2">
                <span className="text-xs text-text-secondary font-medium">Status</span>
                <select
                  value={filters.status ?? ''}
                  onChange={(e) =>
                    setFilters((f) => ({
                      ...f,
                      status: e.target.value || undefined,
                    }))
                  }
                  className="w-full text-xs bg-input border border-input rounded px-2 py-1 focus:outline-none sm:w-auto"
                >
                  <option value="">All statuses</option>
                  {statusValues.map((s) => (
                    <option key={s} value={s}>
                      {statusLabel(s)}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="overflow-x-auto border border-border rounded-lg">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-text-secondary border-b border-border">
                    <th className="px-4 py-3 font-medium">Job type</th>
                    <th className="px-4 py-3 font-medium">Organization</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 font-medium">Attempts</th>
                    <th className="px-4 py-3 font-medium">Next run</th>
                    <th className="px-4 py-3 font-medium text-right">Created</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {jobs.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-text-secondary">
                        No background jobs found.
                      </td>
                    </tr>
                  ) : (
                    jobs.map((job) => (
                      <tr key={job.id} className="hover:bg-surface-hover">
                        <td className="px-4 py-3 text-text-secondary">{job.jobType}</td>
                        <td className="px-4 py-3 text-text-secondary">
                          {job.organizationId ?? '—'}
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${statusBadge(job.status)}`}
                          >
                            {statusLabel(job.status)}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-text-secondary">
                          {job.attemptCount}/{job.maxAttempts}
                        </td>
                        <td className="px-4 py-3 text-text-secondary">
                          {new Date(job.nextRunAt).toLocaleString()}
                        </td>
                        <td className="px-4 py-3 text-text-muted text-right">
                          {new Date(job.createdAt).toLocaleString()}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
