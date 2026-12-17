import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { Sliders } from 'lucide-react';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { PERMISSIONS } from '@fixflow/shared';
import {
  getOrganizationSettings,
  updateOrganizationSettings,
  type OrganizationSettings,
} from '@/lib/api';
import { useSession } from '@/lib/session';

const _settingsSchema = z.object({
  timezone: z.string().min(1, 'Timezone is required').max(64),
  currency: z.string().min(1, 'Currency is required').max(10),
});

type SettingsValues = z.infer<typeof _settingsSchema>;

export default function OrganizationSettingsPage() {
  const session = useSession();
  const currentOrgId = session.currentOrgId;
  const hasSettingsPermission = session.hasPermission(PERMISSIONS.organizationSettingsManage);

  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const settingsQuery = useQuery({
    queryKey: ['org-settings', currentOrgId],
    queryFn: () => getOrganizationSettings(currentOrgId ?? '').then((res) => res.settings),
    enabled: Boolean(currentOrgId) && hasSettingsPermission,
  });

  const settings: OrganizationSettings | undefined = settingsQuery.data;

  const onSave = async (values: SettingsValues) => {
    if (!currentOrgId) return;
    setBusy(true);
    setActionError(null);
    setNotice(null);
    try {
      await updateOrganizationSettings(currentOrgId, values);
      setNotice('Organization settings saved.');
      await settingsQuery.refetch();
    } catch {
      setActionError('Could not save settings. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  if (!hasSettingsPermission) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <h1 className="text-2xl font-semibold tracking-tight">Organization Settings</h1>
        <p className="text-sm text-text-secondary">
          You do not have permission to manage organization settings.
        </p>
      </div>
    );
  }

  if (settingsQuery.isPending) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <h1 className="text-2xl font-semibold tracking-tight">Organization Settings</h1>
        <p className="text-sm text-text-secondary">Loading settings…</p>
      </div>
    );
  }

  if (settingsQuery.isError) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <h1 className="text-2xl font-semibold tracking-tight">Organization Settings</h1>
        <p className="text-sm text-text-secondary">Could not load settings. Please refresh.</p>
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Organization Settings</h1>
        <p className="mt-1 max-w-2xl text-sm text-text-secondary">
          Configure timezone and currency for{' '}
          <span className="font-medium">{session.currentOrg?.name}</span>.
        </p>
      </div>

      {notice ? (
        <Card className="border-border bg-muted/50">
          <CardHeader>
            <CardTitle className="text-sm">{notice}</CardTitle>
          </CardHeader>
        </Card>
      ) : null}
      {actionError ? (
        <Card className="border-input bg-destructive/10">
          <CardHeader>
            <CardTitle className="text-sm">{actionError}</CardTitle>
          </CardHeader>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Sliders className="size-5" aria-hidden />
            General settings
          </CardTitle>
          <CardDescription>
            Timezone and currency apply to dates and cost reporting.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form
            className="flex max-w-md flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              const formData = new FormData(event.currentTarget);
              const values: SettingsValues = {
                timezone: formData.get('timezone') as string,
                currency: formData.get('currency') as string,
              };
              void onSave(values);
            }}
            noValidate
          >
            <div className="flex flex-col gap-2">
              <label className="text-sm font-medium text-text-secondary block">Timezone</label>
              <Input
                id="timezone"
                type="text"
                defaultValue={settings?.timezone ?? 'UTC'}
                placeholder="e.g. America/New_York"
              />
              <p className="text-xs text-text-muted">
                IANA timezone identifier (e.g. UTC, America/New_York, Europe/London).
              </p>
            </div>
            <div className="flex flex-col gap-2">
              <label className="text-sm font-medium text-text-secondary block">Currency</label>
              <Input
                id="currency"
                type="text"
                defaultValue={settings?.currency ?? 'USD'}
                placeholder="e.g. USD"
                maxLength={10}
              />
              <p className="text-xs text-text-muted">
                ISO 4217 currency code (e.g. USD, EUR, GBP). Changing currency does not convert
                historical cost records.
              </p>
            </div>
            <Button type="submit" disabled={busy} className="self-start">
              {busy ? 'Saving…' : 'Save settings'}
            </Button>
          </form>
        </CardContent>
        <CardFooter>
          {settings && (
            <div className="text-xs text-text-secondary">
              Last updated:{' '}
              {new Date(settings.updatedAt).toLocaleDateString(undefined, {
                year: 'numeric',
                month: 'short',
                day: 'numeric',
              })}
            </div>
          )}
        </CardFooter>
      </Card>
    </div>
  );
}
