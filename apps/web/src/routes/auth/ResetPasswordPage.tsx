import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { AuthClientError, resetPassword } from '@/lib/auth';
import { AuthShell, Field, FormError } from './AuthLayout';

const resetSchema = z
  .object({
    newPassword: z
      .string()
      .min(10, 'Password must be at least 10 characters')
      .max(128, 'Password must be at most 128 characters'),
    confirmPassword: z.string().min(1, 'Confirm your password'),
  })
  .refine((values) => values.newPassword === values.confirmPassword, {
    path: ['confirmPassword'],
    message: 'Passwords do not match',
  });

type ResetValues = z.infer<typeof resetSchema>;

export default function ResetPasswordPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [serverError, setServerError] = useState<string | null>(null);
  // Better Auth redirects the emailed link back here with ?token=… (the
  // token is the final path segment of the API URL, ADR-0014).
  const token = searchParams.get('token');

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ResetValues>({ resolver: zodResolver(resetSchema) });

  const onSubmit = async (values: ResetValues) => {
    if (!token) return;
    setServerError(null);
    try {
      await resetPassword(token, values.newPassword);
    } catch (err) {
      if (err instanceof AuthClientError && err.status === 429) {
        setServerError('Too many attempts. Wait a minute and try again.');
      } else {
        setServerError(
          'This reset link is invalid or has expired. Request a new one from the forgot-password page.',
        );
      }
      return;
    }
    // Reset revokes all sessions server-side; sign in fresh.
    navigate('/login', {
      replace: true,
      state: { message: 'Password updated. Sign in with your new password.' },
    });
  };

  return (
    <AuthShell
      title="Set a new password"
      description="Choose a new password for your FixFlow account."
    >
      {!token ? (
        <>
          <FormError message="This reset link is invalid or has expired. Request a new one from the forgot-password page." />
          <p className="text-sm text-text-secondary">
            <Link to="/forgot-password" className="text-primary hover:underline">
              Request a new reset link
            </Link>
          </p>
        </>
      ) : (
        <>
          {serverError ? <FormError message={serverError} /> : null}
          <form className="flex flex-col gap-4" onSubmit={handleSubmit(onSubmit)} noValidate>
            <Field
              label="New password (at least 10 characters)"
              htmlFor="newPassword"
              error={errors.newPassword?.message}
            >
              <Input
                id="newPassword"
                type="password"
                autoComplete="new-password"
                aria-invalid={Boolean(errors.newPassword)}
                {...register('newPassword')}
              />
            </Field>
            <Field
              label="Confirm new password"
              htmlFor="confirmPassword"
              error={errors.confirmPassword?.message}
            >
              <Input
                id="confirmPassword"
                type="password"
                autoComplete="new-password"
                aria-invalid={Boolean(errors.confirmPassword)}
                {...register('confirmPassword')}
              />
            </Field>
            <Button type="submit" disabled={isSubmitting} className="w-full">
              {isSubmitting ? 'Updating password…' : 'Update password'}
            </Button>
          </form>
        </>
      )}
    </AuthShell>
  );
}
