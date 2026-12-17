import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PERMISSIONS } from '@fixflow/shared';
import { SessionProvider } from '@/lib/session';
import ReportsPage from './ReportsPage';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const ORG_ID = '22222222-2222-4222-8222-222222222222';
const MEMBERSHIP_ID = '33333333-3333-4333-8333-333333333333';
const NOW = '2026-01-01T00:00:00.000Z';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function mockSession(permissions: string[], role: string) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/me')) {
        return jsonResponse({
          data: {
            user: {
              id: USER_ID,
              email: 'alex@example.com',
              name: 'Alex Rivera',
              emailVerified: true,
              platformRole: 'user',
              deactivated: false,
            },
            organizations: [
              { id: ORG_ID, name: 'Acme Facilities', slug: 'acme', role, status: 'active' },
            ],
          },
        });
      }
      if (url.includes('/api/v1/organization')) {
        return jsonResponse({
          data: {
            organization: {
              id: ORG_ID,
              name: 'Acme Facilities',
              slug: 'acme',
              status: 'active',
              createdAt: NOW,
              updatedAt: NOW,
            },
            membership: {
              id: MEMBERSHIP_ID,
              organizationId: ORG_ID,
              userId: USER_ID,
              role,
              status: 'active',
              email: 'alex@example.com',
              name: 'Alex Rivera',
              joinedAt: NOW,
              createdAt: NOW,
              updatedAt: NOW,
            },
            permissions,
            superAdminView: false,
          },
        });
      }
      if (url.includes('/api/v1/analytics/overview')) {
        return jsonResponse({
          data: {
            totalRequests: 42,
            newRequests: 5,
            openRequests: 12,
            awaitingReview: 3,
            overdueRequests: 2,
            inProgressWorkOrders: 8,
            completedWorkOrders: 15,
            verifiedClosedWorkOrders: 10,
            overdueWorkOrders: 1,
            atRiskSla: 3,
            breachedSla: 1,
            activePmSchedules: 4,
            upcomingPm: 2,
            activeAssets: 20,
            escalations: 0,
            technicianWorkload: 8,
          },
        });
      }
      if (url.includes('/api/v1/analytics/requests')) {
        return jsonResponse({
          data: {
            volume: 42,
            statusDistribution: [
              { label: 'submitted', value: 20, percent: 47.6 },
              { label: 'under_review', value: 10, percent: 23.8 },
              { label: 'verified_closed', value: 12, percent: 28.6 },
            ],
            categoryDistribution: [
              { label: 'electrical', value: 15, percent: 35.7 },
              { label: 'plumbing', value: 12, percent: 28.6 },
              { label: 'hvac', value: 15, percent: 35.7 },
            ],
            priorityDistribution: [
              { label: 'high', value: 10, percent: 23.8 },
              { label: 'medium', value: 20, percent: 47.6 },
              { label: 'low', value: 12, percent: 28.6 },
            ],
            createdOverTime: [
              { period: '2026-01-01', value: 5 },
              { period: '2026-01-02', value: 8 },
            ],
            resolvedOverTime: [
              { period: '2026-01-01', value: 3 },
              { period: '2026-01-02', value: 4 },
            ],
            averageResolutionHours: 24.5,
          },
        });
      }
      if (url.includes('/api/v1/analytics/work-orders')) {
        return jsonResponse({
          data: {
            volume: 25,
            statusDistribution: [
              { label: 'in_progress', value: 8, percent: 32.0 },
              { label: 'completed_pending_verification', value: 7, percent: 28.0 },
              { label: 'verified_closed', value: 10, percent: 40.0 },
            ],
            categoryDistribution: [],
            priorityDistribution: [],
            completedOverTime: [
              { period: '2026-01-01', value: 3 },
              { period: '2026-01-02', value: 4 },
            ],
            averageTimeToCompletionHours: 48.0,
            averageTimeToAssignmentHours: 4.5,
            backlogAging: [
              { label: '0-7d', value: 2, percent: 8.0 },
              { label: '8-30d', value: 1, percent: 4.0 },
              { label: '31d+', value: 0, percent: 0.0 },
            ],
          },
        });
      }
      if (url.includes('/api/v1/analytics/sla')) {
        return jsonResponse({
          data: {
            firstResponseCompliance: { met: 18, total: 20, percent: 90.0 },
            resolutionCompliance: { met: 15, total: 20, percent: 75.0 },
            breachedCount: 1,
            atRiskCount: 3,
            averageFirstResponseHours: 2.5,
            averageResolutionHours: 24.0,
            breachesOverTime: [{ period: '2026-01-02', value: 1 }],
            byCategory: [{ label: 'electrical', value: 1, percent: 100.0 }],
            byPriority: [{ label: 'high', value: 1, percent: 100.0 }],
          },
        });
      }
      if (url.includes('/api/v1/analytics/costs')) {
        return jsonResponse({
          data: {
            totalRecordedCost: [{ currency: 'USD', amount: 1250.5, count: 5 }],
            costByCategory: [
              { category: 'parts', amount: 800.0, currency: 'USD', count: 3 },
              { category: 'labor', amount: 450.5, currency: 'USD', count: 2 },
            ],
            costByAsset: [],
            costByLocation: [],
            preventiveVsReactive: { preventive: 500.0, reactive: 750.5, currency: 'USD' },
            costTrend: [
              { period: '2026-01-01', value: 500 },
              { period: '2026-01-02', value: 750 },
            ],
          },
        });
      }
      if (url.includes('/api/v1/analytics/assets')) {
        return jsonResponse({
          data: {
            assetsByStatus: [{ label: 'active', value: 20, percent: 100.0 }],
            maintenanceByAsset: [],
            pmGeneratedVsCompleted: { generated: 4, completed: 3 },
            upcomingPm: 2,
            recordedMaintenanceCostByAsset: [],
          },
        });
      }
      return jsonResponse({}, 404);
    }),
  );
}

function renderReports(permissions: string[]) {
  mockSession(permissions, 'facility_manager');
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <SessionProvider>
        <MemoryRouter initialEntries={['/reports']}>
          <Routes>
            <Route path="/reports" element={<ReportsPage />} />
          </Routes>
        </MemoryRouter>
      </SessionProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('ReportsPage', () => {
  it('renders the reports page with analytics permission', async () => {
    renderReports([PERMISSIONS.analyticsView]);
    expect(await screen.findByText(/reports & analytics/i)).toBeInTheDocument();
    expect(await screen.findByText('Phase 8')).toBeInTheDocument();
  });

  it('shows permission-denied without analyticsView permission', async () => {
    renderReports([]);
    expect(await screen.findAllByText(/access not available/i)).toHaveLength(2);
  });

  it('displays overview metrics from the API', async () => {
    renderReports([PERMISSIONS.analyticsView]);
    expect(await screen.findByText('42')).toBeInTheDocument();
    expect(screen.getByText('Total requests')).toBeInTheDocument();
    expect(screen.getByText('Open requests')).toBeInTheDocument();
    expect(screen.getByText('SLA at risk')).toBeInTheDocument();
    expect(screen.getByText('SLA breached')).toBeInTheDocument();
  });

  it('displays requests chart data', async () => {
    renderReports([PERMISSIONS.analyticsView]);
    expect(await screen.findByText(/requests over time/i)).toBeInTheDocument();
    expect(await screen.findByText(/requests by status/i)).toBeInTheDocument();
    expect(screen.getAllByText('submitted').length).toBeGreaterThanOrEqual(1);
  });

  it('displays work orders chart data', async () => {
    renderReports([PERMISSIONS.analyticsView]);
    expect(await screen.findByText(/work orders completed over time/i)).toBeInTheDocument();
    expect(await screen.findByText(/work orders by status/i)).toBeInTheDocument();
  });

  it('displays SLA compliance metrics', async () => {
    renderReports([PERMISSIONS.analyticsView]);
    expect(await screen.findByText(/first response compliance/i)).toBeInTheDocument();
    expect(await screen.findByText(/resolution compliance/i)).toBeInTheDocument();
    expect(screen.getByText('90.0%')).toBeInTheDocument();
  });

  it('shows costs section when maintenanceCostsView permission is present', async () => {
    renderReports([PERMISSIONS.analyticsView, PERMISSIONS.maintenanceCostsView]);
    expect(await screen.findByText(/total cost \(usd\)/i)).toBeInTheDocument();
    expect(await screen.findByText(/cost by category/i)).toBeInTheDocument();
  });

  it('hides costs section without maintenanceCostsView permission', async () => {
    renderReports([PERMISSIONS.analyticsView]);
    expect(screen.queryByText(/cost by category/i)).toBeNull();
  });

  it('shows export buttons when analyticsExport permission is present', async () => {
    renderReports([PERMISSIONS.analyticsView, PERMISSIONS.analyticsExport]);
    expect(await screen.findByText(/export reports/i)).toBeInTheDocument();
    expect(screen.getByText('Overview')).toBeInTheDocument();
    expect(screen.getByText('Requests')).toBeInTheDocument();
  });

  it('hides export buttons without analyticsExport permission', async () => {
    renderReports([PERMISSIONS.analyticsView]);
    expect(screen.queryByText(/export reports/i)).toBeNull();
  });
});
