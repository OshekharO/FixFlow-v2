import { Component, type ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/** Route-level safety net: a render crash shows a recoverable panel, not a blank page. */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  override componentDidCatch(error: Error): void {
    console.error(JSON.stringify({ event: 'ui_error', message: error.message }));
  }

  override render(): ReactNode {
    if (this.state.error === null) {
      return this.props.children;
    }
    return (
      <main className="mx-auto w-full max-w-xl p-4 pt-16 sm:p-6">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <AlertTriangle className="size-5 text-danger" aria-hidden />
              Something went wrong
            </CardTitle>
            <CardDescription>
              The interface hit an unexpected error. Reloading the page usually resolves it; your
              saved work is unaffected because nothing has been submitted yet.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button
              variant="secondary"
              onClick={() => {
                window.location.reload();
              }}
            >
              Reload page
            </Button>
          </CardContent>
        </Card>
      </main>
    );
  }
}
