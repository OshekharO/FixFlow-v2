import { createBrowserRouter, RouterProvider } from 'react-router-dom';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { GuestRoute, ProtectedRoute } from '@/components/ProtectedRoute';
import { AppShell } from '@/layouts/AppShell';
import { SessionProvider } from '@/lib/session';
import { ROUTES } from '@/lib/routes';
import HomePage from '@/routes/HomePage';
import RequestsPage from '@/routes/requests/RequestsPage';
import NewRequestPage from '@/routes/requests/NewRequestPage';
import RequestDetailPage from '@/routes/requests/RequestDetailPage';
import WorkOrdersPage from '@/routes/work-orders/WorkOrdersPage';
import WorkOrderDetailPage from '@/routes/work-orders/WorkOrderDetailPage';
import TechniciansPage from '@/routes/work-orders/TechniciansPage';
import LocationsPage from '@/routes/locations/LocationsPage';
import AssetsPage from '@/routes/assets/AssetsPage';
import NewAssetPage from '@/routes/assets/NewAssetPage';
import AssetDetailPage from '@/routes/assets/AssetDetailPage';
import AssetCategoriesPage from '@/routes/assets/AssetCategoriesPage';
import PreventiveMaintenancePage from '@/routes/preventive-maintenance/PreventiveMaintenancePage';
import NewSchedulePage from '@/routes/preventive-maintenance/NewSchedulePage';
import NotFoundPage from '@/routes/NotFoundPage';
import AutomationRulesPage from '@/routes/automation/AutomationRulesPage';
import NotificationsPage from '@/routes/notifications/NotificationsPage';
import OrganizationPage from '@/routes/OrganizationPage';
import ReportsPage from '@/routes/reports/ReportsPage';
import SuperAdminDashboardPage from '@/routes/super-admin/SuperAdminDashboardPage';
import SuperAdminOrganizationsPage from '@/routes/super-admin/SuperAdminOrganizationsPage';
import SuperAdminOrganizationDetailPage from '@/routes/super-admin/SuperAdminOrganizationDetailPage';
import SuperAdminAuditLogsPage from '@/routes/super-admin/SuperAdminAuditLogsPage';
import SuperAdminJobsPage from '@/routes/super-admin/SuperAdminJobsPage';
import OrganizationSettingsPage from '@/routes/settings/OrganizationSettingsPage';
import OrganizationMembersPage from '@/routes/settings/OrganizationMembersPage';
import OrganizationRolesPage from '@/routes/settings/OrganizationRolesPage';
import OrganizationInvitationsPage from '@/routes/settings/OrganizationInvitationsPage';
import OrganizationAuditLogsPage from '@/routes/settings/OrganizationAuditLogsPage';
import NotificationPreferencesPage from '@/routes/settings/NotificationPreferencesPage';
import ForgotPasswordPage from '@/routes/auth/ForgotPasswordPage';
import LoginPage from '@/routes/auth/LoginPage';
import RegisterPage from '@/routes/auth/RegisterPage';
import ResetPasswordPage from '@/routes/auth/ResetPasswordPage';
import VerifyEmailPage from '@/routes/auth/VerifyEmailPage';
import AcceptInvitationPage from '@/routes/auth/AcceptInvitationPage';

const router = createBrowserRouter([
  {
    element: <AppShell />,
    children: [
      {
        element: <GuestRoute />,
        children: [
          { path: '/login', element: <LoginPage /> },
          { path: '/register', element: <RegisterPage /> },
          { path: '/forgot-password', element: <ForgotPasswordPage /> },
          { path: '/reset-password', element: <ResetPasswordPage /> },
          { path: '/accept-invitation/:invitationId', element: <AcceptInvitationPage /> },
        ],
      },
      { path: '/verify-email', element: <VerifyEmailPage /> },
      {
        element: <ProtectedRoute />,
        children: [
          { path: ROUTES.overview, element: <HomePage /> },
          { path: ROUTES.organization, element: <OrganizationPage /> },
          { path: ROUTES.requests, element: <RequestsPage /> },
          { path: ROUTES.requestNew, element: <NewRequestPage /> },
          { path: ROUTES.requestDetail, element: <RequestDetailPage /> },
          { path: ROUTES.workOrders, element: <WorkOrdersPage /> },
          { path: ROUTES.workOrderDetail, element: <WorkOrderDetailPage /> },
          { path: ROUTES.technicians, element: <TechniciansPage /> },
          { path: ROUTES.locations, element: <LocationsPage /> },
          {
            path: ROUTES.assets,
            element: <AssetsPage />,
          },
          {
            path: ROUTES.assetNew,
            element: <NewAssetPage />,
          },
          {
            path: ROUTES.assetDetail,
            element: <AssetDetailPage />,
          },
          {
            path: ROUTES.assetCategories,
            element: <AssetCategoriesPage />,
          },
          {
            path: ROUTES.preventiveMaintenance,
            element: <PreventiveMaintenancePage />,
          },
          {
            path: ROUTES.preventiveMaintenanceNew,
            element: <NewSchedulePage />,
          },
          {
            path: ROUTES.automation,
            element: <AutomationRulesPage />,
          },
          {
            path: ROUTES.notifications,
            element: <NotificationsPage />,
          },
          {
            path: ROUTES.reports,
            element: <ReportsPage />,
          },
          // Phase 9: Platform administration (Super Admin)
          {
            path: ROUTES.superAdmin,
            element: <SuperAdminDashboardPage />,
          },
          {
            path: ROUTES.superAdminOrganizations,
            element: <SuperAdminOrganizationsPage />,
          },
          {
            path: `${ROUTES.superAdminOrganizations}/:organizationId`,
            element: <SuperAdminOrganizationDetailPage />,
          },
          {
            path: ROUTES.superAdminAuditLogs,
            element: <SuperAdminAuditLogsPage />,
          },
          // Phase 9: Organization settings (tenant-scoped)
          {
            path: ROUTES.settingsOrganization,
            element: <OrganizationSettingsPage />,
          },
          {
            path: ROUTES.settingsMembers,
            element: <OrganizationMembersPage />,
          },
          {
            path: ROUTES.settingsRoles,
            element: <OrganizationRolesPage />,
          },
          {
            path: ROUTES.settingsInvitations,
            element: <OrganizationInvitationsPage />,
          },
          {
            path: ROUTES.settingsAuditLogs,
            element: <OrganizationAuditLogsPage />,
          },
          {
            path: ROUTES.settingsNotifications,
            element: <NotificationPreferencesPage />,
          },
          // Phase 10: Platform background jobs (Super Admin)
          {
            path: ROUTES.superAdminJobs,
            element: <SuperAdminJobsPage />,
          },
        ],
      },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
]);

export default function App() {
  return (
    <ErrorBoundary>
      <SessionProvider>
        <RouterProvider router={router} />
      </SessionProvider>
    </ErrorBoundary>
  );
}
