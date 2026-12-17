import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell } from 'lucide-react';
import {
  mandatoryNotificationTypeValues,
  optionalNotificationTypeValues,
  PERMISSIONS,
  type NotificationPreference,
  type NotificationPreferenceType,
} from '@fixflow/shared';
import { PageHeader } from '@/components/PageHeader';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { getNotificationPreferences, updateNotificationPreferences } from '@/lib/api';
import { useSession } from '@/lib/session';

const PAGE_TITLE = 'Notification preferences';

function typeLabel(type: string): string {
  const labels: Record<string, string> = {
    'auth.security': 'Security alert',
    'system.maintenance': 'System maintenance',
    'billing.alert': 'Billing alert',
    'request.status_changed': 'Request status changed',
    'request.assigned': 'Request assigned',
    'request.priority_changed': 'Request priority changed',
    'work_order.assigned': 'Work order assigned',
    'work_order.completion_submitted': 'Work order completion submitted',
    'work_order.completion_verified': 'Work order completion verified',
    'work_order.completion_rejected': 'Work order completion rejected',
    'sla.breach_warning': 'SLA breach warning',
    'sla.breached': 'SLA breached',
    'sla.escalated': 'SLA escalated',
    'schedule.due': 'Schedule due',
    'schedule.occurrence_generated': 'PM occurrence generated',
  };
  return labels[type] ?? type.replace(/[._]/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function typeDescription(type: string): string {
  const descriptions: Record<string, string> = {
    'auth.security':
      'Security-related events (password changes, new logins, MFA). Cannot be disabled.',
    'system.maintenance': 'Platform maintenance windows and downtime notices. Cannot be disabled.',
    'billing.alert': 'Billing and subscription alerts. Cannot be disabled.',
    'request.status_changed': 'When a maintenance request changes status.',
    'request.assigned': 'When a request is assigned to you.',
    'request.priority_changed': 'When a request priority is updated.',
    'work_order.assigned': 'When a work order is assigned to you.',
    'work_order.completion_submitted': 'When a work order completion is submitted for review.',
    'work_order.completion_verified': 'When a work order completion is verified.',
    'work_order.completion_rejected': 'When a work order completion is rejected.',
    'sla.breach_warning': 'When an SLA is approaching its deadline.',
    'sla.breached': 'When an SLA has been breached.',
    'sla.escalated': 'When a breached SLA is escalated.',
    'schedule.due': 'When a scheduled task is due.',
    'schedule.occurrence_generated': 'When a preventive maintenance occurrence is generated.',
  };
  return descriptions[type] ?? '';
}

export default function NotificationPreferencesPage() {
  const { currentOrgId, hasPermission } = useSession();
  const queryClient = useQueryClient();

  const canView = hasPermission(PERMISSIONS.notificationsView);

  const {
    data: preferencesData,
    isLoading: preferencesLoading,
    refetch: refetchPreferences,
  } = useQuery({
    queryKey: ['notification-preferences', currentOrgId],
    queryFn: async () => {
      if (!currentOrgId) throw new Error('No organization selected');
      return getNotificationPreferences(currentOrgId);
    },
    enabled: Boolean(currentOrgId) && canView,
  });

  const preferences: NotificationPreference[] = preferencesData?.preferences ?? [];

  const updateMutation = useMutation({
    mutationFn: async (updates: Array<{ notificationType: string; enabled: boolean }>) => {
      if (!currentOrgId) throw new Error('No organization selected');
      return updateNotificationPreferences(currentOrgId, {
        preferences: updates.map((u) => ({
          notificationType: u.notificationType as NotificationPreferenceType,
          enabled: u.enabled,
        })),
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: ['notification-preferences', currentOrgId],
      });
    },
  });

  if (!currentOrgId) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <PageHeader title={PAGE_TITLE} description="Configure which notifications you receive." />
        <Card>
          <CardContent className="text-center py-10">
            <p className="text-sm text-text-secondary">
              Select an organization to manage its notification preferences.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (!canView) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <PageHeader title={PAGE_TITLE} description="Configure which notifications you receive." />
        <Card>
          <CardContent className="text-center py-10">
            <p className="text-sm text-text-secondary">
              You do not have permission to view notification preferences in this organization.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  const allTypes = [...mandatoryNotificationTypeValues, ...optionalNotificationTypeValues];

  const mandatoryPrefs = preferences.filter((p) =>
    mandatoryNotificationTypeValues.includes(
      p.notificationType as (typeof mandatoryNotificationTypeValues)[number],
    ),
  );
  const optionalPrefs = preferences.filter((p) =>
    optionalNotificationTypeValues.includes(
      p.notificationType as (typeof optionalNotificationTypeValues)[number],
    ),
  );

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title={PAGE_TITLE}
        description="Choose which notifications you receive. Security, maintenance, and billing alerts are always on."
      >
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => void refetchPreferences()}
          disabled={updateMutation.isPending}
        >
          {updateMutation.isPending ? 'Saving…' : 'Refresh'}
        </Button>
      </PageHeader>

      {preferencesLoading ? (
        <div className="flex flex-col gap-2" role="status" aria-label="Loading preferences">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-24 animate-pulse rounded-lg bg-surface-hover" />
          ))}
        </div>
      ) : (
        <>
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Bell className="size-4" aria-hidden />
                System notifications (always on)
              </CardTitle>
              <CardDescription>
                These notification types are required for platform operation and cannot be disabled.
              </CardDescription>
            </CardHeader>
            <CardContent className="pt-0">
              <div className="flex flex-col gap-3">
                {mandatoryPrefs.map((pref) => (
                  <div
                    key={pref.notificationType}
                    className="flex items-center justify-between py-2 border-b border-border last:border-b-0"
                  >
                    <div className="flex items-center gap-3">
                      <span className="text-sm font-medium">
                        {typeLabel(pref.notificationType)}
                      </span>
                      <span className="text-xs text-text-muted">
                        {typeDescription(pref.notificationType)}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={pref.enabled}
                        disabled
                        readOnly
                        aria-label={`${pref.notificationType} enabled`}
                      />
                      <span className="text-xs text-text-secondary">Required</span>
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Bell className="size-4" aria-hidden />
                Optional notifications
              </CardTitle>
              <CardDescription>
                Toggle the notification types you want to receive for this organization.
              </CardDescription>
            </CardHeader>
            <CardContent className="pt-0">
              <div className="flex flex-col gap-3">
                {optionalPrefs.map((pref) => (
                  <div
                    key={pref.notificationType}
                    className="flex items-center justify-between py-2 border-b border-border last:border-b-0"
                  >
                    <div className="flex items-center gap-3">
                      <span className="text-sm font-medium">
                        {typeLabel(pref.notificationType)}
                      </span>
                      <span className="text-xs text-text-muted">
                        {typeDescription(pref.notificationType)}
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={pref.enabled}
                      onChange={(e) => {
                        void updateMutation
                          .mutateAsync([
                            ...preferences.map((p) =>
                              p.notificationType === pref.notificationType
                                ? { ...p, enabled: e.target.checked }
                                : p,
                            ),
                          ])
                          .catch(() => undefined);
                      }}
                      disabled={updateMutation.isPending}
                      aria-label={`${pref.notificationType} notifications`}
                    />
                  </div>
                ))}
                {optionalPrefs.length === 0 && (
                  <p className="text-xs text-text-muted py-2">
                    No optional notification types available.
                  </p>
                )}
              </div>
            </CardContent>
            <CardFooter className="flex items-center justify-between">
              <span className="text-xs text-text-secondary">
                {updateMutation.isPending ? 'Saving…' : 'Changes save automatically.'}
              </span>
              {allTypes.some((t) => !preferences.some((p) => p.notificationType === t)) && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => void refetchPreferences()}
                >
                  Refresh
                </Button>
              )}
            </CardFooter>
          </Card>
        </>
      )}
    </div>
  );
}
