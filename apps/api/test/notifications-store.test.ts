import { describe, expect, it } from 'vitest';
import { MemoryNotificationsStore } from '../src/services/notifications/memory-store.js';
import type { NotificationActor } from '../src/services/notifications/store.js';

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const MEMBERSHIP_ID = 'membership-1';
const ACTOR: NotificationActor = {
  userId: 'user-1',
  membershipId: MEMBERSHIP_ID,
  name: 'Test User',
};

describe('MemoryNotificationsStore', () => {
  it('createNotification creates unread notification', async () => {
    const store = new MemoryNotificationsStore();
    const result = await store.createNotification({
      organizationId: ORG_ID,
      recipientMembershipId: MEMBERSHIP_ID,
      type: 'request.status_changed',
      title: 'Request status changed',
      body: 'Your request has been updated.',
      entityType: 'maintenance_request',
      entityId: 'req-123',
      actor: ACTOR,
    });

    expect(result.result).toBe('created');
    if (result.result !== 'created') throw new Error('unreachable');
    expect(result.notification.title).toBe('Request status changed');
    expect(result.notification.body).toBe('Your request has been updated.');
    expect(result.notification.readAt).toBeNull();
    expect(result.notification.organizationId).toBe(ORG_ID);
    expect(result.notification.recipientMembershipId).toBe(MEMBERSHIP_ID);
  });

  it('getNotification returns null for unknown notification', async () => {
    const store = new MemoryNotificationsStore();
    const found = await store.getNotification(ORG_ID, 'unknown-id');
    expect(found).toBeNull();
  });

  it('getNotification returns null for notification in different org', async () => {
    const store = new MemoryNotificationsStore();
    const created = await store.createNotification({
      organizationId: ORG_ID,
      recipientMembershipId: MEMBERSHIP_ID,
      type: 'request.assigned',
      title: 'Assigned',
      actor: ACTOR,
    });

    const found = await store.getNotification('other-org-id', created.notification.id);
    expect(found).toBeNull();
  });

  it('listNotifications returns created notification', async () => {
    const store = new MemoryNotificationsStore();
    await store.createNotification({
      organizationId: ORG_ID,
      recipientMembershipId: MEMBERSHIP_ID,
      type: 'request.assigned',
      title: 'Assigned',
      actor: ACTOR,
    });

    const { items, total, unreadCount } = await store.listNotifications({
      organizationId: ORG_ID,
      recipientMembershipId: MEMBERSHIP_ID,
      limit: 50,
      offset: 0,
    });
    expect(total).toBe(1);
    expect(unreadCount).toBe(1);
    expect(items).toHaveLength(1);
    expect(items[0]!.readAt).toBeNull();
  });

  it('listNotifications filters by recipient membership', async () => {
    const store = new MemoryNotificationsStore();
    await store.createNotification({
      organizationId: ORG_ID,
      recipientMembershipId: MEMBERSHIP_ID,
      type: 'request.assigned',
      title: 'For Member 1',
      actor: ACTOR,
    });
    await store.createNotification({
      organizationId: ORG_ID,
      recipientMembershipId: 'membership-2',
      type: 'request.assigned',
      title: 'For Member 2',
      actor: { ...ACTOR, membershipId: 'membership-2' },
    });

    const { items, total } = await store.listNotifications({
      organizationId: ORG_ID,
      recipientMembershipId: MEMBERSHIP_ID,
      limit: 50,
      offset: 0,
    });
    expect(total).toBe(1);
    expect(items[0]!.title).toBe('For Member 1');
  });

  it('listNotifications excludes read when includeRead is false', async () => {
    const store = new MemoryNotificationsStore();
    await store.createNotification({
      organizationId: ORG_ID,
      recipientMembershipId: MEMBERSHIP_ID,
      type: 'request.assigned',
      title: 'Unread',
      actor: ACTOR,
    });
    const readResult = await store.createNotification({
      organizationId: ORG_ID,
      recipientMembershipId: MEMBERSHIP_ID,
      type: 'request.assigned',
      title: 'Read',
      actor: ACTOR,
    });
    await store.markRead({
      organizationId: ORG_ID,
      notificationId: readResult.notification.id,
      recipientMembershipId: MEMBERSHIP_ID,
    });

    const { items, total, unreadCount } = await store.listNotifications({
      organizationId: ORG_ID,
      recipientMembershipId: MEMBERSHIP_ID,
      limit: 50,
      offset: 0,
    });
    expect(total).toBe(1);
    expect(unreadCount).toBe(1);
    expect(items[0]!.title).toBe('Unread');
  });

  it('listNotifications includes read when includeRead is true', async () => {
    const store = new MemoryNotificationsStore();
    await store.createNotification({
      organizationId: ORG_ID,
      recipientMembershipId: MEMBERSHIP_ID,
      type: 'request.assigned',
      title: 'Unread',
      actor: ACTOR,
    });
    const readResult = await store.createNotification({
      organizationId: ORG_ID,
      recipientMembershipId: MEMBERSHIP_ID,
      type: 'request.assigned',
      title: 'Read',
      actor: ACTOR,
    });
    await store.markRead({
      organizationId: ORG_ID,
      notificationId: readResult.notification.id,
      recipientMembershipId: MEMBERSHIP_ID,
    });

    const { items, total, unreadCount } = await store.listNotifications({
      organizationId: ORG_ID,
      recipientMembershipId: MEMBERSHIP_ID,
      includeRead: true,
      limit: 50,
      offset: 0,
    });
    expect(total).toBe(2);
    expect(unreadCount).toBe(1);
    expect(items).toHaveLength(2);
  });

  it('markRead sets readAt', async () => {
    const store = new MemoryNotificationsStore();
    const created = await store.createNotification({
      organizationId: ORG_ID,
      recipientMembershipId: MEMBERSHIP_ID,
      type: 'request.assigned',
      title: 'To Read',
      actor: ACTOR,
    });

    const result = await store.markRead({
      organizationId: ORG_ID,
      notificationId: created.notification.id,
      recipientMembershipId: MEMBERSHIP_ID,
    });
    expect(result.result).toBe('updated');
    if (result.result !== 'updated') throw new Error('unreachable');
    expect(result.notification.readAt).not.toBeNull();
  });

  it('markRead returns not_found for unknown notification', async () => {
    const store = new MemoryNotificationsStore();
    const result = await store.markRead({
      organizationId: ORG_ID,
      notificationId: 'unknown-id',
      recipientMembershipId: MEMBERSHIP_ID,
    });
    expect(result.result).toBe('not_found');
  });

  it('markRead returns not_found for wrong recipient', async () => {
    const store = new MemoryNotificationsStore();
    const created = await store.createNotification({
      organizationId: ORG_ID,
      recipientMembershipId: MEMBERSHIP_ID,
      type: 'request.assigned',
      title: 'For Member 1',
      actor: ACTOR,
    });

    const result = await store.markRead({
      organizationId: ORG_ID,
      notificationId: created.notification.id,
      recipientMembershipId: 'membership-2',
    });
    expect(result.result).toBe('not_found');
  });

  it('markAllRead marks all unread as read', async () => {
    const store = new MemoryNotificationsStore();
    await store.createNotification({
      organizationId: ORG_ID,
      recipientMembershipId: MEMBERSHIP_ID,
      type: 'request.assigned',
      title: 'One',
      actor: ACTOR,
    });
    await store.createNotification({
      organizationId: ORG_ID,
      recipientMembershipId: MEMBERSHIP_ID,
      type: 'request.assigned',
      title: 'Two',
      actor: ACTOR,
    });
    const readResult = await store.createNotification({
      organizationId: ORG_ID,
      recipientMembershipId: MEMBERSHIP_ID,
      type: 'request.assigned',
      title: 'Already Read',
      actor: ACTOR,
    });
    await store.markRead({
      organizationId: ORG_ID,
      notificationId: readResult.notification.id,
      recipientMembershipId: MEMBERSHIP_ID,
    });

    const result = await store.markAllRead({
      organizationId: ORG_ID,
      recipientMembershipId: MEMBERSHIP_ID,
    });
    expect(result.result).toBe('updated');
    expect(result.count).toBe(2);

    const { unreadCount } = await store.listNotifications({
      organizationId: ORG_ID,
      recipientMembershipId: MEMBERSHIP_ID,
      limit: 50,
      offset: 0,
    });
    expect(unreadCount).toBe(0);
  });

  it('notifications are isolated by organization', async () => {
    const store = new MemoryNotificationsStore();
    await store.createNotification({
      organizationId: ORG_ID,
      recipientMembershipId: MEMBERSHIP_ID,
      type: 'request.assigned',
      title: 'Org A',
      actor: ACTOR,
    });

    const { total } = await store.listNotifications({
      organizationId: 'other-org-id',
      recipientMembershipId: MEMBERSHIP_ID,
      limit: 50,
      offset: 0,
    });
    expect(total).toBe(0);
  });
});
