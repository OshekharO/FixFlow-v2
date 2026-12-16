import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SessionProvider } from '@/lib/session';
import LoginPage from './LoginPage';

const USER_ID = '11111111-1111-4111-8111-111111111111';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function mockAuthFetch({ passwordOk }: { passwordOk: boolean }) {
  const seen: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      seen.push(url);
      if (url.includes('/api/v1/auth/sign-in/email')) {
        expect(init?.credentials).toBe('include');
        return passwordOk
          ? json({ token: 'must-not-be-stored', user: { id: USER_ID } })
          : json({ code: 'INVALID_EMAIL_OR_PASSWORD', message: 'Invalid email or password' }, 401);
      }
      if (url.includes('/api/v1/me')) {
        if (!passwordOk) {
          return json({ error: { code: 'unauthenticated', message: 'Sign in required' } }, 401);
        }
        return json({
          data: {
            user: {
              id: USER_ID,
              email: 'alex@example.com',
              name: 'Alex Rivera',
              emailVerified: true,
              platformRole: 'user',
              deactivated: false,
            },
            organizations: [],
          },
        });
      }
      return json({}, 404);
    }),
  );
  return seen;
}

function renderLogin() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <SessionProvider>
        <MemoryRouter initialEntries={['/login']}>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/" element={<p>home-marker</p>} />
          </Routes>
        </MemoryRouter>
      </SessionProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

describe('LoginPage', () => {
  it('shows a generic error on bad credentials and stores no token', async () => {
    mockAuthFetch({ passwordOk: false });
    renderLogin();
    const user = userEvent.setup();

    await user.type(screen.getByLabelText(/^email$/i), 'alex@example.com');
    await user.type(screen.getByLabelText(/^password$/i), 'wrong-password');
    await user.click(screen.getByRole('button', { name: /sign in/i }));

    expect(await screen.findByText(/email or password is incorrect/i)).toBeInTheDocument();
    expect(window.localStorage.getItem('token')).toBeNull();
    expect(window.localStorage.length).toBe(0);
  });

  it('signs in with cookie credentials and navigates home', async () => {
    mockAuthFetch({ passwordOk: true });
    renderLogin();
    const user = userEvent.setup();

    await user.type(screen.getByLabelText(/^email$/i), 'alex@example.com');
    await user.type(screen.getByLabelText(/^password$/i), 'correct-password');
    await user.click(screen.getByRole('button', { name: /sign in/i }));

    expect(await screen.findByText('home-marker')).toBeInTheDocument();
    expect(window.localStorage.length).toBe(0);
  });
});
