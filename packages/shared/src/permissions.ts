/**
 * Permission catalog + seeded role templates (docs/ROLE_PERMISSIONS.md).
 * Phase 2 keeps these as typed constants (ADR-0016); routes gate on
 * permission keys, never on role names. Super Admin is a platform flag,
 * not an organization role, and is never assignable via org endpoints.
 */

export const PERMISSIONS = {
  // Platform (super_admin only)
  platformOrganizationsManage: 'platform.organizations.manage',
  platformConfigManage: 'platform.config.manage',
  platformAnalyticsView: 'platform.analytics.view',
  platformAuditView: 'platform.audit.view',
  // Organization administration
  organizationSettingsManage: 'organization.settings.manage',
  organizationMembersManage: 'organization.members.manage',
  organizationMembersRead: 'organization.members.read',
  organizationMembersInvite: 'organization.members.invite',
  organizationMembersUpdateRole: 'organization.members.update_role',
  organizationMembersDeactivate: 'organization.members.deactivate',
  organizationRolesManage: 'organization.roles.manage',
  organizationAuditView: 'organization.audit.view',
  organizationRead: 'organization.read',
  // Locations & assets
  locationsManage: 'locations.manage',
  assetsManage: 'assets.manage',
  assetsView: 'assets.view',
  // Requests
  requestsCreate: 'requests.create',
  requestsView: 'requests.view',
  requestsUpdate: 'requests.update',
  requestsReview: 'requests.review',
  requestsCancel: 'requests.cancel',
  requestsComment: 'requests.comment',
  requestsVerify: 'requests.verify',
  requestsApprove: 'requests.approve',
  requestsReject: 'requests.reject',
  requestsAssign: 'requests.assign',
  requestsChangePriority: 'requests.change_priority',
  requestsReopen: 'requests.reopen',
  requestsViewInternalNotes: 'requests.view_internal_notes',
  attachmentsUpload: 'attachments.upload',
  attachmentsDownload: 'attachments.download',
  // Work orders
  workOrdersCreate: 'work_orders.create',
  workOrdersConvert: 'work_orders.convert',
  workOrdersView: 'work_orders.view',
  workOrdersUpdate: 'work_orders.update',
  workOrdersAssign: 'work_orders.assign',
  workOrdersComplete: 'work_orders.complete',
  workOrdersVerify: 'work_orders.verify',
  workOrdersCancel: 'work_orders.cancel',
  workOrdersLaborRecord: 'work_orders.labor.record',
  workOrdersMaterialsRecord: 'work_orders.materials.record',
  // Technicians
  techniciansManage: 'technicians.manage',
  techniciansView: 'technicians.view',
  // Automation & SLA
  slaPoliciesManage: 'sla_policies.manage',
  automationRulesManage: 'automation.rules.manage',
  automationRulesTest: 'automation.rules.test',
  // Notifications & analytics
  notificationsView: 'notifications.view',
  analyticsView: 'analytics.view',
  analyticsExport: 'analytics.export',
  // Maintenance cost recording & reporting (Phase 8)
  maintenanceCostsView: 'maintenance_costs.view',
  maintenanceCostsManage: 'maintenance_costs.manage',
  // Preventive maintenance
  schedulesManage: 'schedules.manage',
} as const;

export type PermissionKey = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

/** Every organization role a membership can hold in Phase 2. */
export const ORGANIZATION_ROLES = [
  'org_admin',
  'facility_manager',
  'technician',
  'requester',
] as const;
export type OrganizationRole = (typeof ORGANIZATION_ROLES)[number];

/** Platform-level roles (distinct from organization roles). */
export const PLATFORM_ROLES = ['user', 'super_admin'] as const;
export type PlatformRole = (typeof PLATFORM_ROLES)[number];

/**
 * Seeded permission templates per docs/ROLE_PERMISSIONS.md matrix.
 * Row-level restrictions (own requests, assigned work orders) are enforced
 * in handlers in later phases on top of these grants.
 */
export const ROLE_PERMISSIONS: Record<OrganizationRole, readonly PermissionKey[]> = {
  org_admin: [
    PERMISSIONS.organizationSettingsManage,
    PERMISSIONS.organizationMembersManage,
    PERMISSIONS.organizationMembersRead,
    PERMISSIONS.organizationMembersInvite,
    PERMISSIONS.organizationMembersUpdateRole,
    PERMISSIONS.organizationMembersDeactivate,
    PERMISSIONS.organizationRolesManage,
    PERMISSIONS.organizationAuditView,
    PERMISSIONS.organizationRead,
    PERMISSIONS.locationsManage,
    PERMISSIONS.assetsManage,
    PERMISSIONS.assetsView,
    PERMISSIONS.requestsCreate,
    PERMISSIONS.requestsView,
    PERMISSIONS.requestsUpdate,
    PERMISSIONS.requestsReview,
    PERMISSIONS.requestsCancel,
    PERMISSIONS.requestsComment,
    PERMISSIONS.requestsVerify,
    PERMISSIONS.requestsApprove,
    PERMISSIONS.requestsReject,
    PERMISSIONS.requestsAssign,
    PERMISSIONS.requestsChangePriority,
    PERMISSIONS.requestsReopen,
    PERMISSIONS.requestsViewInternalNotes,
    PERMISSIONS.attachmentsUpload,
    PERMISSIONS.attachmentsDownload,
    PERMISSIONS.workOrdersCreate,
    PERMISSIONS.workOrdersConvert,
    PERMISSIONS.workOrdersView,
    PERMISSIONS.workOrdersUpdate,
    PERMISSIONS.workOrdersAssign,
    PERMISSIONS.workOrdersComplete,
    PERMISSIONS.workOrdersVerify,
    PERMISSIONS.workOrdersCancel,
    PERMISSIONS.workOrdersLaborRecord,
    PERMISSIONS.workOrdersMaterialsRecord,
    PERMISSIONS.techniciansManage,
    PERMISSIONS.techniciansView,
    PERMISSIONS.slaPoliciesManage,
    PERMISSIONS.automationRulesManage,
    PERMISSIONS.automationRulesTest,
    PERMISSIONS.notificationsView,
    PERMISSIONS.analyticsView,
    PERMISSIONS.analyticsExport,
    PERMISSIONS.maintenanceCostsView,
    PERMISSIONS.maintenanceCostsManage,
    PERMISSIONS.schedulesManage,
  ],
  facility_manager: [
    PERMISSIONS.organizationMembersRead,
    PERMISSIONS.organizationRead,
    PERMISSIONS.assetsManage,
    PERMISSIONS.assetsView,
    PERMISSIONS.requestsCreate,
    PERMISSIONS.requestsView,
    PERMISSIONS.requestsUpdate,
    PERMISSIONS.requestsReview,
    PERMISSIONS.requestsCancel,
    PERMISSIONS.requestsComment,
    PERMISSIONS.requestsVerify,
    PERMISSIONS.requestsApprove,
    PERMISSIONS.requestsReject,
    PERMISSIONS.requestsAssign,
    PERMISSIONS.requestsChangePriority,
    PERMISSIONS.requestsReopen,
    PERMISSIONS.requestsViewInternalNotes,
    PERMISSIONS.attachmentsUpload,
    PERMISSIONS.attachmentsDownload,
    PERMISSIONS.workOrdersCreate,
    PERMISSIONS.workOrdersConvert,
    PERMISSIONS.workOrdersView,
    PERMISSIONS.workOrdersUpdate,
    PERMISSIONS.workOrdersAssign,
    PERMISSIONS.workOrdersComplete,
    PERMISSIONS.workOrdersVerify,
    PERMISSIONS.workOrdersCancel,
    PERMISSIONS.workOrdersLaborRecord,
    PERMISSIONS.workOrdersMaterialsRecord,
    PERMISSIONS.techniciansView,
    PERMISSIONS.notificationsView,
    PERMISSIONS.analyticsView,
    PERMISSIONS.analyticsExport,
    PERMISSIONS.maintenanceCostsView,
    PERMISSIONS.schedulesManage,
  ],
  technician: [
    PERMISSIONS.organizationRead,
    PERMISSIONS.assetsView,
    PERMISSIONS.requestsCreate,
    PERMISSIONS.requestsView,
    PERMISSIONS.requestsUpdate,
    PERMISSIONS.requestsComment,
    PERMISSIONS.attachmentsUpload,
    PERMISSIONS.attachmentsDownload,
    PERMISSIONS.workOrdersView,
    PERMISSIONS.workOrdersUpdate,
    PERMISSIONS.workOrdersComplete,
    PERMISSIONS.workOrdersLaborRecord,
    PERMISSIONS.workOrdersMaterialsRecord,
    PERMISSIONS.notificationsView,
    PERMISSIONS.analyticsView,
  ],
  requester: [
    PERMISSIONS.organizationRead,
    PERMISSIONS.assetsView,
    PERMISSIONS.requestsCreate,
    PERMISSIONS.requestsView,
    PERMISSIONS.requestsUpdate,
    PERMISSIONS.requestsCancel,
    PERMISSIONS.requestsComment,
    PERMISSIONS.requestsVerify,
    PERMISSIONS.requestsReopen,
    PERMISSIONS.attachmentsUpload,
    PERMISSIONS.attachmentsDownload,
    PERMISSIONS.workOrdersView,
    PERMISSIONS.workOrdersVerify,
    PERMISSIONS.notificationsView,
  ],
};

/**
 * Permissions a platform super_admin effectively holds inside an
 * explicitly selected organization (docs/ROLE_PERMISSIONS.md "✓*" rows).
 * Operational permissions (review/assign/complete) are deliberately absent.
 */
export const SUPER_ADMIN_ORG_PERMISSIONS: readonly PermissionKey[] = [
  PERMISSIONS.organizationSettingsManage,
  PERMISSIONS.organizationMembersManage,
  PERMISSIONS.organizationMembersRead,
  PERMISSIONS.organizationMembersUpdateRole,
  PERMISSIONS.organizationMembersDeactivate,
  PERMISSIONS.organizationRolesManage,
  PERMISSIONS.organizationAuditView,
  PERMISSIONS.organizationRead,
  PERMISSIONS.locationsManage,
  PERMISSIONS.assetsView,
  PERMISSIONS.requestsView,
  PERMISSIONS.attachmentsDownload,
  PERMISSIONS.workOrdersView,
  PERMISSIONS.techniciansView,
  PERMISSIONS.notificationsView,
  PERMISSIONS.analyticsView,
];

/**
 * Platform capabilities a super_admin holds for oversight regardless of
 * organization membership (ADR-0014). These unlock the platform sections in
 * navigation and platform pages; they never grant tenant operations.
 */
export const PLATFORM_ADMIN_PERMISSIONS: readonly PermissionKey[] = [
  PERMISSIONS.platformOrganizationsManage,
  PERMISSIONS.platformConfigManage,
  PERMISSIONS.platformAnalyticsView,
  PERMISSIONS.platformAuditView,
];

/** True when every permission of `targetRole` is within `actorPermissions`. */
export function canGrantRole(
  actorPermissions: ReadonlySet<PermissionKey> | readonly PermissionKey[],
  targetRole: OrganizationRole,
  isSuperAdmin: boolean,
): boolean {
  if (isSuperAdmin) return true;
  const held = actorPermissions instanceof Set ? actorPermissions : new Set(actorPermissions);
  return ROLE_PERMISSIONS[targetRole].every((perm) => held.has(perm));
}
