import { useCallback, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, CheckCircle2, Clock, RefreshCw } from 'lucide-react';
import {
  PERMISSIONS,
  notificationListResponseSchema,
  notificationTypeValues,
  type NotificationListResponse,
} from '@fixflow/shared';
import { EmptyState } from '@/components/EmptyState';
import { PageHeader } from '@/components/PageHeader';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, selectClassName } from '@/components/ui/input';
import { getNotifications, markAllNotificationsRead, markNotificationRead } from '@/lib/api';
import { ROUTES } from '@/lib/routes';
import { useSession } from '@/lib/session';

const PAGE_TITLE = 'Notifications';

function typeLabel(type: string): string {
  const labels: Record<string, string> = {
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

export default function NotificationsPage() {
  const { currentOrgId, hasPermission } = useSession();
  const queryClient = useQueryClient();

  const canView = hasPermission(PERMISSIONS.notificationsView);

  const [includeRead, setIncludeRead] = useState(false);
  const [typeFilter, setTypeFilter] = useState<'all' | string>('all');

  const {
    data: notificationsData,
    isLoading: notificationsLoading,
    refetch: refetchNotifications,
  } = useQuery({
    queryKey: ['notifications', currentOrgId, includeRead, typeFilter],
    queryFn: async () => {
      if (!currentOrgId) throw new Error('No organization selected');
      return getNotifications(currentOrgId, {
        includeRead,
        limit: 50,
        offset: 0,
      });
    },
    enabled: Boolean(currentOrgId) && canView,
  });

  const notifications: NotificationListResponse['items'] = notificationsData?.items ?? [];
  const unreadCount = notificationsData?.unreadCount ?? 0;

  const readMutation = useMutation({
    mutationFn: (notificationId: string) =>
      markNotificationRead(currentOrgId ?? '', notificationId),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: ['notifications', currentOrgId, includeRead, typeFilter],
      });
    },
  });

  const markAllMutation = useMutation({
    mutationFn: () => markAllNotificationsRead(currentOrgId ?? ''),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: ['notifications', currentOrgId, includeRead, typeFilter],
      });
    },
  });

  if (!currentOrgId) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <PageHeader title={PAGE_TITLE} description="In-app notifications for your organization." />
        <EmptyState
          icon={Clock}
          title="No organization selected"
          description="Select an organization to see its notifications."
        />
      </div>
    );
  }

  if (!canView) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <PageHeader title={PAGE_TITLE} description="In-app notifications for your organization." />
        <EmptyState
          icon={CheckCircle2}
          title="Notifications are not available for your role"
          description="Your current permissions do not include viewing notifications in this organization."
        />
      </div>
    );
  }

  const filtered = notifications.filter((n) => typeFilter === 'all' || n.type === typeFilter);

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title={PAGE_TITLE}
        description={
          unreadCount > 0
            ? `${unreadCount} unread notification${unreadCount === 1 ? '' : 's'} for ${notificationsData ? notificationsData.total : 0} total.`
            : 'All caught up.'
        }
      >
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => {
              void markAllMutation.mutateAsync().catch(() => undefined);
            }}
            disabled={markAllMutation.isPending || unreadCount === 0}
          >
            {markAllMutation.isPending ? 'Marking all…' : 'Mark all as read'}
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void refetchNotifications()}
          >
            <RefreshCw size={14} aria-hidden />
          </Button>
        </div>
      </PageHeader>

      {notificationsLoading ? (
        <div className="flex flex-col gap-2" role="status" aria-label="Loading notifications">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-20 animate-pulse rounded-lg bg-surface-hover" />
          ))}
        </div>
      ) : notifications.length === 0 ? (
        <EmptyState
          icon={CheckCircle2}
          title="No notifications"
          description={
            includeRead
              ? 'No notifications match your filters.'
              : 'You have no unread notifications. Everything is up to date.'
          }
        >
          {!includeRead ? (
            <Button type="button" variant="secondary" onClick={() => setIncludeRead(true)}>
              Show read notifications
            </Button>
          ) : null}
        </EmptyState>
      ) : (
        <>
          <div className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {filtered.map((notification) => (
              <Card
                key={notification.id}
                className={`min-w-0 ${notification.readAt === null ? 'border border-primary' : ''}`}
              >
                <CardHeader className="flex flex-row items-start justify-between gap-2 pb-2">
                  <div className="flex items-center gap-2">
                    <Bell className="size-4 shrink-0" aria-hidden />
                    <CardTitle className="text-sm font-semibold">
                      {typeLabel(notification.type)}
                    </CardTitle>
                    {notification.readAt === null ? (
                      <span
                        className="inline-flex size-1.5 rounded-full bg-primary"
                        aria-label="Unread"
                      />
                    ) : null}
                  </div>
                  <span className="text-xs text-text-muted">
                    {new Date(notification.createdAt).toLocaleString()}
                  </span>
                </CardHeader>
                <CardContent className="pt-0">
                  <p className="text-sm leading-relaxed">{notification.title}</p>
                  {notification.body ? (
                    <p className="mt-1 text-xs text-text-secondary">{notification.body}</p>
                  ) : null}
                  {notification.entityType && notification.entityId ? (
                    <p className="mt-2 text-[0.75rem] text-text-muted">
                      {notification.entityType}: {notification.entityId}
                    </p>
                  ) : null}
                </CardContent>
                <CardFooter className="flex items-center justify-between gap-2 pt-2">
                  <select
                    value={typeFilter}
                    onChange={(e) => setTypeFilter(e.target.value as 'all' | string)}
                    className={selectClassName}
                  >
                    <option value="all">All types</option>
                    {notificationTypeValues.map((t) => (
                      <option key={t} value={t}>
                        {typeLabel(t)}
                      </option>
                    ))}
                  </select>
                  {notification.readAt === null ? (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        void readMutation.mutateAsync(notification.id).catch(() => undefined);
                      }}
                      disabled={readMutation.isPending}
                    >
                      {readMutation.isPending ? '…' : 'Mark read'}
                    </Button>
                  ) : null}
                </CardFooter>
              </Card>
            ))}
          </div>

          <div className="flex items-center justify-end gap-2">
            {!includeRead && notificationsData && notificationsData.total > filtered.length ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setIncludeRead(true)}
              >
                Show read notifications
              </Button>
            ) : null}
            {includeRead && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setIncludeRead(false)}
              >
                Show unread only
              </Button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
