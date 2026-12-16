import { createBrowserRouter, RouterProvider } from 'react-router-dom';
import { BarChart3 } from 'lucide-react';
import { PERMISSIONS } from '@fixflow/shared';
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
import PreventiveMaintenancePage from '@/routes/preventive-maintenance/PreventiveMaintenancePage';
import NotFoundPage from '@/routes/NotFoundPage';
import AutomationRulesPage from '@/routes/automation/AutomationRulesPage';
import NotificationsPage from '@/routes/notifications/NotificationsPage';
import OrganizationPage from '@/routes/OrganizationPage';
import { ComingSoonPage } from '@/routes/ComingSoonPage';
import ForgotPasswordPage from '@/routes/auth/ForgotPasswordPage';
import LoginPage from '@/routes/auth/LoginPage';
import RegisterPage from '@/routes/auth/RegisterPage';
import ResetPasswordPage from '@/routes/auth/ResetPasswordPage';
import VerifyEmailPage from '@/routes/auth/VerifyEmailPage';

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
            path: ROUTES.preventiveMaintenance,
            element: <PreventiveMaintenancePage />,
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
            element: (
              <ComingSoonPage
                title="Reports & Analytics"
                description="Operational reporting and analytics over real maintenance history."
                phase="Phase 8"
                icon={BarChart3}
                permission={PERMISSIONS.analyticsView}
              />
            ),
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
