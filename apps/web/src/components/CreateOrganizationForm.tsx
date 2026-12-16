import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { createOrganizationResponseSchema } from '@fixflow/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { mutateData } from '@/lib/api';
import { useSession } from '@/lib/session';
import { Field, FormError } from '@/routes/auth/AuthLayout';

const createOrgSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Organization name must be at least 2 characters')
    .max(120, 'Organization name must be at most 120 characters'),
});

type CreateOrgValues = z.infer<typeof createOrgSchema>;

/**
 * Bootstrap a new organization (the caller becomes `org_admin` atomically,
 * server-side). On success the session is refreshed and the new
 * organization becomes active.
 */
export function CreateOrganizationForm() {
  const { switchOrganization, refreshSession } = useSession();
  const queryClient = useQueryClient();
  const [serverError, setServerError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<CreateOrgValues>({ resolver: zodResolver(createOrgSchema) });

  const onSubmit = async (values: CreateOrgValues) => {
    setServerError(null);
    try {
      const created = await mutateData('/api/v1/organizations', createOrganizationResponseSchema, {
        method: 'POST',
        body: { name: values.name },
      });
      reset();
      await refreshSession();
      await switchOrganization(created.organization.id);
      await queryClient.invalidateQueries();
    } catch {
      setServerError('Could not create the organization. Please try again.');
    }
  };

  return (
    <form className="flex flex-col gap-3" onSubmit={handleSubmit(onSubmit)} noValidate>
      {serverError ? <FormError message={serverError} /> : null}
      <Field label="Organization name" htmlFor="new-org-name" error={errors.name?.message}>
        <Input
          id="new-org-name"
          type="text"
          autoComplete="organization"
          placeholder="Acme Facilities"
          aria-invalid={Boolean(errors.name)}
          {...register('name')}
        />
      </Field>
      <Button type="submit" disabled={isSubmitting} className="self-start">
        {isSubmitting ? 'Creating…' : 'Create organization'}
      </Button>
    </form>
  );
}
