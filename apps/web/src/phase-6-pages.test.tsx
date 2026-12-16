import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PERMISSIONS } from '@fixflow/shared';
import { SessionProvider } from '@/lib/session';
import LocationsPage from './routes/locations/LocationsPage';
import AssetsPage from './routes/assets/AssetsPage';
import PreventiveMaintenancePage from './routes/preventive-maintenance/PreventiveMaintenancePage';

/**
 * Phase 6 page tests (jsdom, mocked fetch): Locations, Assets, and
 * Preventive Maintenance pages render their shells, loading states,
 * and empty states without crashing. Data fetching is stubbed via
 * global fetch mock; navigation links are permission-gated.
 */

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
      if (url.includes('/api/v1/locations')) {
        if (url.includes('/tree')) {
          return jsonResponse({ data: { roots: [], total: 0 } });
        }
        return jsonResponse({ data: { items: [], total: 0, limit: 20, offset: 0 } });
      }
      if (url.includes('/api/v1/assets')) {
        if (url.includes('/categories')) {
          return jsonResponse({ data: { items: [], total: 0 } });
        }
        return jsonResponse({ data: { items: [], total: 0, limit: 20, offset: 0 } });
      }
      if (url.includes('/api/v1/preventive-maintenance')) {
        if (url.includes('/categories')) {
          return jsonResponse({ data: { items: [], total: 0 } });
        }
        if (url.includes('/sla-policies')) {
          return jsonResponse({ data: { items: [], total: 0 } });
        }
        return jsonResponse({ data: { items: [], total: 0, limit: 20, offset: 0 } });
      }
      return jsonResponse({}, 404);
    }),
  );
}

function renderPage(component: React.ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <SessionProvider>
        <MemoryRouter initialEntries={['/']}>{component}</MemoryRouter>
      </SessionProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Phase 6 pages', () => {
  it('LocationsPage renders empty state and can switch to tree view', async () => {
    mockSession([PERMISSIONS.locationsManage], 'org_admin');
    renderPage(<LocationsPage />);
    expect(await screen.findByRole('heading', { name: /locations/i })).toBeInTheDocument();
    expect(await screen.findByText(/no locations yet/i)).toBeInTheDocument();

    await userEvent.click(await screen.findByRole('button', { name: /tree view/i }));
    expect(await screen.findByText(/location tree/i)).toBeInTheDocument();
    expect(await screen.findByText(/0 locations total/i)).toBeInTheDocument();
  });

  it('LocationsPage shows no-access state without permission', async () => {
    mockSession([], 'requester');
    renderPage(<LocationsPage />);
    expect(
      await screen.findByText(/locations are not available for your role/i),
    ).toBeInTheDocument();
  });

  it('AssetsPage renders empty state', async () => {
    mockSession([PERMISSIONS.assetsView, PERMISSIONS.assetsManage], 'org_admin');
    renderPage(<AssetsPage />);
    expect(await screen.findByRole('heading', { name: /assets/i })).toBeInTheDocument();
    expect(await screen.findByText(/no assets yet/i)).toBeInTheDocument();
  });

  it('AssetsPage shows no-access state without permission', async () => {
    mockSession([], 'requester');
    renderPage(<AssetsPage />);
    expect(await screen.findByText(/assets are not available for your role/i)).toBeInTheDocument();
  });

  it('PreventiveMaintenancePage renders schedules tab', async () => {
    mockSession([PERMISSIONS.schedulesManage], 'org_admin');
    renderPage(<PreventiveMaintenancePage />);
    expect(
      await screen.findByRole('heading', { name: /preventive maintenance/i }),
    ).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /schedules/i })).toBeInTheDocument();
    expect(await screen.findByText(/no schedules yet/i)).toBeInTheDocument();
  });

  it('PreventiveMaintenancePage switches to categories tab', async () => {
    mockSession([PERMISSIONS.schedulesManage], 'org_admin');
    renderPage(<PreventiveMaintenancePage />);
    await userEvent.click(await screen.findByRole('button', { name: /categories/i }));
    expect(await screen.findByText(/no categories yet/i)).toBeInTheDocument();
  });

  it('PreventiveMaintenancePage switches to SLA policies tab', async () => {
    mockSession([PERMISSIONS.schedulesManage], 'org_admin');
    renderPage(<PreventiveMaintenancePage />);
    await userEvent.click(await screen.findByRole('button', { name: /sla policies/i }));
    expect(await screen.findByText(/no sla policies yet/i)).toBeInTheDocument();
  });

  it('PreventiveMaintenancePage shows no-access state without permission', async () => {
    mockSession([], 'requester');
    renderPage(<PreventiveMaintenancePage />);
    expect(
      await screen.findByText(/preventive maintenance is not available for your role/i),
    ).toBeInTheDocument();
  });
});
