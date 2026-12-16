import {
  currentUserResponseSchema,
  healthResponseSchema,
  readyResponseSchema,
  type CurrentUserResponse,
  type HealthResponse,
  type ReadyResponse,
} from '@fixflow/shared';
import type { z } from 'zod';

/**
 * API client. Base URL comes from VITE_API_BASE_URL at build time
 * (production Pages -> Workers origin). In local dev it is empty and the
 * Vite proxy forwards /api to the Worker on :8787.
 * Server-side secrets are never needed (or present) in the browser.
 * Sessions ride the HttpOnly cookie (`credentials: 'include'`); no token
 * is ever stored in web storage (ADR-0014).
 */
export const API_BASE: string = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? '';

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string | null;
  readonly details: Array<{ path: string; message: string }> | null;

  constructor(
    message: string,
    status: number,
    code: string | null = null,
    details: Array<{ path: string; message: string }> | null = null,
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

interface EnvelopeBody {
  data?: unknown;
  error?: { code?: string; message?: string; details?: Array<{ path: string; message: string }> };
}

async function parseEnvelope(res: Response, path: string): Promise<EnvelopeBody> {
  const body: unknown = await res.json().catch(() => null);
  if (body === null || typeof body !== 'object') {
    throw new ApiClientError(
      `Unexpected API response from ${path} (HTTP ${res.status})`,
      res.status,
    );
  }
  return body as EnvelopeBody;
}

function errorFromEnvelope(body: EnvelopeBody, res: Response, path: string): ApiClientError {
  const message = body.error?.message ?? `Request to ${path} failed (HTTP ${res.status})`;
  return new ApiClientError(
    message,
    res.status,
    body.error?.code ?? null,
    body.error?.details ?? null,
  );
}

export async function fetchData<T>(
  path: string,
  schema: z.ZodType<T>,
  options: { organizationId?: string | undefined } = {},
): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (options.organizationId) headers['x-organization-id'] = options.organizationId;
  const res = await fetch(`${API_BASE}${path}`, {
    headers,
    credentials: 'include',
  });
  const body = await parseEnvelope(res, path);
  // Data-first: /ready legitimately answers 503 with a data envelope
  // (not_ready + per-check states). Errors only ever carry `error`.
  if (body.data === undefined) throw errorFromEnvelope(body, res, path);
  return schema.parse(body.data);
}

export interface MutateOptions {
  method: 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  /** Tenant header. Value only selects among the caller's memberships; the server re-validates it. */
  organizationId?: string | undefined;
}

export async function mutateData<T>(
  path: string,
  schema: z.ZodType<T>,
  options: MutateOptions,
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };
  if (options.organizationId) headers['x-organization-id'] = options.organizationId;
  const res = await fetch(`${API_BASE}${path}`, {
    method: options.method,
    headers,
    credentials: 'include',
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
  const body = await parseEnvelope(res, path);
  if (body.data === undefined) throw errorFromEnvelope(body, res, path);
  return schema.parse(body.data);
}

export function getHealth(): Promise<HealthResponse> {
  return fetchData('/api/v1/health', healthResponseSchema);
}

export function getReady(): Promise<ReadyResponse> {
  return fetchData('/api/v1/ready', readyResponseSchema);
}

/**
 * Current session profile, or null when unauthenticated (401).
 * Other failures (network, 5xx) throw so the UI can show an error state
 * instead of bouncing a possibly-signed-in user to the login page.
 */
export async function probeMe(): Promise<CurrentUserResponse | null> {
  try {
    return await fetchData('/api/v1/me', currentUserResponseSchema);
  } catch (err) {
    if (err instanceof ApiClientError && err.status === 401) return null;
    throw err;
  }
}
