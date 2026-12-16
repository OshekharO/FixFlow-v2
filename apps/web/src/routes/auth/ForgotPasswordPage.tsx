import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link } from 'react-router-dom';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { requestPasswordReset } from '@/lib/auth';
import { AuthShell, Field, FormError } from './AuthLayout';

const forgotSchema = z.object({
  email: z.email('Enter a valid email address'),
});

type ForgotValues = z.infer<typeof forgotSchema>;

export default function ForgotPasswordPage() {
  const [sent, setSent] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ForgotValues>({ resolver: zodResolver(forgotSchema) });

  const onSubmit = async (values: ForgotValues) => {
    setServerError(null);
    try {
      await requestPasswordReset(values.email);
    } catch {
      // Even on request failure we keep the response generic below; only a
      // network-level failure is surfaced, without account enumeration.
      setServerError('Could not send the reset email right now. Please try again later.');
      return;
    }
    setSent(true);
  };

  return (
    <AuthShell
      title="Reset your password"
      description="Enter your account email and we will send a reset link."
    >
      {sent ? (
        <>
          <FormError
            tone="success"
            message="If an account exists for that email, a password reset link is on its way. Check your inbox (and spam folder)."
          />
          <p className="text-sm text-text-secondary">
            <Link to="/login" className="text-primary hover:underline">
              Back to sign in
            </Link>
          </p>
        </>
      ) : (
        <>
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
            <Button type="submit" disabled={isSubmitting} className="w-full">
              {isSubmitting ? 'Sending…' : 'Send reset link'}
            </Button>
          </form>
          <p className="text-sm text-text-secondary">
            Remembered it?{' '}
            <Link to="/login" className="text-primary hover:underline">
              Sign in
            </Link>
          </p>
        </>
      )}
    </AuthShell>
  );
}
