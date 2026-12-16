import {
  healthResponseSchema,
  readyResponseSchema,
  type HealthResponse,
  type ReadyResponse,
} from '@fixflow/shared';
import type { z } from 'zod';

/**
 * API client. Base URL comes from VITE_API_BASE_URL at build time
 * (production Pages -> Workers origin). In local dev it is empty and the
 * Vite proxy forwards /api to the Worker on :8787.
 * Server-side secrets are never needed (or present) in the browser.
 */
const API_BASE: string = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? '';

async function fetchData<T>(path: string, schema: z.ZodType<T>): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { Accept: 'application/json' },
    credentials: 'include',
  });
  const body: unknown = await res.json().catch(() => null);
  if (body === null || typeof body !== 'object' || !('data' in body)) {
    throw new Error(`Unexpected API response from ${path} (HTTP ${res.status})`);
  }
  return schema.parse((body as { data: unknown }).data);
}

export function getHealth(): Promise<HealthResponse> {
  return fetchData('/api/v1/health', healthResponseSchema);
}

export function getReady(): Promise<ReadyResponse> {
  return fetchData('/api/v1/ready', readyResponseSchema);
}
