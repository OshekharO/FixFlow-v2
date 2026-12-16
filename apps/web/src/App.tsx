import { createBrowserRouter, RouterProvider } from 'react-router-dom';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { AppShell } from '@/layouts/AppShell';
import HomePage from '@/routes/HomePage';
import NotFoundPage from '@/routes/NotFoundPage';

const router = createBrowserRouter([
  {
    path: '/',
    element: <HomePage />,
  },
  {
    path: '*',
    element: <NotFoundPage />,
  },
]);

export default function App() {
  return (
    <ErrorBoundary>
      <AppShell>
        <RouterProvider router={router} />
      </AppShell>
    </ErrorBoundary>
  );
}
