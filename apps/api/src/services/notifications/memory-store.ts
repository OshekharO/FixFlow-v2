import type { NotificationActor, NotificationsStore, NotificationView } from './store.js';

/**
 * In-process NotificationsStore for tests and local spikes ONLY.
 * Production wiring never selects this store: without DATABASE_URL the API
 * fails closed instead of faking data. Mutations are check-then-write with
 * no awaits in between, atomic within a single JS isolate (ADR-0015 semantics).
 */
export class MemoryNotificationsStore implements NotificationsStore {
  readonly notifications = new Map<string, NotificationView>();

  private notificationOwned(
    organizationId: string,
    notificationId: string,
  ): NotificationView | null {
    const n = this.notifications.get(notificationId);
    return n && n.organizationId === organizationId ? n : null;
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
}
