import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useSession } from '@/lib/session';

/**
 * Gate for authenticated routes. While the session probe is in flight we
 * render a loading state (never flash protected content or bounce to
 * login); an unauthenticated visitor is sent to /login with the intended
 * destination preserved; a probe failure shows a retry instead of a
 * misleading login redirect.
 */
export function ProtectedRoute() {
  const { status, refreshSession } = useSession();
  const location = useLocation();

  if (status === 'loading') {
    return (
      <p role="status" className="text-sm text-text-secondary">
        Checking your session…
      </p>
    );
  }

  if (status === 'error') {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Could not verify your session</CardTitle>
          <CardDescription>
            The API could not be reached. Your sign-in may still be valid — try again.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button type="button" variant="secondary" onClick={() => void refreshSession()}>
            Retry
          </Button>
        </CardContent>
      </Card>
    );
  }

  if (status === 'anon') {
    return (
      <Navigate to="/login" replace state={{ from: `${location.pathname}${location.search}` }} />
    );
  }

  return <Outlet />;
}

/** Inverse gate for auth pages: a signed-in user has no business re-login. */
export function GuestRoute() {
  const { status } = useSession();
  const location = useLocation();

  if (status === 'loading') {
    return (
      <p role="status" className="text-sm text-text-secondary">
        Checking your session…
      </p>
    );
  }

  if (status === 'authed') {
    const from = (location.state as { from?: string } | null)?.from;
    return <Navigate to={from && from.startsWith('/') ? from : '/'} replace />;
  }

  return <Outlet />;
}
