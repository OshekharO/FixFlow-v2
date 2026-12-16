import { createBrowserRouter, RouterProvider } from 'react-router-dom';
import { BarChart3, CalendarClock, ClipboardList, Hammer, Package, Users } from 'lucide-react';
import { PERMISSIONS } from '@fixflow/shared';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { GuestRoute, ProtectedRoute } from '@/components/ProtectedRoute';
import { AppShell } from '@/layouts/AppShell';
import { SessionProvider } from '@/lib/session';
import { ROUTES } from '@/lib/routes';
import HomePage from '@/routes/HomePage';
import NotFoundPage from '@/routes/NotFoundPage';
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
          {
            path: ROUTES.requests,
            element: (
              <ComingSoonPage
                title="Requests"
                description="Intake, triage, discussion, and verification of maintenance requests submitted by your team."
                phase="Phase 4"
                icon={ClipboardList}
                permission={PERMISSIONS.requestsView}
              />
            ),
          },
          {
            path: ROUTES.workOrders,
            element: (
              <ComingSoonPage
                title="Work Orders"
                description="Planned work resulting from approved requests, with assignment, execution, and verification."
                phase="Phase 5"
                icon={Hammer}
                permission={PERMISSIONS.workOrdersView}
              />
            ),
          },
          {
            path: ROUTES.technicians,
            element: (
              <ComingSoonPage
                title="Technicians"
                description="Technician profiles, skills, availability, and assignments."
                phase="Phase 5"
                icon={Users}
                permission={PERMISSIONS.techniciansView}
              />
            ),
          },
          {
            path: ROUTES.assets,
            element: (
              <ComingSoonPage
                title="Assets & Locations"
                description="The equipment and location hierarchy that requests and work orders attach to."
                phase="Phase 6"
                icon={Package}
                permission={PERMISSIONS.assetsView}
              />
            ),
          },
          {
            path: ROUTES.preventiveMaintenance,
            element: (
              <ComingSoonPage
                title="Preventive Maintenance"
                description="Recurring scheduled maintenance generated from preventive schedules."
                phase="Phase 6"
                icon={CalendarClock}
                permission={PERMISSIONS.schedulesManage}
              />
            ),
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
