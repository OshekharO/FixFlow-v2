import { useState, useEffect } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Mail, CheckCircle, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { FormError } from './AuthLayout';
import { useSession } from '@/lib/session';
import { ROUTES } from '@/lib/routes';
import { fetchData, mutateData } from '@/lib/api';
import { signIn, signUp } from '@/lib/auth';
import { AuthShell } from './AuthLayout';

interface AcceptInvitationData {
  email: string;
  role: string;
  organizationName: string;
  expiresAt: string;
}

export default function AcceptInvitationPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { status: sessionStatus, user, refreshSession } = useSession();

  const invitationId = searchParams.get('invitationId') ?? '';
  const errorParam = searchParams.get('error');
  const successParam = searchParams.get('success');

  const [invitation, setInvitation] = useState<AcceptInvitationData | null>(null);
  const [loading, setLoading] = useState(true);
  const [accepting, setAccepting] = useState(false);
  const [error, setError] = useState<string | null>(errorParam ?? null);
  const [success, setSuccess] = useState<string | null>(successParam ?? null);
  const [password, setPassword] = useState('');

  useEffect(() => {
    if (!invitationId) {
      setError('Invalid invitation link. No invitation ID provided.');
      setLoading(false);
      return;
    }

    const loadInvitation = async () => {
      try {
        const res = (await fetchData(`/api/v1/organization/invitations/${invitationId}`, {
          type: 'object',
          properties: {
            id: { type: 'string' },
            email: { type: 'string' },
            role: { type: 'string' },
            status: { type: 'string' },
            expiresAt: { type: 'string' },
            organizationName: { type: 'string' },
          },
          required: ['id', 'email', 'role', 'status', 'expiresAt', 'organizationName'],
        } as any)) as { status: string; email: string; role: string; organizationName: string; expiresAt: string };
        
        if (res.status !== 'pending') {
          setError(`This invitation is ${res.status} and cannot be accepted.`);
          setLoading(false);
          return;
        }

        if (new Date(res.expiresAt) < new Date()) {
          setError('This invitation has expired.');
          setLoading(false);
          return;
        }

        setInvitation({
          email: res.email,
          role: res.role,
          organizationName: res.organizationName,
          expiresAt: res.expiresAt,
        });
      } catch (err) {
        setError('Could not load invitation details. The invitation may not exist.');
      } finally {
        setLoading(false);
      }
    };

    loadInvitation();
  }, [invitationId]);

  const handleAccept = async () => {
    if (!invitation || accepting) return;
    
    setAccepting(true);
    setError(null);
    
    try {
      // Then accept the invitation
      await mutateData(`/api/v1/organization/invitations/${invitationId}/accept`, {
        type: 'object',
        properties: {},
      } as any, {
        method: 'POST',
      });

      // Refresh session to get new membership
      await refreshSession();
      await queryClient.invalidateQueries({ queryKey: ['me'] });

      setSuccess('Invitation accepted! You are now a member of the organization.');
      
      // Redirect to dashboard after a short delay
      setTimeout(() => {
        navigate(ROUTES.overview, { replace: true });
      }, 2000);
    } catch (err: any) {
      if (err?.status === 400 && err?.message?.includes('expired')) {
        setError('This invitation has expired.');
      } else if (err?.status === 400 && err?.message?.includes('not pending')) {
        setError('This invitation is no longer valid.');
      } else {
        setError(err?.message || 'Could not accept invitation. Please try again.');
      }
    } finally {
      setAccepting(false);
    }
  };

  const handleSignIn = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!invitation || !password || accepting) return;
    
    setAccepting(true);
    setError(null);
    
    try {
      // Sign in with the invited email
      await signIn(invitation.email, password);
      
      // Then accept the invitation
      await handleAccept();
    } catch (err: any) {
      setAccepting(false);
      if (err?.status === 401 || err?.code === 'INVALID_CREDENTIALS') {
        // User doesn't have an account - they can use "Create account & accept" below
        setError('No account found for this email. Please create a password to accept the invitation.');
      } else {
        setError(err?.message || 'Could not sign in. Please try again.');
      }
    }
  };

  const handleCreateAccount = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!invitation || !password || accepting) return;
    
    setAccepting(true);
    setError(null);
    
    try {
      // Create account
      await signUp((invitation.email.split('@')[0] ?? invitation.email), invitation.email, password);
      
      // Then accept the invitation (session is now set)
      await handleAccept();
    } catch (err: any) {
      setAccepting(false);
      setError(err?.message || 'Could not create account and accept invitation. Please try again.');
    }
  };

  if (loading) {
    return (
      <AuthShell title="Accept Invitation" description="Loading invitation details…">
        <div className="flex items-center justify-center py-12">
          <Loader2 className="size-8 animate-spin text-primary" aria-hidden />
        </div>
      </AuthShell>
    );
  }

  if (error && !invitation) {
    return (
      <AuthShell title="Invalid Invitation" description="This invitation link is not valid.">
        <FormError message={error} />
        <p className="text-sm text-text-secondary">
          <Link to="/login" className="text-primary hover:underline">
            Sign in
          </Link>{' '}
          or request a new invitation.
        </p>
      </AuthShell>
    );
  }

  if (!invitation) {
    return (
      <AuthShell title="Accept Invitation" description="Loading invitation details…">
        <div className="flex items-center justify-center py-12">
          <Loader2 className="size-8 animate-spin text-primary" aria-hidden />
        </div>
      </AuthShell>
    );
  }

  const isExpired = new Date(invitation.expiresAt) < new Date();

  return (
    <AuthShell
      title={success ? 'Invitation Accepted' : 'Accept Invitation'}
      description={
        success
          ? 'You have successfully joined the organization.'
          : `You've been invited to join <strong>${invitation.organizationName}</strong> as a <strong>${invitation.role.replace('_', ' ')}</strong>.`
      }
    >
      {error ? <FormError message={error} /> : null}
      {success ? (
        <>
          <Card className="border-border bg-green-50 dark:bg-green-950/20">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-green-700 dark:text-green-400">
                <CheckCircle className="size-5" aria-hidden />
                {success}
              </CardTitle>
            </CardHeader>
          </Card>
          <p className="text-sm text-text-secondary">
            Redirecting to dashboard…
            <Loader2 className="size-4 animate-spin inline-block ml-2" aria-hidden />
          </p>
        </>
      ) : (
        <>
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Mail className="size-5" aria-hidden />
                Invitation Details
              </CardTitle>
              <CardDescription>
                Expires {new Date(invitation.expiresAt).toLocaleDateString(undefined, {
                  month: 'short',
                  day: 'numeric',
                  year: 'numeric',
                })}
                {isExpired ? ' (expired)' : ''}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div>
                <label className="text-sm font-medium text-text-secondary block">Email</label>
                <p className="font-medium">{invitation.email}</p>
              </div>
              <div>
                <label className="text-sm font-medium text-text-secondary block">Role</label>
                <p className="font-medium capitalize">{invitation.role.replace('_', ' ')}</p>
              </div>
              <div>
                <label className="text-sm font-medium text-text-secondary block">Organization</label>
                <p className="font-medium">{invitation.organizationName}</p>
              </div>
            </CardContent>
          </Card>

          {sessionStatus === 'authed' && user?.email === invitation.email ? (
            // User is already signed in with the invited email
            <Button
              className="w-full"
              onClick={handleAccept}
              disabled={accepting || isExpired}
            >
              {accepting ? (
                <>
                  <Loader2 className="size-4 animate-spin mr-2" aria-hidden />
                  Accepting…
                </>
              ) : (
                'Accept Invitation'
              )}
            </Button>
          ) : (
            // User needs to sign in or create account
            <div className="space-y-4">
              <p className="text-sm text-text-secondary">
                {sessionStatus === 'authed'
                  ? 'You are signed in with a different account. Please sign out first, or sign in with the invited email below.'
                  : 'Sign in with the invited email address, or create a new account to accept this invitation.'}
              </p>

              <div className="space-y-3">
                <label htmlFor="password" className="text-sm font-medium text-text-secondary block">
                  Password <span className="text-destructive">*</span>
                </label>
                <Input
                  id="password"
                  type="password"
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="At least 10 characters"
                  required
                  minLength={10}
                  disabled={accepting}
                />
                <div className="flex gap-3">
                  <Button
                    type="button"
                    onClick={handleSignIn}
                    disabled={accepting || !password}
                    className="flex-1"
                  >
                    {accepting ? (
                      <>
                        <Loader2 className="size-4 animate-spin mr-2" aria-hidden />
                        Signing in…
                      </>
                    ) : (
                      'Sign in & accept'
                    )}
                  </Button>
                  <Button
                    type="button"
                    onClick={handleCreateAccount}
                    disabled={accepting || !password}
                    variant="secondary"
                    className="flex-1"
                  >
                    {accepting ? (
                      <>
                        <Loader2 className="size-4 animate-spin mr-2" aria-hidden />
                        Creating account…
                      </>
                    ) : (
                      'Create account & accept'
                    )}
                  </Button>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </AuthShell>
  );
}