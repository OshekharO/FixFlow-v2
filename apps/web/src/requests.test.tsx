import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import RequestsPage from './routes/requests/RequestsPage';
import NewRequestPage from './routes/requests/NewRequestPage';
import RequestDetailPage from './routes/requests/RequestDetailPage';

/**
 * Phase 4 request pages (jsdom, mocked fetch + mocked session): list
 * rendering from persisted payloads, create validation/submission, and
 * detail actions derived from the shared lifecycle matrix (the API
 * remains authoritative; these tests pin the offered actions and the
 * request shapes sent).
 */

const ORG_ID = '22222222-2222-4222-8222-222222222222';
const REQUEST_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const REQUESTER_MEMBER_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const MANAGER_MEMBER_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const TECH_MEMBER_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const NOW = '2026-01-01T00:00:00.000Z';

const MANAGER_PERMISSIONS = [
  'organization.read',
  'requests.view',
  'requests.create',
  'requests.update',
  'requests.review',
  'requests.approve',
  'requests.reject',
  'requests.assign',
  'requests.change_priority',
  'requests.reopen',
  'requests.view_internal_notes',
  'requests.cancel',
  'requests.comment',
  'requests.verify',
];

const REQUESTER_PERMISSIONS = [
  'organization.read',
  'requests.view',
  'requests.create',
  'requests.update',
  'requests.cancel',
  'requests.comment',
  'requests.verify',
  'requests.reopen',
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

function requestJson(overrides: Record<string, unknown> = {}) {
  return {
    id: REQUEST_ID,
    organizationId: ORG_ID,
    number: 'REQ-000001',
    title: 'Leaky tap',
    description: 'Kitchen tap drips all night',
    category: 'plumbing',
    priority: 'medium',
    status: 'submitted',
    version: 1,
    requesterMembershipId: REQUESTER_MEMBER_ID,
    assigneeMembershipId: null,
    requesterName: 'Rae Requester',
    assigneeName: null,
    workOrderId: null,
    completedAt: null,
    verifiedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

interface CapturedCall {
  url: string;
  method: string;
  body: Record<string, unknown> | null;
}

function mockFetch(
  captured: CapturedCall[],
  options: { detailStatus?: number; listItems?: unknown[] } = {},
) {
  const detailStatus = options.detailStatus ?? 200;
  const listItems = options.listItems ?? [requestJson()];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
      captured.push({ url, method, body });
      if (url.startsWith('/api/v1/requests') && method === 'GET' && url.includes('/comments')) {
        return jsonResponse({ data: [] });
      }
      if (url.startsWith('/api/v1/requests') && method === 'GET' && url.includes('/activity')) {
        return jsonResponse({
          data: [
            {
              id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
              action: 'request.created',
              actorMembershipId: REQUESTER_MEMBER_ID,
              actorName: 'Rae Requester',
              metadata: {},
              createdAt: NOW,
            },
          ],
        });
      }
      if (url.includes('/transitions')) {
        return jsonResponse({ data: requestJson({ status: 'under_review', version: 2 }) });
      }
      if (url.includes('/assignment')) {
        return jsonResponse({
          data: requestJson({
            assigneeMembershipId: TECH_MEMBER_ID,
            assigneeName: 'Tom Tech',
            version: 2,
          }),
        });
      }
      if (url.includes('/comments')) {
        return jsonResponse(
          {
            data: {
              id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
              organizationId: ORG_ID,
              requestId: REQUEST_ID,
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
      if (url.startsWith('/api/v1/requests') && method === 'GET' && url.includes(REQUEST_ID)) {
        if (detailStatus !== 200) {
          return jsonResponse(
            { error: { code: 'not_found', message: 'Request not found' } },
            detailStatus,
          );
        }
        return jsonResponse({ data: requestJson() });
      }
      if (url.startsWith('/api/v1/requests') && method === 'GET') {
        return jsonResponse({
          data: { items: listItems, total: listItems.length, limit: 20, offset: 0 },
        });
      }
      if (url.startsWith('/api/v1/requests') && method === 'POST') {
        return jsonResponse({ data: requestJson({ title: body?.title }) }, 201);
      }
      if (url.startsWith('/api/v1/requests') && method === 'PATCH') {
        return jsonResponse({ data: requestJson({ title: body?.title, version: 2 }) });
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
      return jsonResponse({ error: { code: 'not_found', message: 'Not found' } }, 404);
    }),
  );
}

function renderPage(element: React.ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[`/requests/${REQUEST_ID}`]}>
        <Routes>
          <Route path="/requests/new" element={element} />
          <Route path="/requests/:requestId" element={element} />
          <Route path="/requests" element={element} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('RequestsPage', () => {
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
    renderPage(<RequestsPage />);
    expect(await screen.findByText('REQ-000001')).toBeInTheDocument();
    expect(screen.getByText('Leaky tap')).toBeInTheDocument();
    expect(screen.getAllByText('Submitted').length).toBeGreaterThan(0);
    expect(screen.getByText(/Reported by Rae Requester/)).toBeInTheDocument();
    expect(screen.getByText(/Unassigned/)).toBeInTheDocument();
  });

  it('shows a deliberate empty state when nothing is persisted yet', async () => {
    mockFetch(captured, { listItems: [] });
    renderPage(<RequestsPage />);
    expect(await screen.findByText('No requests yet')).toBeInTheDocument();
  });

  it('sends search text to the API as the q filter', async () => {
    mockFetch(captured);
    const user = userEvent.setup();
    renderPage(<RequestsPage />);
    await screen.findByText('REQ-000001');
    await user.type(screen.getByLabelText('Search'), 'leak');
    await waitFor(() => {
      expect(captured.some((call) => call.url.includes('q=leak'))).toBe(true);
    });
  });
});

describe('NewRequestPage', () => {
  let captured: CapturedCall[];

  beforeEach(() => {
    captured = [];
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('validates locally, then submits the shared-schema payload', async () => {
    setSession(REQUESTER_PERMISSIONS, REQUESTER_MEMBER_ID);
    mockFetch(captured);
    const user = userEvent.setup();
    renderPage(<NewRequestPage />);

    await user.click(screen.getByRole('button', { name: 'Submit request' }));
    expect(await screen.findAllByRole('alert')).toHaveLength(2);

    await user.type(screen.getByLabelText('Title'), 'Dripping valve');
    await user.type(screen.getByLabelText('Description'), 'Valve drips slowly in the basement');
    await user.click(screen.getByRole('button', { name: 'Submit request' }));

    await waitFor(() => {
      expect(captured.some((call) => call.method === 'POST')).toBe(true);
    });
    const post = captured.find((call) => call.method === 'POST');
    expect(post?.body).toMatchObject({
      title: 'Dripping valve',
      category: 'general',
      priority: 'medium',
    });
  });

  it('disables the critical option without the change-priority permission', async () => {
    setSession(REQUESTER_PERMISSIONS, REQUESTER_MEMBER_ID);
    mockFetch(captured);
    renderPage(<NewRequestPage />);
    const critical = await screen.findByRole('option', { name: /Critical/ });
    expect(critical).toHaveProperty('disabled', true);
  });
});

describe('RequestDetailPage', () => {
  let captured: CapturedCall[];

  beforeEach(() => {
    captured = [];
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('manager sees matrix actions for a submitted request and can start review', async () => {
    setSession(MANAGER_PERMISSIONS, MANAGER_MEMBER_ID);
    mockFetch(captured);
    const user = userEvent.setup();
    renderPage(<RequestDetailPage />);

    expect(await screen.findByRole('button', { name: 'Start review' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel request' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Approve$/ })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Visibility')).toBeInTheDocument();
    expect(await screen.findByText('Request submitted')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Start review' }));
    await waitFor(() => {
      expect(captured.some((call) => call.url.includes('/transitions'))).toBe(true);
    });
    const transition = captured.find((call) => call.url.includes('/transitions'));
    expect(transition?.body).toMatchObject({ action: 'start_review', expectedVersion: 1 });
  });

  it('requester sees only cancel, no internal visibility choice, and can comment publicly', async () => {
    setSession(REQUESTER_PERMISSIONS, REQUESTER_MEMBER_ID);
    mockFetch(captured);
    const user = userEvent.setup();
    renderPage(<RequestDetailPage />);

    expect(await screen.findByRole('button', { name: 'Cancel request' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Start review' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Visibility')).not.toBeInTheDocument();

    await user.type(screen.getByLabelText('Add a comment'), 'Any update?');
    await user.click(screen.getByRole('button', { name: 'Post comment' }));
    await waitFor(() => {
      expect(
        captured.some((call) => call.url.includes('/comments') && call.method === 'POST'),
      ).toBe(true);
    });
    const comment = captured.find(
      (call) => call.url.includes('/comments') && call.method === 'POST',
    );
    expect(comment?.body).toMatchObject({ body: 'Any update?', visibility: 'public' });
  });

  it('destructive actions require an inline confirmation', async () => {
    setSession(MANAGER_PERMISSIONS, MANAGER_MEMBER_ID);
    mockFetch(captured);
    const user = userEvent.setup();
    renderPage(<RequestDetailPage />);

    await user.click(await screen.findByRole('button', { name: 'Cancel request' }));
    expect(captured.some((call) => call.url.includes('/transitions'))).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Yes, cancel request' }));
    await waitFor(() => {
      const transition = captured.find((call) => call.url.includes('/transitions'));
      expect(transition?.body).toMatchObject({ action: 'cancel' });
    });
  });

  it('renders a non-disclosing not-found state on 404', async () => {
    setSession(MANAGER_PERMISSIONS, MANAGER_MEMBER_ID);
    mockFetch(captured, { detailStatus: 404 });
    renderPage(<RequestDetailPage />);
    expect(await screen.findByText('Request not found')).toBeInTheDocument();
  });
});
