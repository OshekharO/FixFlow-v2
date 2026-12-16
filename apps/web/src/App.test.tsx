import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from './App';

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

const meBody = {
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
      { id: ORG_ID, name: 'Acme Facilities', slug: 'acme', role: 'org_admin', status: 'active' },
    ],
  },
};

const tenantBody = {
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
      role: 'org_admin',
      status: 'active',
      email: 'alex@example.com',
      name: 'Alex Rivera',
      joinedAt: NOW,
      createdAt: NOW,
      updatedAt: NOW,
    },
    permissions: ['organization.read'],
    superAdminView: false,
  },
};

function mockApi({ authed = true }: { authed?: boolean } = {}) {
  let signedIn = authed;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/auth/sign-out')) {
        signedIn = false;
        return jsonResponse({});
      }
      if (url.includes('/api/v1/me')) {
        return signedIn
          ? jsonResponse(meBody)
          : jsonResponse({ error: { code: 'unauthenticated', message: 'Sign in required' } }, 401);
      }
      if (url.includes('/api/v1/organization')) {
        return signedIn
          ? jsonResponse(tenantBody)
          : jsonResponse({ error: { code: 'unauthenticated', message: 'Sign in required' } }, 401);
      }
      if (url.includes('/api/v1/health')) {
        return jsonResponse({
          data: {
            status: 'ok',
            service: 'FixFlow API',
            version: '0.1.0',
            timestamp: NOW,
          },
        });
      }
      if (url.includes('/api/v1/ready')) {
        return jsonResponse(
          {
            data: {
              status: 'not_ready',
              service: 'FixFlow API',
              version: '0.1.0',
              timestamp: NOW,
              checks: { database: 'not_configured', storage: 'not_configured' },
            },
          },
          503,
        );
      }
      return jsonResponse({}, 404);
    }),
  );
}

function renderApp() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  window.localStorage.clear();
  window.history.pushState({}, '', '/');
});

describe('App shell', () => {
  it('renders the FixFlow shell, welcome copy, and deliberate empty state', async () => {
    mockApi();
    renderApp();
    expect(screen.getByText('FixFlow')).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: /welcome to fixflow/i })).toBeInTheDocument();
    expect(await screen.findByText(/no maintenance requests exist yet/i)).toBeInTheDocument();
  });

  it('shows the API connectivity indicator in its connected state', async () => {
    mockApi();
    renderApp();
    expect(await screen.findByText('Connected')).toBeInTheDocument();
    expect(screen.getByText(/FixFlow API v0\.1\.0/)).toBeInTheDocument();
  });

  it('shows database and storage cards as not configured without false metrics', async () => {
    mockApi();
    renderApp();
    expect(await screen.findAllByText('Not configured')).toHaveLength(2);
  });

  it('shows the signed-in user and active organization in the shell', async () => {
    mockApi();
    renderApp();
    expect(
      await screen.findByRole('combobox', { name: /active organization/i }),
    ).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /sign out/i })).toBeInTheDocument();
  });

  it('redirects unauthenticated visitors from / to the login page', async () => {
    mockApi({ authed: false });
    renderApp();
    expect(await screen.findByRole('heading', { name: /sign in to fixflow/i })).toBeInTheDocument();
  });

  it('signing out returns to the login page (Phase 2.1 browser regression)', async () => {
    mockApi();
    renderApp();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /sign out/i }));
    expect(await screen.findByRole('heading', { name: /sign in to fixflow/i })).toBeInTheDocument();
  });
});
