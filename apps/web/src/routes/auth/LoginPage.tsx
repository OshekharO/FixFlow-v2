import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { AuthClientError, signIn } from '@/lib/auth';
import { AuthShell, Field, FormError } from './AuthLayout';

const loginSchema = z.object({
  email: z.email('Enter a valid email address'),
  password: z.string().min(1, 'Enter your password'),
});

type LoginValues = z.infer<typeof loginSchema>;

export default function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const [serverError, setServerError] = useState<string | null>(null);

  const from = (location.state as { from?: string } | null)?.from;
  const notice =
    (location.state as { message?: string } | null)?.message ??
    (new URLSearchParams(location.search).get('reason') === 'session-expired'
      ? 'Your session has expired. Sign in again to continue.'
      : null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginValues>({ resolver: zodResolver(loginSchema) });

  const onSubmit = async (values: LoginValues) => {
    setServerError(null);
    try {
      await signIn(values.email, values.password);
    } catch (err) {
      // Generic on purpose: never reveal whether the email exists or the
      // password was wrong (ADR-0014 enumeration resistance).
      if (err instanceof AuthClientError && err.status === 429) {
        setServerError('Too many attempts. Wait a minute and try again.');
      } else {
        setServerError('Email or password is incorrect. Please try again.');
      }
      return;
    }
    await queryClient.invalidateQueries({ queryKey: ['me'] });
    navigate(from && from.startsWith('/') ? from : '/', { replace: true });
  };

  return (
    <AuthShell title="Sign in to FixFlow" description="Use your organization account credentials.">
      {notice ? <FormError tone="info" message={notice} /> : null}
      {serverError ? <FormError message={serverError} /> : null}
      <form className="flex flex-col gap-4" onSubmit={handleSubmit(onSubmit)} noValidate>
        <Field label="Email" htmlFor="email" error={errors.email?.message}>
          <Input
            id="email"
            type="email"
            autoComplete="email"
            placeholder="you@example.com"
            aria-invalid={Boolean(errors.email)}
            {...register('email')}
          />
        </Field>
        <Field label="Password" htmlFor="password" error={errors.password?.message}>
          <Input
            id="password"
            type="password"
            autoComplete="current-password"
            aria-invalid={Boolean(errors.password)}
            {...register('password')}
          />
        </Field>
        <Button type="submit" disabled={isSubmitting} className="w-full">
          {isSubmitting ? 'Signing in…' : 'Sign in'}
        </Button>
      </form>
      <div className="flex flex-col gap-2 text-sm text-text-secondary">
        <Link to="/forgot-password" className="text-primary hover:underline">
          Forgot your password?
        </Link>
        <p>
          No account yet?{' '}
          <Link to="/register" className="text-primary hover:underline">
            Create one
          </Link>
        </p>
      </div>
    </AuthShell>
  );
}
