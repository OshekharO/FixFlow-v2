import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PERMISSIONS } from '@fixflow/shared';
import { SessionProvider } from '@/lib/session';
import { ComingSoonPage } from './ComingSoonPage';
import { Hammer } from 'lucide-react';

/**
 * Phase 3: future-module placeholder pages are permission-gated even
 * for direct URL access — roles without the module permission see a
 * permission-denied state, never module content or data.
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
      return jsonResponse({}, 404);
    }),
  );
}

function renderComingSoon() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <SessionProvider>
        <MemoryRouter initialEntries={['/work-orders']}>
          <Routes>
            <Route
              path="/work-orders"
              element={
                <ComingSoonPage
                  title="Work Orders"
                  description="Planned work resulting from approved requests."
                  phase="Phase 5"
                  icon={Hammer}
                  permission={PERMISSIONS.workOrdersView}
                />
              }
            />
          </Routes>
        </MemoryRouter>
      </SessionProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('ComingSoonPage permission gate', () => {
  it('shows the honest placeholder to a permitted role', async () => {
    mockSession(['organization.read', 'work_orders.view'], 'technician');
    renderComingSoon();
    expect(await screen.findByText(/work orders is not yet available/i)).toBeInTheDocument();
    expect(screen.getByText('Phase 5')).toBeInTheDocument();
  });

  it('shows permission-denied to a role without the module permission', async () => {
    // organization.read only — no work_orders.view.
    mockSession(['organization.read'], 'requester');
    renderComingSoon();
    expect(await screen.findByText(/access not available/i)).toBeInTheDocument();
    expect(screen.queryByText(/work orders is not yet available/i)).toBeNull();
  });
});
