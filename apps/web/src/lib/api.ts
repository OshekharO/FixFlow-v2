import {
  automationRuleListResponseSchema,
  automationRuleResponseSchema,
  backgroundJobListResponseSchema,
  costReportResponseSchema,
  exportResponseSchema,
  healthResponseSchema,
  notificationListResponseSchema,
  notificationPreferencesResponseSchema,
  organizationInvitationRequestSchema,
  organizationInvitationResponseSchema,
  organizationSettingsResponseSchema,
  organizationSettingsUpdateSchema,
  platformMembershipResponseSchema,
  platformOrganizationResponseSchema,
  platformOverviewResponseSchema,
  readyResponseSchema,
  requestsReportResponseSchema,
  slaReportResponseSchema,
  technicianPerformanceSchema,
  workOrderCostEntryResponseSchema,
  workOrdersReportResponseSchema,
  assetReportResponseSchema,
  overviewMetricsResponseSchema,
  currentUserResponseSchema,
  testAutomationRuleResponseSchema,
  type AnalyticsQuery,
  type AssetReportResponse,
  type AutomationRuleResponse,
  type BackgroundJobListResponse,
  type CostReportResponse,
  type CreateWorkOrderCostEntryRequest,
  type CurrentUserResponse,
  type ExportRequest,
  type ExportResponse,
  type HealthResponse,
  type NotificationListResponse,
  type NotificationPreferencesResponse,
  type OverviewMetricsResponse,
  type PlatformOrganizationResponse,
  type PlatformMembershipResponse,
  type PlatformOverviewResponse,
  type ReadyResponse,
  type RequestsReportResponse,
  type SlaReportResponse,
  type TechnicianPerformance,
  type UpdateNotificationPreferencesRequest,
  type WorkOrderCostEntryResponse,
  type WorkOrdersReportResponse,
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

/* ---------------- Notification preferences ---------------- */

export async function getNotificationPreferences(
  organizationId: string,
): Promise<NotificationPreferencesResponse> {
  return fetchData(
    '/api/v1/notifications/settings/preferences',
    notificationPreferencesResponseSchema,
    { organizationId },
  );
}

export async function updateNotificationPreferences(
  organizationId: string,
  body: UpdateNotificationPreferencesRequest,
): Promise<NotificationPreferencesResponse> {
  return mutateData(
    '/api/v1/notifications/settings/preferences',
    notificationPreferencesResponseSchema,
    { method: 'PATCH', body, organizationId },
  );
}

/* ---------------- Analytics & Reports ---------------- */

export async function getOverview(
  organizationId: string,
  params: Partial<AnalyticsQuery> = {},
): Promise<OverviewMetricsResponse> {
  const search = new URLSearchParams();
  if (params.startDate) search.set('startDate', params.startDate);
  if (params.endDate) search.set('endDate', params.endDate);
  if (params.category) search.set('category', params.category.join(','));
  if (params.priority) search.set('priority', params.priority.join(','));
  if (params.locationId) search.set('locationId', params.locationId);
  if (params.assetId) search.set('assetId', params.assetId);
  if (params.technicianId) search.set('technicianId', params.technicianId);
  if (params.groupBy) search.set('groupBy', params.groupBy);
  const path = `/api/v1/analytics/overview${search.toString() ? `?${search.toString()}` : ''}`;
  return fetchData(path, overviewMetricsResponseSchema, { organizationId });
}

export async function getRequestsReport(
  organizationId: string,
  params: Partial<AnalyticsQuery> = {},
): Promise<RequestsReportResponse> {
  const search = new URLSearchParams();
  if (params.startDate) search.set('startDate', params.startDate);
  if (params.endDate) search.set('endDate', params.endDate);
  if (params.category) search.set('category', params.category.join(','));
  if (params.priority) search.set('priority', params.priority.join(','));
  if (params.locationId) search.set('locationId', params.locationId);
  if (params.assetId) search.set('assetId', params.assetId);
  if (params.technicianId) search.set('technicianId', params.technicianId);
  if (params.groupBy) search.set('groupBy', params.groupBy);
  const path = `/api/v1/analytics/requests${search.toString() ? `?${search.toString()}` : ''}`;
  return fetchData(path, requestsReportResponseSchema, { organizationId });
}

export async function getWorkOrdersReport(
  organizationId: string,
  params: Partial<AnalyticsQuery> = {},
): Promise<WorkOrdersReportResponse> {
  const search = new URLSearchParams();
  if (params.startDate) search.set('startDate', params.startDate);
  if (params.endDate) search.set('endDate', params.endDate);
  if (params.category) search.set('category', params.category.join(','));
  if (params.priority) search.set('priority', params.priority.join(','));
  if (params.locationId) search.set('locationId', params.locationId);
  if (params.assetId) search.set('assetId', params.assetId);
  if (params.technicianId) search.set('technicianId', params.technicianId);
  if (params.groupBy) search.set('groupBy', params.groupBy);
  const path = `/api/v1/analytics/work-orders${search.toString() ? `?${search.toString()}` : ''}`;
  return fetchData(path, workOrdersReportResponseSchema, { organizationId });
}

export async function getSlaReport(
  organizationId: string,
  params: Partial<AnalyticsQuery> = {},
): Promise<SlaReportResponse> {
  const search = new URLSearchParams();
  if (params.startDate) search.set('startDate', params.startDate);
  if (params.endDate) search.set('endDate', params.endDate);
  if (params.category) search.set('category', params.category.join(','));
  if (params.priority) search.set('priority', params.priority.join(','));
  if (params.locationId) search.set('locationId', params.locationId);
  if (params.assetId) search.set('assetId', params.assetId);
  if (params.technicianId) search.set('technicianId', params.technicianId);
  if (params.groupBy) search.set('groupBy', params.groupBy);
  const path = `/api/v1/analytics/sla${search.toString() ? `?${search.toString()}` : ''}`;
  return fetchData(path, slaReportResponseSchema, { organizationId });
}

export async function getCostsReport(
  organizationId: string,
  params: Partial<AnalyticsQuery> = {},
): Promise<CostReportResponse> {
  const search = new URLSearchParams();
  if (params.startDate) search.set('startDate', params.startDate);
  if (params.endDate) search.set('endDate', params.endDate);
  if (params.category) search.set('category', params.category.join(','));
  if (params.locationId) search.set('locationId', params.locationId);
  if (params.assetId) search.set('assetId', params.assetId);
  if (params.groupBy) search.set('groupBy', params.groupBy);
  const path = `/api/v1/analytics/costs${search.toString() ? `?${search.toString()}` : ''}`;
  return fetchData(path, costReportResponseSchema, { organizationId });
}

export async function getAssetsReport(
  organizationId: string,
  params: Partial<AnalyticsQuery> = {},
): Promise<AssetReportResponse> {
  const search = new URLSearchParams();
  if (params.startDate) search.set('startDate', params.startDate);
  if (params.endDate) search.set('endDate', params.endDate);
  if (params.category) search.set('category', params.category.join(','));
  if (params.priority) search.set('priority', params.priority.join(','));
  if (params.locationId) search.set('locationId', params.locationId);
  if (params.assetId) search.set('assetId', params.assetId);
  if (params.groupBy) search.set('groupBy', params.groupBy);
  const path = `/api/v1/analytics/assets${search.toString() ? `?${search.toString()}` : ''}`;
  return fetchData(path, assetReportResponseSchema, { organizationId });
}

export async function getTechnicianPerformance(
  organizationId: string,
  technicianId: string,
  params: Partial<AnalyticsQuery> = {},
): Promise<TechnicianPerformance> {
  const search = new URLSearchParams();
  if (params.startDate) search.set('startDate', params.startDate);
  if (params.endDate) search.set('endDate', params.endDate);
  if (params.groupBy) search.set('groupBy', params.groupBy);
  const path = `/api/v1/analytics/technicians/${technicianId}${search.toString() ? `?${search.toString()}` : ''}`;
  return fetchData(path, technicianPerformanceSchema, { organizationId });
}

export async function createExport(
  organizationId: string,
  body: ExportRequest,
): Promise<ExportResponse> {
  return mutateData('/api/v1/analytics/reports/exports', exportResponseSchema, {
    method: 'POST',
    body,
    organizationId,
  });
}

/* ---------------- Work-order cost entries ---------------- */

export async function getWorkOrderCostEntries(
  workOrderId: string,
): Promise<WorkOrderCostEntryResponse[]> {
  return fetchData(
    `/api/v1/work-orders/${workOrderId}/costs`,
    z.array(workOrderCostEntryResponseSchema),
  );
}

export async function createWorkOrderCostEntry(
  workOrderId: string,
  body: CreateWorkOrderCostEntryRequest,
): Promise<WorkOrderCostEntryResponse> {
  return mutateData(`/api/v1/work-orders/${workOrderId}/costs`, workOrderCostEntryResponseSchema, {
    method: 'POST',
    body,
  });
}

/* ---------------- Platform administration (Super Admin) ---------------- */

export async function getPlatformOverview(): Promise<PlatformOverviewResponse> {
  return fetchData('/api/v1/platform/overview', platformOverviewResponseSchema);
}

export async function getPlatformOrganizations(): Promise<{
  organizations: PlatformOrganizationResponse[];
}> {
  return fetchData(
    '/api/v1/platform/organizations',
    z.object({
      organizations: z.array(platformOrganizationResponseSchema),
    }),
  );
}

export async function getPlatformOrganization(
  organizationId: string,
): Promise<PlatformOrganizationResponse> {
  return fetchData(
    `/api/v1/platform/organizations/${organizationId}`,
    platformOrganizationResponseSchema,
  );
}

export async function getPlatformMembers(
  organizationId: string,
): Promise<{ members: PlatformMembershipResponse[] }> {
  return fetchData(`/api/v1/platform/organizations/${organizationId}/members`, z.object({
    members: z.array(platformMembershipResponseSchema),
  }));
}

export async function deactivatePlatformMembership(
  organizationId: string,
  membershipId: string,
): Promise<{ membership: PlatformMembershipResponse }> {
  return mutateData(
    `/api/v1/platform/organizations/${organizationId}/members/${membershipId}/deactivate`,
    z.object({ membership: platformMembershipResponseSchema }),
    { method: 'POST' },
  );
}

export async function reactivatePlatformMembership(
  organizationId: string,
  membershipId: string,
): Promise<{ membership: PlatformMembershipResponse }> {
  return mutateData(
    `/api/v1/platform/organizations/${organizationId}/members/${membershipId}/reactivate`,
    z.object({ membership: platformMembershipResponseSchema }),
    { method: 'POST' },
  );
}

export async function updatePlatformOrganization(
  organizationId: string,
  name: string,
): Promise<{ organization: PlatformOrganizationResponse }> {
  return mutateData(
    `/api/v1/platform/organizations/${organizationId}`,
    z.object({ organization: platformOrganizationResponseSchema }),
    { method: 'PATCH', body: { name } },
  );
}

export async function suspendPlatformOrganization(
  organizationId: string,
  reason?: string | null,
): Promise<{ organization: { id: string; status: 'suspended' } }> {
  return mutateData(
    `/api/v1/platform/organizations/${organizationId}/suspend`,
    z.object({
      organization: z.object({ id: z.string(), status: z.enum(['suspended']) }),
    }),
    { method: 'POST', body: { reason: reason ?? undefined } },
  );
}

export async function reactivatePlatformOrganization(
  organizationId: string,
): Promise<{ organization: { id: string; status: 'active' } }> {
  return mutateData(
    `/api/v1/platform/organizations/${organizationId}/reactivate`,
    z.object({
      organization: z.object({ id: z.string(), status: z.enum(['active']) }),
    }),
    { method: 'POST' },
  );
}

export interface PlatformAuditLog {
  id: string;
  organizationId: string | null;
  actorUserId: string | null;
  action: string;
  entityType: string | null;
  entityId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export async function getPlatformAuditLogs(
  page = 1,
  pageSize = 50,
): Promise<{
  data: PlatformAuditLog[];
  meta: {
    pagination: { page: number; pageSize: number; totalItems: number; totalPages: number };
  };
}> {
  const search = new URLSearchParams();
  search.set('page', String(page));
  search.set('pageSize', String(pageSize));
  return fetchData(
    `/api/v1/platform/audit-logs?${search.toString()}`,
    z.object({
      data: z.array(
        z.object({
          id: z.string(),
          organizationId: z.string().nullable(),
          actorUserId: z.string().nullable(),
          action: z.string(),
          entityType: z.string().nullable(),
          entityId: z.string().nullable(),
          metadata: z.record(z.string(), z.unknown()),
          createdAt: z.string(),
        }),
      ),
      meta: z.object({
        pagination: z.object({
          page: z.number(),
          pageSize: z.number(),
          totalItems: z.number(),
          totalPages: z.number(),
        }),
      }),
    }),
  );
}

/* ---------------- Platform jobs & outbox ---------------- */

export interface PlatformJobFilters {
  jobType?: string | undefined;
  status?: string | undefined;
  limit?: number | undefined;
  cursor?: string | undefined;
}

export async function getPlatformJobs(
  filters: PlatformJobFilters = {},
): Promise<BackgroundJobListResponse> {
  const search = new URLSearchParams();
  if (filters.jobType) search.set('jobType', filters.jobType);
  if (filters.status) search.set('status', filters.status);
  if (filters.limit !== undefined) search.set('limit', String(filters.limit));
  if (filters.cursor) search.set('cursor', filters.cursor);
  return fetchData(
    `/api/v1/platform/jobs${search.toString() ? `?${search.toString()}` : ''}`,
    backgroundJobListResponseSchema,
  );
}

export async function processOutbox(): Promise<{
  processed: number;
  delivered: number;
  failed: number;
}> {
  return mutateData(
    '/api/v1/platform/outbox/process',
    z.object({
      processed: z.number().int().nonnegative(),
      delivered: z.number().int().nonnegative(),
      failed: z.number().int().nonnegative(),
    }),
    { method: 'POST' },
  );
}

/* ---------------- Organization settings ---------------- */

export interface OrganizationSettings {
  id: string;
  organizationId: string;
  timezone: string;
  currency: string;
  createdAt: string;
  updatedAt: string;
}

export async function getOrganizationSettings(
  organizationId: string,
): Promise<{ settings: OrganizationSettings }> {
  return fetchData(
    `/api/v1/organization/settings`,
    z.object({ settings: organizationSettingsResponseSchema }),
    { organizationId },
  );
}

export async function updateOrganizationSettings(
  organizationId: string,
  body: { timezone?: string; currency?: string },
): Promise<{ settings: OrganizationSettings }> {
  return mutateData(
    `/api/v1/organization/settings`,
    z.object({ settings: organizationSettingsResponseSchema }),
    { method: 'PATCH', body, organizationId },
  );
}

/* ---------------- Invitations ---------------- */

export interface OrganizationInvitation {
  id: string;
  organizationId: string;
  email: string;
  role: string;
  status: string;
  expiresAt: string;
  createdByMembershipId: string;
  createdAt: string;
  usedAt: string | null;
}

export async function getInvitations(organizationId: string): Promise<{
  invitations: OrganizationInvitation[];
}> {
  return fetchData(
    `/api/v1/organization/invitations`,
    z.object({
      invitations: z.array(organizationInvitationResponseSchema),
    }),
    { organizationId },
  );
}

export async function createInvitation(
  organizationId: string,
  body: { email: string; role: string },
): Promise<{ invitation: OrganizationInvitation }> {
  return mutateData(
    `/api/v1/organization/invitations`,
    z.object({ invitation: organizationInvitationResponseSchema }),
    { method: 'POST', body, organizationId },
  );
}

export async function revokeInvitation(
  organizationId: string,
  invitationId: string,
): Promise<{ ok: boolean }> {
  return mutateData(
    `/api/v1/organization/invitations/${invitationId}/revoke`,
    z.object({ ok: z.boolean() }),
    { method: 'POST', organizationId },
  );
}
