import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from './App';

/**
 * Phase 3 shell/dashboard tests (jsdom, mocked fetch): overview renders
 * only persisted-data summaries, navigation is permission-filtered by
 * role, error/zero-org states are deliberate, and switching organizations
 * replaces dashboard data instead of retaining the previous tenant's.
 */

const USER_ID = '11111111-1111-4111-8111-111111111111';
const ORG_ID = '22222222-2222-4222-8222-222222222222';
const ORG2_ID = '44444444-4444-4444-8444-444444444444';
const MEMBERSHIP_ID = '33333333-3333-4333-8333-333333333333';
const MEMBERSHIP2_ID = '55555555-5555-4555-8555-555555555555';
const AUDIT_ID = '66666666-6666-4666-8666-666666666666';
const PLATFORM_ORG_ID = '79a17c85-d6f6-4ef5-a223-f47b504d8f14';
const NOW = '2026-01-01T00:00:00.000Z';

const platformOrganizationJson = {
  id: PLATFORM_ORG_ID,
  name: 'Ganpat University',
  slug: 'ganpat-university',
  status: 'active',
  membershipCount: 3,
  createdAt: NOW,
  updatedAt: NOW,
  suspendedAt: null,
  suspensionReason: null,
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const ADMIN_PERMISSIONS = [
  'organization.read',
  'organization.settings.manage',
  'organization.members.read',
  'organization.members.manage',
  'organization.audit.view',
  'requests.view',
  'work_orders.view',
  'technicians.view',
  'assets.view',
  'schedules.manage',
  'analytics.view',
];

const REQUESTER_PERMISSIONS = [
  'organization.read',
  'requests.view',
  'requests.create',
  'work_orders.view',
  'assets.view',
];

function organizationJson(id: string, name: string, slug: string) {
  return { id, name, slug, status: 'active', createdAt: NOW, updatedAt: NOW };
}

function membershipJson(id: string, organizationId: string, role: string) {
  return {
    id,
    organizationId,
    userId: USER_ID,
    role,
    status: 'active',
    email: 'alex@example.com',
    name: 'Alex Rivera',
    joinedAt: NOW,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

interface MockOptions {
  authed?: boolean;
  role?: string;
  platformRole?: string;
  permissions?: string[];
  orgs?: 'single' | 'dual' | 'none';
  dashboardStatus?: number;
  platformOrganizations?: boolean;
}

function mockApi({
  authed = true,
  role = 'org_admin',
  platformRole = 'user',
  permissions,
  orgs = 'single',
  dashboardStatus = 200,
  platformOrganizations = false,
}: MockOptions = {}) {
  let signedIn = authed;
  const effectivePermissions =
    permissions ?? (role === 'requester' ? REQUESTER_PERMISSIONS : ADMIN_PERMISSIONS);

  const organizations =
    orgs === 'none'
      ? []
      : [
          {
            id: ORG_ID,
            name: 'Acme Facilities',
            slug: 'acme',
            role,
            status: 'active',
          },
          ...(orgs === 'dual'
            ? [
                {
                  id: ORG2_ID,
                  name: 'Beta Properties',
                  slug: 'beta',
                  role: 'requester',
                  status: 'active',
                },
              ]
            : []),
        ];

  const meBody = {
    data: {
      user: {
        id: USER_ID,
        email: 'alex@example.com',
        name: 'Alex Rivera',
        emailVerified: true,
        platformRole,
        deactivated: false,
      },
      organizations,
    },
  };

  const tenantFor = (orgId: string) =>
    orgId === ORG2_ID
      ? {
          data: {
            organization: organizationJson(ORG2_ID, 'Beta Properties', 'beta'),
            membership: membershipJson(MEMBERSHIP2_ID, ORG2_ID, 'requester'),
            permissions: REQUESTER_PERMISSIONS,
            superAdminView: false,
          },
        }
      : {
          data: {
            organization: organizationJson(ORG_ID, 'Acme Facilities', 'acme'),
            membership: membershipJson(MEMBERSHIP_ID, ORG_ID, role),
            permissions: effectivePermissions,
            superAdminView: false,
          },
        };

  const dashboardFor = (orgId: string) =>
    orgId === ORG2_ID
      ? {
          data: {
            organization: organizationJson(ORG2_ID, 'Beta Properties', 'beta'),
            membership: membershipJson(MEMBERSHIP2_ID, ORG2_ID, 'requester'),
            superAdminView: false,
            // Requester lacks members.read/audit.view: slices are null.
            memberCount: null,
            recentActivity: null,
            slaMetrics: null,
            notificationMetrics: null,
            requestCounts: { open: 0, awaitingReview: 0, inProgress: 0, resolved: 0 },
            workOrderCounts: {
              open: 0,
              inProgress: 0,
              onHold: 0,
              pendingVerification: 0,
              unassigned: 0,
              mine: 0,
            },
          },
        }
      : {
          data: {
            organization: organizationJson(ORG_ID, 'Acme Facilities', 'acme'),
            membership: membershipJson(MEMBERSHIP_ID, ORG_ID, role),
            superAdminView: false,
            // Mirror the server: slices are null without the permission.
            memberCount: effectivePermissions.includes('organization.members.read') ? 2 : null,
            requestCounts: effectivePermissions.includes('requests.view')
              ? { open: 3, awaitingReview: 1, inProgress: 1, resolved: 1 }
              : null,
            workOrderCounts: effectivePermissions.includes('work_orders.view')
              ? {
                  open: 2,
                  inProgress: 1,
                  onHold: 0,
                  pendingVerification: 1,
                  unassigned: 1,
                  mine: 0,
                }
              : null,
            recentActivity: effectivePermissions.includes('organization.audit.view')
              ? [
                  {
                    id: AUDIT_ID,
                    organizationId: ORG_ID,
                    actorUserId: USER_ID,
                    action: 'organization.created',
                    entityType: 'organization',
                    entityId: ORG_ID,
                    metadata: {},
                    createdAt: NOW,
                  },
                ]
              : null,
            slaMetrics: null,
            notificationMetrics: null,
          },
        };

  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const headers = (init?.headers ?? {}) as Record<string, string>;
      const orgHeader = headers['x-organization-id'] ?? ORG_ID;
      if (url.includes('/api/v1/auth/sign-out')) {
        signedIn = false;
        return jsonResponse({});
      }
      if (url.includes('/api/v1/me')) {
        return signedIn
          ? jsonResponse(meBody)
          : jsonResponse({ error: { code: 'unauthenticated', message: 'Sign in required' } }, 401);
      }
      if (url.includes('/api/v1/dashboard/overview')) {
        if (!signedIn) {
          return jsonResponse(
            { error: { code: 'unauthenticated', message: 'Sign in required' } },
            401,
          );
        }
        if (dashboardStatus !== 200) {
          return jsonResponse(
            { error: { code: 'internal_error', message: 'Internal server error' } },
            dashboardStatus,
          );
        }
        return jsonResponse(dashboardFor(orgHeader));
      }
      if (url.includes('/api/v1/organizations/switch')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { organizationId?: string };
        const target = body.organizationId === ORG2_ID ? ORG2_ID : ORG_ID;
        return jsonResponse({
          data: {
            organization:
              target === ORG2_ID
                ? organizationJson(ORG2_ID, 'Beta Properties', 'beta')
                : organizationJson(ORG_ID, 'Acme Facilities', 'acme'),
            membership:
              target === ORG2_ID
                ? membershipJson(MEMBERSHIP2_ID, ORG2_ID, 'requester')
                : membershipJson(MEMBERSHIP_ID, ORG_ID, role),
            superAdminView: false,
          },
        });
      }
      if (url.includes('/api/v1/organization')) {
        return signedIn
          ? jsonResponse(tenantFor(orgHeader))
          : jsonResponse({ error: { code: 'unauthenticated', message: 'Sign in required' } }, 401);
      }
      if (url.includes('/api/v1/platform/organizations')) {
        return jsonResponse({
          data: {
            organizations: platformOrganizations ? [platformOrganizationJson] : [],
          },
        });
      }
      if (url.includes('/api/v1/platform/overview')) {
        return jsonResponse({
          data: {
            totalOrganizations: 1,
            activeOrganizations: 1,
            suspendedOrganizations: 0,
            totalUsers: 10,
            activeMemberships: 3,
            pendingInvitations: 0,
          },
        });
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
  it('renders the FixFlow shell, overview heading, and persisted-data summary', async () => {
    mockApi();
    renderApp();
    expect(screen.getByText('FixFlow')).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: /overview/i })).toBeInTheDocument();
    // Genuine persisted slices only: member count caption + audit activity.
    expect(await screen.findByText(/persisted membership records/i)).toBeInTheDocument();
    expect(await screen.findByText(/organization created/i)).toBeInTheDocument();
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

  it('shows the organization switcher and account menu in the shell', async () => {
    mockApi();
    renderApp();
    expect(
      await screen.findByRole('combobox', { name: /active organization/i }),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole('button', { name: /account menu for alex rivera/i }),
    ).toBeInTheDocument();
  });

  it('redirects unauthenticated visitors from / to the login page', async () => {
    mockApi({ authed: false });
    renderApp();
    expect(await screen.findByRole('heading', { name: /sign in to fixflow/i })).toBeInTheDocument();
  });

  it('signing out via the account menu returns to the login page (Phase 2.1 regression)', async () => {
    mockApi();
    renderApp();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /account menu for alex rivera/i }));
    await user.click(await screen.findByRole('menuitem', { name: /sign out/i }));
    expect(await screen.findByRole('heading', { name: /sign in to fixflow/i })).toBeInTheDocument();
  });

  it('requester navigation hides administration and technician-only entries', async () => {
    mockApi({ role: 'requester' });
    renderApp();
    // Overview must render first (tenant permissions resolve async).
    expect(await screen.findByRole('heading', { name: /overview/i })).toBeInTheDocument();
    expect(
      await screen.findByText(/not visible with your current permissions/i),
    ).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: /requests/i }).length).toBeGreaterThan(0);
    expect(screen.queryByRole('link', { name: /technicians/i })).toBeNull();
    expect(screen.queryByRole('link', { name: /reports & analytics/i })).toBeNull();
    expect(screen.queryByRole('link', { name: /preventive maintenance/i })).toBeNull();
    expect(screen.queryByRole('link', { name: /^organization$/i })).toBeNull();
  });

  it('shows a deliberate error state with retry when the dashboard fails', async () => {
    mockApi({ dashboardStatus: 500 });
    renderApp();
    expect(await screen.findByText(/overview unavailable/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument();
  });

  it('shows the create-organization state for users with no organizations', async () => {
    mockApi({ orgs: 'none' });
    renderApp();
    expect(await screen.findByText(/create your organization/i)).toBeInTheDocument();
  });

  it('gives a super admin with no organization a platform panel and platform navigation', async () => {
    mockApi({ orgs: 'none', platformRole: 'super_admin', platformOrganizations: true });
    renderApp();
    expect(
      await screen.findByText(/Super Admin — platform workspace/i),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole('link', { name: /open platform dashboard/i }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /manage organizations/i })).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: /admin dashboard/i })).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: /admin dashboard/i })).toHaveLength(1);
    expect(screen.getByRole('link', { name: /^organizations(\s+Phase \d+)?$/i })).toBeInTheDocument();
    expect(await screen.findByText(/Ganpat University/i)).toBeInTheDocument();
    expect(screen.queryByText(/organization switcher/i)).toBeNull();
  });

  it('keeps platform navigation for a super admin inside an organization and hides them from upcoming modules', async () => {
    mockApi({ orgs: 'single', platformRole: 'super_admin' });
    renderApp();
    expect(await screen.findByRole('link', { name: /admin dashboard/i })).toBeInTheDocument();
    expect(await screen.findByText(/persisted membership records/i)).toBeInTheDocument();

    const upcoming = screen.getByRole('region', { name: /upcoming modules/i });
    expect(within(upcoming).queryByText(/Admin Dashboard/i)).toBeNull();
    expect(within(upcoming).queryByText(/^Jobs$/i)).toBeNull();
  });

  it('hides platform navigation for organization admins without platform permissions', async () => {
    mockApi({ orgs: 'single', platformRole: 'user' });
    renderApp();
    // Wait for the tenant context so the permission filter is active (while
    // tenant data loads, the shell intentionally shows the full nav).
    expect(await screen.findByText(/persisted membership records/i)).toBeInTheDocument();
    expect(screen.queryAllByRole('link', { name: /admin dashboard/i })).toHaveLength(0);
    expect(screen.queryAllByRole('link', { name: /manage organizations/i })).toHaveLength(0);
  });

  it('switching organizations replaces dashboard data (no stale tenant data)', async () => {
    mockApi({ orgs: 'dual' });
    renderApp();
    const user = userEvent.setup();
    expect(await screen.findByText(/persisted membership records/i)).toBeInTheDocument();

    await user.selectOptions(
      await screen.findByRole('combobox', { name: /active organization/i }),
      ORG2_ID,
    );

    // Beta dashboard: requester slices are unavailable, Acme's are gone.
    expect(
      await screen.findByText(/not visible with your current permissions/i),
    ).toBeInTheDocument();
    expect(screen.queryByText(/persisted membership records/i)).not.toBeInTheDocument();
    expect((await screen.findAllByText(/requester/i)).length).toBeGreaterThan(0);
  });
});
