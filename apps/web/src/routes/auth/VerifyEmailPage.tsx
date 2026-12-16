import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { sendVerificationEmail } from '@/lib/auth';
import { useSession } from '@/lib/session';
import { AuthShell, FormError } from './AuthLayout';

/**
 * Landing page for the emailed verification link. Better Auth verifies the
 * token on the API and redirects here; on success it adds `?token=…`, on
 * failure `?error=…`. Signed-in users who have not verified yet (Phase 2
 * does not require verification, ADR-0014) can resend from here.
 */
export default function VerifyEmailPage() {
  const [searchParams] = useSearchParams();
  const { status, user, refreshSession } = useSession();
  const [resendState, setResendState] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');

  const error = searchParams.get('error');
  const hasToken = searchParams.has('token');
  const verifiedByLink = hasToken && !error;

  const handleResend = async () => {
    if (!user) return;
    setResendState('sending');
    try {
      await sendVerificationEmail(user.email);
      setResendState('sent');
    } catch {
      setResendState('error');
    }
  };

  return (
    <AuthShell
      title="Verify your email"
      description="Confirming your email keeps your account recoverable."
    >
      {error ? (
        <>
          <FormError message="This verification link is invalid or has expired. You can request a new one below." />
          {status === 'authed' && user && !user.emailVerified ? (
            <ResendBlock state={resendState} onResend={handleResend} />
          ) : (
            <p className="text-sm text-text-secondary">
              <Link to="/login" className="text-primary hover:underline">
                Sign in
              </Link>{' '}
              and request a new verification email.
            </p>
          )}
        </>
      ) : verifiedByLink ? (
        <>
          <FormError tone="success" message="Your email has been verified." />
          <p className="text-sm text-text-secondary">
            <Link to="/" className="text-primary hover:underline">
              Continue to FixFlow
            </Link>
          </p>
        </>
      ) : status === 'authed' && user?.emailVerified ? (
        <FormError tone="success" message="Your email is already verified." />
      ) : status === 'authed' && user ? (
        <>
          <p className="text-sm text-text-secondary">
            We have not confirmed <span className="font-medium text-foreground">{user.email}</span>{' '}
            yet. Verification is optional in this release, but a verified address is required to
            reset your password by email later.
          </p>
          <ResendBlock state={resendState} onResend={handleResend} />
        </>
      ) : status === 'loading' ? (
        <p role="status" className="text-sm text-text-secondary">
          Checking your session…
        </p>
      ) : (
        <p className="text-sm text-text-secondary">
          Check your inbox for the verification link, or{' '}
          <Link to="/login" className="text-primary hover:underline">
            sign in
          </Link>{' '}
          to resend it.
        </p>
      )}
      {status === 'authed' ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="self-start"
          onClick={() => void refreshSession()}
        >
          Refresh account status
        </Button>
      ) : null}
    </AuthShell>
  );
}

function ResendBlock({
  state,
  onResend,
}: {
  state: 'idle' | 'sending' | 'sent' | 'error';
  onResend: () => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      {state === 'sent' ? (
        <FormError tone="success" message="Verification email sent. Check your inbox." />
      ) : null}
      {state === 'error' ? (
        <FormError message="Could not send the verification email right now. Please try again later." />
      ) : null}
      <Button
        type="button"
        variant="secondary"
        disabled={state === 'sending' || state === 'sent'}
        onClick={onResend}
      >
        {state === 'sending'
          ? 'Sending…'
          : state === 'sent'
            ? 'Email sent'
            : 'Resend verification email'}
      </Button>
    </div>
  );
}
