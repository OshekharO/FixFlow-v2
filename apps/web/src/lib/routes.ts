/**
 * Central route paths for the authenticated workspace (Phase 3).
 * Future-module routes render deliberate ComingSoon pages until their
 * phases ship — they are never fake CRUD.
 */
export const ROUTES = {
  overview: '/',
  organization: '/organization',
  requests: '/requests',
  requestNew: '/requests/new',
  requestDetail: '/requests/:requestId',
  workOrders: '/work-orders',
  workOrderDetail: '/work-orders/:workOrderId',
  technicians: '/technicians',
  locations: '/locations',
  assets: '/assets',
  assetNew: '/assets/new',
  assetDetail: '/assets/:assetId',
  assetCategories: '/assets/categories',
  preventiveMaintenance: '/preventive-maintenance',
  preventiveMaintenanceNew: '/preventive-maintenance/new',
  reports: '/reports',
  automation: '/automation',
  notifications: '/notifications',
  // Phase 9: Platform administration (Super Admin)
  superAdmin: '/super-admin',
  superAdminOrganizations: '/super-admin/organizations',
  superAdminAuditLogs: '/super-admin/audit-logs',
  // Phase 9: Organization settings (tenant-scoped)
  settingsOrganization: '/settings/organization',
  settingsMembers: '/settings/members',
  settingsRoles: '/settings/roles',
  settingsAuditLogs: '/settings/audit-logs',
  settingsInvitations: '/settings/invitations',
  // Phase 10: Notification preferences (tenant-scoped)
  settingsNotifications: '/settings/notifications',
  // Phase 10: Platform background jobs (Super Admin)
  superAdminJobs: '/super-admin/jobs',
  // Invitation acceptance
  acceptInvitation: '/accept-invitation/:invitationId',
} as const;

/** Concrete detail path for a persisted maintenance request. */
export function requestDetailPath(requestId: string): string {
  return `/requests/${requestId}`;
}

/** Concrete detail path for a persisted work order (Phase 5). */
export function workOrderDetailPath(workOrderId: string): string {
  return `/work-orders/${workOrderId}`;
}

/** Concrete path for a platform organization detail page (Phase 9). */
export function superAdminOrganizationPath(organizationId: string): string {
  return `/super-admin/organizations/${organizationId}`;
}

/** Concrete path for creating a new asset. */
export function assetNewPath(): string {
  return '/assets/new';
}

/** Concrete path for an asset detail page. */
export function assetDetailPath(assetId: string): string {
  return `/assets/${assetId}`;
}

/** Concrete path for the asset categories page. */
export function assetCategoriesPath(): string {
  return '/assets/categories';
}

/** Concrete path for creating a new preventive maintenance schedule. */
export function preventiveMaintenanceNewPath(): string {
  return '/preventive-maintenance/new';
}

/** Concrete path for accepting an organization invitation. */
export function acceptInvitationPath(invitationId: string): string {
  return `/accept-invitation/${invitationId}`;
}
