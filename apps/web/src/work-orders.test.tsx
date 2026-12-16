import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import WorkOrdersPage from './routes/work-orders/WorkOrdersPage';
import WorkOrderDetailPage from './routes/work-orders/WorkOrderDetailPage';
import TechniciansPage from './routes/work-orders/TechniciansPage';
import RequestDetailPage from './routes/requests/RequestDetailPage';

/**
 * Phase 5 work-order pages (jsdom, mocked fetch + mocked session):
 * list rendering and search, detail actions derived from the shared
 * lifecycle matrix (including separation of duties on verification),
 * completion submission shape, request-to-work-order conversion, and
 * the derived technician directory. The API remains authoritative;
 * these tests pin the offered actions and request shapes sent.
 */

const ORG_ID = '22222222-2222-4222-8222-222222222222';
const WO_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const REQUEST_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const REQUESTER_MEMBER_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const MANAGER_MEMBER_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const TECH_MEMBER_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const NOW = '2026-01-01T00:00:00.000Z';

const MANAGER_PERMISSIONS = [
  'organization.read',
  'organization.members.read',
  'requests.view',
  'requests.assign',
  'requests.view_internal_notes',
  'work_orders.view',
  'work_orders.update',
  'work_orders.assign',
  'work_orders.complete',
  'work_orders.verify',
  'work_orders.convert',
  'work_orders.cancel',
  'technicians.view',
];

const TECH_PERMISSIONS = [
  'organization.read',
  'requests.view',
  'work_orders.view',
  'work_orders.update',
  'work_orders.complete',
];

const sessionState = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }));

vi.mock('@/lib/session', () => ({
  useSession: () => sessionState.current,
}));

function setSession(permissions: string[], membershipId: string) {
  sessionState.current = {
    status: 'authed',
    user: {
      id: 'user-1',
      email: 'alex@example.com',
      name: 'Alex Rivera',
      platformRole: 'user',
      deactivated: false,
    },
    organizations: [],
    currentOrg: {
      id: ORG_ID,
      name: 'Acme Facilities',
      slug: 'acme',
      role: 'org_admin',
      status: 'active',
    },
    currentOrgId: ORG_ID,
    tenant: {
      organization: {
        id: ORG_ID,
        name: 'Acme Facilities',
        slug: 'acme',
        status: 'active',
        createdAt: NOW,
        updatedAt: NOW,
      },
      membership: {
        id: membershipId,
        organizationId: ORG_ID,
        userId: 'user-1',
        role: 'org_admin',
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
    isTenantLoading: false,
    permissions,
    isSuperAdmin: false,
    hasPermission: (permission: string) => permissions.includes(permission),
    switchOrganization: async () => undefined,
    signOut: async () => undefined,
    refreshSession: async () => undefined,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function workOrderJson(overrides: Record<string, unknown> = {}) {
  return {
    id: WO_ID,
    organizationId: ORG_ID,
    number: 'WO-000001',
    requestId: REQUEST_ID,
    requestNumber: 'REQ-000001',
    title: 'Broken heater',
    description: 'Replace the igniter and test heat output',
    category: 'hvac',
    priority: 'high',
    status: 'assigned',
    version: 2,
    assigneeMembershipId: TECH_MEMBER_ID,
    assigneeName: 'Tom Tech',
    requesterMembershipId: REQUESTER_MEMBER_ID,
    requesterName: 'Rae Requester',
    createdByMembershipId: MANAGER_MEMBER_ID,
    createdByName: 'Fran Manager',
    assetId: null,
    locationId: null,
    maintenanceScheduleId: null,
    source: null,
    dueDate: null,
    startedAt: null,
    completionSubmittedAt: null,
    completionSummary: null,
    verifiedAt: null,
    closedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function approvedRequestJson() {
  return {
    id: REQUEST_ID,
    organizationId: ORG_ID,
    number: 'REQ-000001',
    title: 'Broken heater',
    description: 'Office heater stopped working',
    category: 'hvac',
    priority: 'high',
    status: 'approved',
    version: 3,
    requesterMembershipId: REQUESTER_MEMBER_ID,
    assigneeMembershipId: null,
    requesterName: 'Rae Requester',
    assigneeName: null,
    workOrderId: null,
    completedAt: null,
    verifiedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

interface CapturedCall {
  url: string;
  method: string;
  body: Record<string, unknown> | null;
}

function mockFetch(
  captured: CapturedCall[],
  options: { detailStatus?: number; workOrder?: Record<string, unknown> } = {},
) {
  const wo = options.workOrder ?? workOrderJson();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
      captured.push({ url, method, body });

      if (url.startsWith('/api/v1/technicians')) {
        return jsonResponse({
          data: {
            items: [
              {
                membershipId: TECH_MEMBER_ID,
                userId: '99999999-9999-4999-8999-999999999999',
                name: 'Tom Tech',
                email: 'tech@example.com',
                role: 'technician',
                status: 'active',
                eligible: true,
                activeWorkOrders: 1,
                inProgressWorkOrders: 1,
              },
              {
                membershipId: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
                userId: '88888888-8888-4888-8888-888888888888',
                name: 'Sue Suspended',
                email: 'sue@example.com',
                role: 'technician',
                status: 'suspended',
                eligible: false,
                activeWorkOrders: 0,
                inProgressWorkOrders: 0,
              },
            ],
          },
        });
      }
      if (url.includes('/api/v1/organization/members')) {
        return jsonResponse({
          data: [
            {
              id: TECH_MEMBER_ID,
              organizationId: ORG_ID,
              userId: 'tech-user',
              role: 'technician',
              status: 'active',
              email: 'tech@example.com',
              name: 'Tom Tech',
              joinedAt: NOW,
              createdAt: NOW,
              updatedAt: NOW,
            },
          ],
        });
      }
      if (url.includes(`/work-orders/${WO_ID}/completion`) && method === 'GET') {
        return jsonResponse({ data: [] });
      }
      if (url.includes(`/work-orders/${WO_ID}/completion`) && method === 'POST') {
        return jsonResponse({
          data: workOrderJson({ status: 'completed_pending_verification', version: 4 }),
        });
      }
      if (url.includes(`/work-orders/${WO_ID}/comments`) && method === 'GET') {
        return jsonResponse({ data: [] });
      }
      if (url.includes(`/work-orders/${WO_ID}/comments`) && method === 'POST') {
        return jsonResponse(
          {
            data: {
              id: '11111111-1111-4111-8111-111111111111',
              organizationId: ORG_ID,
              workOrderId: WO_ID,
              authorMembershipId: MANAGER_MEMBER_ID,
              authorName: 'Fran Manager',
              visibility: body?.visibility ?? 'public',
              body: body?.body ?? '',
              createdAt: NOW,
            },
          },
          201,
        );
      }
      if (url.includes(`/work-orders/${WO_ID}/activity`)) {
        return jsonResponse({
          data: [
            {
              id: '22222222-2222-4222-8222-222222222222',
              action: 'work_order.created',
              actorMembershipId: MANAGER_MEMBER_ID,
              actorName: 'Fran Manager',
              metadata: {},
              createdAt: NOW,
            },
          ],
        });
      }
      if (url.includes(`/work-orders/${WO_ID}/assignment`)) {
        return jsonResponse({
          data: workOrderJson({ version: 3 }),
        });
      }
      if (url.includes(`/work-orders/${WO_ID}/transitions`)) {
        return jsonResponse({ data: workOrderJson({ version: 3 }) });
      }
      if (url.includes(`/requests/${REQUEST_ID}/work-order`) && method === 'POST') {
        return jsonResponse({ data: workOrderJson({ status: 'open', version: 1 }) }, 201);
      }
      if (url.startsWith('/api/v1/requests') && method === 'GET' && url.includes('/comments')) {
        return jsonResponse({ data: [] });
      }
      if (url.startsWith('/api/v1/requests') && method === 'GET' && url.includes('/activity')) {
        return jsonResponse({ data: [] });
      }
      if (url.includes(`/work-orders/${WO_ID}`) && method === 'GET') {
        if (options.detailStatus && options.detailStatus !== 200) {
          return jsonResponse(
            { error: { code: 'not_found', message: 'Work order not found' } },
            options.detailStatus,
          );
        }
        return jsonResponse({ data: wo });
      }
      if (url.startsWith('/api/v1/work-orders') && method === 'GET') {
        return jsonResponse({ data: { items: [wo], total: 1, limit: 20, offset: 0 } });
      }
      if (url.includes(`/requests/${REQUEST_ID}`) && method === 'GET') {
        return jsonResponse({ data: approvedRequestJson() });
      }
      return jsonResponse({ error: { code: 'not_found', message: 'Not found' } }, 404);
    }),
  );
}

function renderAt(path: string, element: React.ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/work-orders" element={element} />
          <Route path="/work-orders/:workOrderId" element={element} />
          <Route path="/technicians" element={element} />
          <Route path="/requests/:requestId" element={element} />
          <Route path="/work-orders/:workOrderId" element={<p>Work order detail stub</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('WorkOrdersPage', () => {
  let captured: CapturedCall[];

  beforeEach(() => {
    captured = [];
    setSession(MANAGER_PERMISSIONS, MANAGER_MEMBER_ID);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders persisted rows with number, badges, and people', async () => {
    mockFetch(captured);
    renderAt('/work-orders', <WorkOrdersPage />);
    expect(await screen.findByText('WO-000001')).toBeInTheDocument();
    expect(screen.getByText('Broken heater')).toBeInTheDocument();
    expect(screen.getByText(/Assigned to Tom Tech/)).toBeInTheDocument();
    expect(screen.getAllByText('Assigned').length).toBeGreaterThan(0);
  });

  it('sends search text to the API as the q filter', async () => {
    mockFetch(captured);
    const user = userEvent.setup();
    renderAt('/work-orders', <WorkOrdersPage />);
    await screen.findByText('WO-000001');
    await user.type(screen.getByLabelText('Search'), 'WO-000001');
    await waitFor(() => {
      expect(captured.some((call) => call.url.includes('q=WO-000001'))).toBe(true);
    });
  });
});

describe('WorkOrderDetailPage', () => {
  let captured: CapturedCall[];

  beforeEach(() => {
    captured = [];
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('manager sees start-work for an assigned work order and sends the transition', async () => {
    setSession(MANAGER_PERMISSIONS, MANAGER_MEMBER_ID);
    mockFetch(captured);
    const user = userEvent.setup();
    renderAt(`/work-orders/${WO_ID}`, <WorkOrderDetailPage />);

    expect(await screen.findByRole('button', { name: 'Start work' })).toBeInTheDocument();
    expect(await screen.findByText('Work order created')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Start work' }));
    await waitFor(() => {
      expect(captured.some((call) => call.url.includes('/transitions'))).toBe(true);
    });
    const transition = captured.find((call) => call.url.includes('/transitions'));
    expect(transition?.body).toMatchObject({ action: 'start_work', expectedVersion: 2 });
  });

  it('assigned technician submits a completion summary from in-progress work', async () => {
    setSession(TECH_PERMISSIONS, TECH_MEMBER_ID);
    mockFetch(captured, {
      workOrder: workOrderJson({ status: 'in_progress', version: 3, startedAt: NOW }),
    });
    const user = userEvent.setup();
    renderAt(`/work-orders/${WO_ID}`, <WorkOrderDetailPage />);

    await user.type(
      await screen.findByLabelText('Completion summary'),
      'Replaced igniter; heat restored',
    );
    await user.click(screen.getByRole('button', { name: 'Submit for verification' }));
    await waitFor(() => {
      expect(
        captured.some((call) => call.url.includes('/completion') && call.method === 'POST'),
      ).toBe(true);
    });
    const completion = captured.find(
      (call) => call.url.includes('/completion') && call.method === 'POST',
    );
    expect(completion?.body).toMatchObject({
      summary: 'Replaced igniter; heat restored',
      expectedVersion: 3,
    });
  });

  it('hides verification from the assignee even with verify permission (separation of duties)', async () => {
    const techWithVerify = [...TECH_PERMISSIONS, 'work_orders.verify'];
    setSession(techWithVerify, TECH_MEMBER_ID);
    mockFetch(captured, {
      workOrder: workOrderJson({
        status: 'completed_pending_verification',
        version: 4,
        completionSubmittedAt: NOW,
        completionSummary: 'Done',
      }),
    });
    renderAt(`/work-orders/${WO_ID}`, <WorkOrderDetailPage />);
    await screen.findByText('WO-000001');
    expect(screen.queryByRole('button', { name: 'Verify and close' })).not.toBeInTheDocument();
  });

  it('offers verification to a non-assignee manager', async () => {
    setSession(MANAGER_PERMISSIONS, MANAGER_MEMBER_ID);
    mockFetch(captured, {
      workOrder: workOrderJson({
        status: 'completed_pending_verification',
        version: 4,
        completionSubmittedAt: NOW,
        completionSummary: 'Done',
      }),
    });
    renderAt(`/work-orders/${WO_ID}`, <WorkOrderDetailPage />);
    expect(await screen.findByRole('button', { name: 'Verify and close' })).toBeInTheDocument();
  });

  it('renders a non-disclosing not-found state on 404', async () => {
    setSession(MANAGER_PERMISSIONS, MANAGER_MEMBER_ID);
    mockFetch(captured, { detailStatus: 404 });
    renderAt(`/work-orders/${WO_ID}`, <WorkOrderDetailPage />);
    expect(await screen.findByText('Work order not found')).toBeInTheDocument();
  });
});

describe('Request conversion from RequestDetailPage', () => {
  let captured: CapturedCall[];

  beforeEach(() => {
    captured = [];
    setSession(MANAGER_PERMISSIONS, MANAGER_MEMBER_ID);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('creates a work order from an approved request and navigates to it', async () => {
    mockFetch(captured);
    const user = userEvent.setup();
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[`/requests/${REQUEST_ID}`]}>
          <Routes>
            <Route path="/requests/:requestId" element={<RequestDetailPage />} />
            <Route path="/work-orders/:workOrderId" element={<p>Work order detail stub</p>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(await screen.findByRole('button', { name: 'Create work order' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Create work order' }));

    await waitFor(() => {
      expect(
        captured.some(
          (call) =>
            call.url.includes(`/requests/${REQUEST_ID}/work-order`) && call.method === 'POST',
        ),
      ).toBe(true);
    });
    const conversion = captured.find((call) => call.url.includes('/work-order'));
    expect(conversion?.body).toMatchObject({ expectedVersion: 3 });
    expect(await screen.findByText('Work order detail stub')).toBeInTheDocument();
  });
});

describe('TechniciansPage', () => {
  let captured: CapturedCall[];

  beforeEach(() => {
    captured = [];
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders derived entries with eligibility and workload counts', async () => {
    setSession(MANAGER_PERMISSIONS, MANAGER_MEMBER_ID);
    mockFetch(captured);
    renderAt('/technicians', <TechniciansPage />);
    expect(await screen.findByText('Tom Tech')).toBeInTheDocument();
    expect(screen.getByText(/Eligible for assignment/)).toBeInTheDocument();
    expect(screen.getByText(/1 active job · 1 in progress/)).toBeInTheDocument();
    expect(screen.getByText('Sue Suspended')).toBeInTheDocument();
    expect(screen.getByText(/Not eligible/)).toBeInTheDocument();
  });

  it('shows an unavailable state without the technicians.view permission', async () => {
    setSession(TECH_PERMISSIONS, TECH_MEMBER_ID);
    mockFetch(captured);
    renderAt('/technicians', <TechniciansPage />);
    expect(
      await screen.findByText('Technicians are not available for your role'),
    ).toBeInTheDocument();
    expect(captured.some((call) => call.url.includes('/api/v1/technicians'))).toBe(false);
  });
});
