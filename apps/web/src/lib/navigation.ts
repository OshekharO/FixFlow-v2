import {
  BarChart3,
  Bell,
  Building2,
  CalendarClock,
  ClipboardList,
  Clock,
  Hammer,
  LayoutDashboard,
  Mail,
  Package,
  Shield,
  ShieldAlert,
  Sliders,
  Users,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { PERMISSIONS, type PermissionKey } from '@fixflow/shared';
import { ROUTES } from './routes';

/**
 * Phase 3 workspace navigation (docs/DEVELOPMENT_ROADMAP.md phases).
 *
 * Visibility is permission-driven from the existing server-resolved
 * tenant permissions (`useSession().permissions`) — hiding a link is a
 * UX measure only; every target page re-checks permissions and the API
 * remains the authority. An item with `anyOf: []` is always visible.
 * Future items link to honest ComingSoon pages and carry their phase.
 */
export interface NavItem {
  label: string;
  to: string;
  icon: LucideIcon;
  anyOf: readonly PermissionKey[];
  phase?: string;
}

export interface NavSection {
  heading: string;
  items: readonly NavItem[];
}

export const NAV_SECTIONS: readonly NavSection[] = [
  {
    heading: 'Workspace',
    items: [{ label: 'Overview', to: ROUTES.overview, icon: LayoutDashboard, anyOf: [] }],
  },
  {
    heading: 'Maintenance',
    items: [
      {
        label: 'Requests',
        to: ROUTES.requests,
        icon: ClipboardList,
        anyOf: [PERMISSIONS.requestsView],
      },
      {
        label: 'Notifications',
        to: ROUTES.notifications,
        icon: Bell,
        anyOf: [PERMISSIONS.notificationsView],
      },
      {
        label: 'Work Orders',
        to: ROUTES.workOrders,
        icon: Hammer,
        anyOf: [PERMISSIONS.workOrdersView],
      },
    ],
  },
  {
    heading: 'Operations',
    items: [
      {
        label: 'Technicians',
        to: ROUTES.technicians,
        icon: Users,
        anyOf: [PERMISSIONS.techniciansView],
      },
      {
        label: 'Assets & Locations',
        to: ROUTES.assets,
        icon: Package,
        anyOf: [PERMISSIONS.assetsView],
        phase: 'Phase 6',
      },
      {
        label: 'Preventive Maintenance',
        to: ROUTES.preventiveMaintenance,
        icon: CalendarClock,
        anyOf: [PERMISSIONS.schedulesManage],
        phase: 'Phase 6',
      },
    ],
  },
  {
    heading: 'Insights',
    items: [
      {
        label: 'Reports & Analytics',
        to: ROUTES.reports,
        icon: BarChart3,
        anyOf: [PERMISSIONS.analyticsView],
        phase: 'Phase 8',
      },
    ],
  },
  {
    heading: 'Administration',
    items: [
      {
        label: 'Organization',
        to: ROUTES.organization,
        icon: Building2,
        anyOf: [PERMISSIONS.organizationSettingsManage, PERMISSIONS.organizationMembersRead],
      },
      {
        label: 'Automation rules',
        to: ROUTES.automation,
        icon: Zap,
        anyOf: [PERMISSIONS.automationRulesManage, PERMISSIONS.automationRulesTest],
        phase: 'Phase 7',
      },
    ],
  },
  {
    heading: 'Platform',
    items: [
      {
        label: 'Admin Dashboard',
        to: ROUTES.superAdmin,
        icon: Shield,
        anyOf: [PERMISSIONS.platformOrganizationsManage],
        phase: 'Phase 9',
      },
      {
        label: 'Organizations',
        to: ROUTES.superAdminOrganizations,
        icon: Building2,
        anyOf: [PERMISSIONS.platformOrganizationsManage],
        phase: 'Phase 9',
      },
      {
        label: 'Audit Logs',
        to: ROUTES.superAdminAuditLogs,
        icon: ShieldAlert,
        anyOf: [PERMISSIONS.platformAuditView],
        phase: 'Phase 9',
      },
    ],
  },
  {
    heading: 'Organization Settings',
    items: [
      {
        label: 'Settings',
        to: ROUTES.settingsOrganization,
        icon: Sliders,
        anyOf: [PERMISSIONS.organizationSettingsManage],
        phase: 'Phase 9',
      },
      {
        label: 'Members',
        to: ROUTES.settingsMembers,
        icon: Users,
        anyOf: [PERMISSIONS.organizationMembersRead],
        phase: 'Phase 9',
      },
      {
        label: 'Roles',
        to: ROUTES.settingsRoles,
        icon: Shield,
        anyOf: [PERMISSIONS.organizationMembersUpdateRole],
        phase: 'Phase 9',
      },
      {
        label: 'Invitations',
        to: ROUTES.settingsInvitations,
        icon: Mail,
        anyOf: [PERMISSIONS.organizationMembersInvite],
        phase: 'Phase 9',
      },
      {
        label: 'Audit Logs',
        to: ROUTES.settingsAuditLogs,
        icon: ShieldAlert,
        anyOf: [PERMISSIONS.organizationAuditView],
        phase: 'Phase 9',
      },
      {
        label: 'Notification preferences',
        to: ROUTES.settingsNotifications,
        icon: Bell,
        anyOf: [PERMISSIONS.notificationsView],
        phase: 'Phase 10',
      },
    ],
  },
  {
    heading: 'Platform',
    items: [
      {
        label: 'Admin Dashboard',
        to: ROUTES.superAdmin,
        icon: Shield,
        anyOf: [PERMISSIONS.platformOrganizationsManage],
        phase: 'Phase 9',
      },
      {
        label: 'Organizations',
        to: ROUTES.superAdminOrganizations,
        icon: Building2,
        anyOf: [PERMISSIONS.platformOrganizationsManage],
        phase: 'Phase 9',
      },
      {
        label: 'Jobs',
        to: ROUTES.superAdminJobs,
        icon: Clock,
        anyOf: [PERMISSIONS.platformOrganizationsManage],
        phase: 'Phase 10',
      },
      {
        label: 'Audit Logs',
        to: ROUTES.superAdminAuditLogs,
        icon: ShieldAlert,
        anyOf: [PERMISSIONS.platformAuditView],
        phase: 'Phase 9',
      },
    ],
  },
];

/** True when the item should render for the given permission set. */
export function isNavItemVisible(
  item: NavItem,
  hasPermission: (permission: string) => boolean,
): boolean {
  return item.anyOf.length === 0 || item.anyOf.some((perm) => hasPermission(perm));
}

const ROLE_LABELS: Record<string, string> = {
  org_admin: 'Organization Admin',
  facility_manager: 'Facility Manager',
  technician: 'Technician',
  requester: 'Requester',
};

/** Human label for a seeded organization role (ADR-0016 constants). */
export function roleLabel(role: string | null | undefined): string {
  if (!role) return 'Platform';
  return ROLE_LABELS[role] ?? role.replace(/_/g, ' ');
}
