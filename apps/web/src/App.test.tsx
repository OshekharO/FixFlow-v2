import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from './App';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function mockHealthyApi() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/health')) {
        return jsonResponse({
          data: {
            status: 'ok',
            service: 'FixFlow API',
            version: '0.1.0',
            timestamp: new Date().toISOString(),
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
              timestamp: new Date().toISOString(),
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
});

describe('App shell', () => {
  it('renders the FixFlow shell, welcome copy, and deliberate empty state', async () => {
    mockHealthyApi();
    renderApp();
    expect(screen.getByText('FixFlow')).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: /welcome to fixflow/i })).toBeInTheDocument();
    expect(await screen.findByText(/no maintenance requests exist yet/i)).toBeInTheDocument();
  });

  it('shows the API connectivity indicator in its connected state', async () => {
    mockHealthyApi();
    renderApp();
    expect(await screen.findByText('Connected')).toBeInTheDocument();
    expect(screen.getByText(/FixFlow API v0\.1\.0/)).toBeInTheDocument();
  });

  it('shows database and storage cards as not configured without false metrics', async () => {
    mockHealthyApi();
    renderApp();
    expect(await screen.findAllByText('Not configured')).toHaveLength(2);
  });
});
