import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiStatusCard, DatabaseStatusCard } from './SystemStatus';

function renderCard(node: React.ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(<QueryClientProvider client={queryClient}>{node}</QueryClientProvider>);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('ApiStatusCard', () => {
  it('renders unreachable state when fetch fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('network down');
      }),
    );
    renderCard(<ApiStatusCard />);
    expect(await screen.findByText('Unreachable')).toBeInTheDocument();
    expect(screen.getByText(/did not respond/i)).toBeInTheDocument();
  });
});

describe('DatabaseStatusCard', () => {
  it('renders status-unknown state when the ready endpoint fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('network down');
      }),
    );
    renderCard(<DatabaseStatusCard />);
    expect(await screen.findByText('Status unknown')).toBeInTheDocument();
  });
});
