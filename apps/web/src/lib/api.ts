import {
  automationRuleListResponseSchema,
  automationRuleResponseSchema,
  createAutomationRuleRequestSchema,
  currentUserResponseSchema,
  healthResponseSchema,
  listAutomationRulesQuerySchema,
  markNotificationReadRequestSchema,
  notificationListResponseSchema,
  readyResponseSchema,
  testAutomationRuleRequestSchema,
  testAutomationRuleResponseSchema,
  type AutomationRuleResponse,
  type CurrentUserResponse,
  type HealthResponse,
  type NotificationListResponse,
  type ReadyResponse,
} from '@fixflow/shared';
import { z } from 'zod';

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

/* ---------------- Automation rules ---------------- */

export interface AutomationRuleFilters {
  trigger?: string | undefined;
  isActive?: boolean | undefined;
  q?: string | undefined;
}

export async function getAutomationRules(
  organizationId: string,
  filters: AutomationRuleFilters = {},
): Promise<{ items: AutomationRuleResponse[]; total: number }> {
  const params = new URLSearchParams();
  if (filters.trigger) params.set('trigger', filters.trigger);
  if (filters.isActive !== undefined) params.set('isActive', String(filters.isActive));
  if (filters.q) params.set('q', filters.q);
  const path = `/api/v1/automation/rules${params.toString() ? `?${params.toString()}` : ''}`;
  return fetchData(path, automationRuleListResponseSchema, { organizationId });
}

export async function createAutomationRule(
  organizationId: string,
  body: unknown,
): Promise<AutomationRuleResponse> {
  return mutateData('/api/v1/automation/rules', automationRuleResponseSchema, {
    method: 'POST',
    body,
    organizationId,
  });
}

export async function updateAutomationRule(
  organizationId: string,
  ruleId: string,
  body: unknown,
): Promise<AutomationRuleResponse> {
  return mutateData(`/api/v1/automation/rules/${ruleId}`, automationRuleResponseSchema, {
    method: 'PATCH',
    body,
    organizationId,
  });
}

export async function deleteAutomationRule(
  organizationId: string,
  ruleId: string,
): Promise<AutomationRuleResponse> {
  return mutateData(`/api/v1/automation/rules/${ruleId}`, automationRuleResponseSchema, {
    method: 'DELETE',
    organizationId,
  });
}

export async function testAutomationRule(
  body: unknown,
): Promise<{ matched: boolean; matchedActions: Record<string, unknown>[] }> {
  return mutateData('/api/v1/automation/rules/test', testAutomationRuleResponseSchema, {
    method: 'POST',
    body,
  });
}

/* ---------------- SLA sweep ---------------- */

export interface SlaSweepResult {
  breached: number;
  escalated: number;
  notifications: number;
}

export async function slaSweep(organizationId?: string | undefined): Promise<SlaSweepResult> {
  const path = organizationId
    ? `/api/v1/automation/sla-sweep?organizationId=${encodeURIComponent(organizationId)}`
    : '/api/v1/automation/sla-sweep';
  return mutateData(
    path,
    z.object({
      breached: z.number().int().nonnegative(),
      escalated: z.number().int().nonnegative(),
      notifications: z.number().int().nonnegative(),
    }),
    { method: 'POST', organizationId },
  );
}

/* ---------------- Notifications ---------------- */

export interface NotificationFilters {
  includeRead?: boolean | undefined;
  limit?: number | undefined;
  offset?: number | undefined;
}

export async function getNotifications(
  organizationId: string,
  filters: NotificationFilters = {},
): Promise<NotificationListResponse> {
  const params = new URLSearchParams();
  if (filters.includeRead === true) params.set('includeRead', 'true');
  if (filters.limit !== undefined) params.set('limit', String(filters.limit));
  if (filters.offset !== undefined) params.set('offset', String(filters.offset));
  const path = `/api/v1/notifications${params.toString() ? `?${params.toString()}` : ''}`;
  return fetchData(path, notificationListResponseSchema, { organizationId });
}

export async function markNotificationRead(
  organizationId: string,
  notificationId: string,
): Promise<{ id: string; readAt: string | null }> {
  return mutateData(
    `/api/v1/notifications/${notificationId}/read`,
    z.object({ id: z.string(), readAt: z.string().nullable() }),
    { method: 'PATCH', body: { notificationId }, organizationId },
  );
}

export async function markAllNotificationsRead(organizationId: string): Promise<{ count: number }> {
  return mutateData(
    '/api/v1/notifications/mark-all-read',
    z.object({ count: z.number().int().nonnegative() }),
    { method: 'POST', organizationId },
  );
}
