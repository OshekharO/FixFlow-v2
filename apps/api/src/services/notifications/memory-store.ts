import type {
  BackgroundJob,
  NotificationActor,
  NotificationsStore,
  NotificationView,
  OutboxEvent,
} from './store.js';

/**
 * In-process NotificationsStore for tests and local spikes ONLY.
 * Production wiring never selects this store: without DATABASE_URL the API
 * fails closed instead of faking data. Mutations are check-then-write with
 * no awaits in between, atomic within a single JS isolate (ADR-0015 semantics).
 */
export class MemoryNotificationsStore implements NotificationsStore {
  readonly notifications = new Map<string, NotificationView>();
  readonly outbox = new Map<string, OutboxEvent>(); // keyed by event_id
  readonly jobs = new Map<string, BackgroundJob>(); // keyed by job id
  readonly preferences = new Map<string, Map<string, boolean>>(); // membershipId -> type -> enabled

  /** Notification types that a user may never disable. */
  private readonly mandatoryTypes = new Set([
    'auth.security',
    'system.maintenance',
    'billing.alert',
  ]);

  /** Every known notification type key. */
  private readonly allTypes = [
    'auth.security',
    'system.maintenance',
    'billing.alert',
    'request.status_changed',
    'request.assigned',
    'request.priority_changed',
    'work_order.assigned',
    'work_order.completion_submitted',
    'work_order.completion_verified',
    'work_order.completion_rejected',
    'sla.breach_warning',
    'sla.breached',
    'sla.escalated',
    'schedule.due',
    'schedule.occurrence_generated',
  ];

  private notificationOwned(
    organizationId: string,
    notificationId: string,
  ): NotificationView | null {
    const n = this.notifications.get(notificationId);
    return n && n.organizationId === organizationId ? n : null;
  }

  private preferenceEnabled(membershipId: string, type: string): boolean {
    if (this.mandatoryTypes.has(type)) return true;
    const byType = this.preferences.get(membershipId);
    return byType?.get(type) ?? true;
  }

  async getNotification(
    organizationId: string,
    notificationId: string,
  ): Promise<NotificationView | null> {
    return this.notificationOwned(organizationId, notificationId);
  }

  async listNotifications(args: {
    organizationId: string;
    recipientMembershipId: string;
    includeRead?: boolean | undefined;
    limit: number;
    offset: number;
  }): Promise<{ items: NotificationView[]; total: number; unreadCount: number }> {
    let items = Array.from(this.notifications.values()).filter(
      (n) =>
        n.organizationId === args.organizationId &&
        n.recipientMembershipId === args.recipientMembershipId &&
        (args.includeRead === true || n.readAt === null),
    );
    const total = items.length;
    const unreadCount = items.filter((n) => n.readAt === null).length;
    items = items.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    items = items.slice(args.offset, args.offset + args.limit);
    return { items, total, unreadCount };
  }

  async createNotification(args: {
    organizationId: string;
    recipientMembershipId: string;
    type: string;
    title: string;
    body?: string | null | undefined;
    entityType?: string | undefined;
    entityId?: string | undefined;
    actor: NotificationActor;
  }): Promise<{ result: 'created'; notification: NotificationView }> {
    const id = crypto.randomUUID();
    const now = new Date();
    const notification: NotificationView = {
      id,
      organizationId: args.organizationId,
      recipientMembershipId: args.recipientMembershipId,
      type: args.type,
      title: args.title,
      body: args.body ?? null,
      entityType: args.entityType ?? null,
      entityId: args.entityId ?? null,
      readAt: null,
      createdAt: now,
    };
    this.notifications.set(id, notification);
    return { result: 'created', notification };
  }

  async markRead(args: {
    organizationId: string;
    notificationId: string;
    recipientMembershipId: string;
  }): Promise<{ result: 'updated'; notification: NotificationView } | { result: 'not_found' }> {
    const existing = this.notificationOwned(args.organizationId, args.notificationId);
    if (!existing) return { result: 'not_found' };
    if (existing.recipientMembershipId !== args.recipientMembershipId) {
      return { result: 'not_found' };
    }
    const updated: NotificationView = {
      ...existing,
      readAt: new Date(),
    };
    this.notifications.set(args.notificationId, updated);
    return { result: 'updated', notification: updated };
  }

  async markAllRead(args: {
    organizationId: string;
    recipientMembershipId: string;
  }): Promise<{ result: 'updated'; count: number }> {
    let count = 0;
    for (const [_id, n] of this.notifications) {
      if (
        n.organizationId === args.organizationId &&
        n.recipientMembershipId === args.recipientMembershipId &&
        n.readAt === null
      ) {
        n.readAt = new Date();
        count += 1;
      }
    }
    return { result: 'updated', count };
  }

  async getNotificationPreferences(args: {
    organizationId: string;
    membershipId: string;
  }): Promise<{ notificationType: string; enabled: boolean }[]> {
    return this.allTypes.map((type) => ({
      notificationType: type,
      enabled: this.preferenceEnabled(args.membershipId, type),
    }));
  }

  async updateNotificationPreferences(args: {
    organizationId: string;
    membershipId: string;
    preferences: Array<{ notificationType: string; enabled: boolean }>;
  }): Promise<{ notificationType: string; enabled: boolean }[]> {
    let byType = this.preferences.get(args.membershipId);
    if (!byType) {
      byType = new Map();
      this.preferences.set(args.membershipId, byType);
    }
    for (const p of args.preferences) {
      // Mandatory types are always enabled: force on regardless of input.
      byType.set(
        p.notificationType,
        this.mandatoryTypes.has(p.notificationType) ? true : p.enabled,
      );
    }
    return this.getNotificationPreferences({
      organizationId: args.organizationId,
      membershipId: args.membershipId,
    });
  }

  async createOutboxEvent(args: {
    organizationId: string;
    eventId: string;
    eventType: string;
    recipientMembershipId?: string | null;
    payload: Record<string, unknown>;
  }): Promise<{ result: 'created' | 'duplicate'; event: OutboxEvent }> {
    if (this.outbox.has(args.eventId)) {
      return { result: 'duplicate', event: this.outbox.get(args.eventId)! };
    }
    const now = new Date();
    const event: OutboxEvent = {
      id: crypto.randomUUID(),
      organizationId: args.organizationId,
      eventId: args.eventId,
      eventType: args.eventType,
      recipientMembershipId: args.recipientMembershipId ?? null,
      payload: args.payload,
      status: 'pending',
      attemptCount: 0,
      maxAttempts: 5,
      nextRetryAt: now,
      lastError: null,
      deliveredAt: null,
      claimedAt: null,
      leaseToken: null,
      leaseExpiresAt: null,
      createdAt: now,
      updatedAt: now,
    };
    this.outbox.set(args.eventId, event);
    return { result: 'created', event: { ...event } };
  }

  async claimDueOutboxEvents(args: {
    organizationId?: string | null;
    limit: number;
  }): Promise<OutboxEvent[]> {
    const now = new Date();
    const leaseToken = crypto.randomUUID();
    const candidates = Array.from(this.outbox.values()).filter(
      (e) =>
        (args.organizationId == null || e.organizationId === args.organizationId) &&
        (e.status === 'pending' ||
          (e.status === 'processing' && e.leaseExpiresAt !== null && e.leaseExpiresAt <= now)) &&
        e.nextRetryAt <= now,
    );
    candidates.sort((a, b) => a.nextRetryAt.getTime() - b.nextRetryAt.getTime());
    const claimed = candidates.slice(0, args.limit);
    const LEASE_TTL_SECONDS = 300;
    const MAX_RETRY_DELAY_SECONDS = 3600;
    for (const e of claimed) {
      e.status = 'processing';
      e.attemptCount += 1;
      e.claimedAt = now;
      e.leaseToken = leaseToken;
      e.leaseExpiresAt = new Date(now.getTime() + LEASE_TTL_SECONDS * 1000);
      const delaySeconds = Math.min(Math.pow(2, e.attemptCount) * 30, MAX_RETRY_DELAY_SECONDS);
      e.nextRetryAt = new Date(now.getTime() + delaySeconds * 1000);
      e.updatedAt = now;
    }
    return claimed.map((e) => ({ ...e }));
  }

  async resolveOutboxEvent(args: {
    eventId: string;
    organizationId: string;
    outcome: 'delivered' | 'failed';
    error?: string | null;
    leaseToken?: string | null;
  }): Promise<{ result: 'updated' | 'not_found' }> {
    const event = this.outbox.get(args.eventId);
    if (!event || event.organizationId !== args.organizationId) {
      return { result: 'not_found' };
    }
    // Stale owner rejection: only the current lease holder may resolve.
    if (event.leaseToken !== null && event.leaseToken !== (args.leaseToken ?? null)) {
      return { result: 'not_found' };
    }
    if (args.outcome === 'delivered') {
      event.status = 'delivered';
      event.deliveredAt = new Date();
    } else {
      event.lastError = args.error ?? null;
      if (event.attemptCount >= event.maxAttempts) {
        event.status = 'permanently_failed';
      } else {
        event.status = 'failed';
        const delaySeconds = Math.min(Math.pow(2, event.attemptCount + 1) * 30, 3600);
        event.nextRetryAt = new Date(Date.now() + delaySeconds * 1000);
      }
    }
    event.leaseToken = null;
    event.leaseExpiresAt = null;
    event.claimedAt = null;
    event.updatedAt = new Date();
    return { result: 'updated' };
  }

  async createBackgroundJob(args: {
    jobType: string;
    organizationId?: string | null;
    payload: Record<string, unknown>;
  }): Promise<BackgroundJob> {
    const now = new Date();
    const job: BackgroundJob = {
      id: crypto.randomUUID(),
      jobType: args.jobType,
      organizationId: args.organizationId ?? null,
      status: 'pending',
      payload: args.payload,
      attemptCount: 0,
      maxAttempts: 3,
      nextRunAt: now,
      lastError: null,
      startedAt: null,
      completedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    this.jobs.set(job.id, job);
    return { ...job };
  }

  async claimDueBackgroundJobs(args: { limit: number }): Promise<BackgroundJob[]> {
    const now = new Date();
    const candidates = Array.from(this.jobs.values()).filter(
      (j) => j.status === 'pending' && j.nextRunAt <= now,
    );
    candidates.sort((a, b) => a.nextRunAt.getTime() - b.nextRunAt.getTime());
    const claimed = candidates.slice(0, args.limit);
    for (const j of claimed) {
      j.status = 'processing';
      j.attemptCount += 1;
      j.nextRunAt = new Date(now.getTime() + j.attemptCount * 30 * 1000);
      j.startedAt = now;
      j.updatedAt = now;
    }
    return claimed.map((j) => ({ ...j }));
  }

  async resolveBackgroundJob(args: {
    jobId: string;
    outcome: 'completed' | 'failed';
    error?: string | null;
  }): Promise<{ result: 'updated' | 'not_found' }> {
    const job = this.jobs.get(args.jobId);
    if (!job) return { result: 'not_found' };
    if (args.outcome === 'completed') {
      job.status = 'completed';
      job.completedAt = new Date();
    } else {
      job.lastError = args.error ?? null;
      if (job.attemptCount >= job.maxAttempts) {
        job.status = 'failed';
      } else {
        job.status = 'pending';
        job.nextRunAt = new Date(Date.now() + (job.attemptCount + 1) * 30 * 1000);
      }
    }
    job.updatedAt = new Date();
    return { result: 'updated' };
  }

  async listBackgroundJobs(args: {
    organizationId?: string | null;
    jobType?: string | null;
    status?: 'pending' | 'processing' | 'completed' | 'failed' | null;
    limit: number;
    cursor?: string | null;
  }): Promise<{ items: BackgroundJob[]; total: number }> {
    let items = Array.from(this.jobs.values()).filter((j) => {
      if (args.organizationId && j.organizationId !== args.organizationId) return false;
      if (args.jobType && j.jobType !== args.jobType) return false;
      if (args.status && j.status !== args.status) return false;
      return true;
    });
    const total = items.length;
    items.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    if (args.cursor) {
      const cursor = this.jobs.get(args.cursor);
      if (cursor) {
        items = items.filter((j) => j.createdAt.getTime() < cursor.createdAt.getTime());
      }
    }
    items = items.slice(0, args.limit);
    return { items, total };
  }
}
