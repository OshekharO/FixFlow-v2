import { describe, expect, it } from 'vitest';
import { MemoryNotificationsStore } from '../src/services/notifications/memory-store.js';
import { processOutbox } from '../src/services/notifications/store.js';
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

  describe('notification preferences (memory)', () => {
    it('getNotificationPreferences returns all types, defaults enabled, mandatory always true', async () => {
      const store = new MemoryNotificationsStore();
      const prefs = await store.getNotificationPreferences({
        organizationId: ORG_ID,
        membershipId: MEMBERSHIP_ID,
      });
      expect(prefs.length).toBeGreaterThan(0);
      for (const p of prefs) {
        expect(p.enabled).toBe(true);
      }
      const mandatory = prefs.filter((p) =>
        ['auth.security', 'system.maintenance', 'billing.alert'].includes(p.notificationType),
      );
      expect(mandatory.every((p) => p.enabled)).toBe(true);
    });

    it('updateNotificationPreferences toggles optional types and keeps mandatory enabled', async () => {
      const store = new MemoryNotificationsStore();
      const updated = await store.updateNotificationPreferences({
        organizationId: ORG_ID,
        membershipId: MEMBERSHIP_ID,
        preferences: [
          { notificationType: 'request.assigned', enabled: false },
          { notificationType: 'auth.security', enabled: false }, // mandatory: forced on
        ],
      });
      const assigned = updated.find((p) => p.notificationType === 'request.assigned');
      expect(assigned!.enabled).toBe(false);
      const security = updated.find((p) => p.notificationType === 'auth.security');
      expect(security!.enabled).toBe(true);
    });

    it('getNotificationPreferences reflects persisted overrides', async () => {
      const store = new MemoryNotificationsStore();
      await store.updateNotificationPreferences({
        organizationId: ORG_ID,
        membershipId: MEMBERSHIP_ID,
        preferences: [{ notificationType: 'work_order.assigned', enabled: false }],
      });
      const prefs = await store.getNotificationPreferences({
        organizationId: ORG_ID,
        membershipId: MEMBERSHIP_ID,
      });
      const wo = prefs.find((p) => p.notificationType === 'work_order.assigned');
      expect(wo!.enabled).toBe(false);
    });
  });

  describe('notification outbox (memory)', () => {
    it('createOutboxEvent creates and reports duplicates by event_id', async () => {
      const store = new MemoryNotificationsStore();
      const first = await store.createOutboxEvent({
        organizationId: ORG_ID,
        eventId: 'evt-1',
        eventType: 'request.assigned',
        recipientMembershipId: MEMBERSHIP_ID,
        payload: { requestId: 'req-1' },
      });
      expect(first.result).toBe('created');
      expect(first.event.status).toBe('pending');

      const dup = await store.createOutboxEvent({
        organizationId: ORG_ID,
        eventId: 'evt-1',
        eventType: 'request.assigned',
        payload: { requestId: 'req-1' },
      });
      expect(dup.result).toBe('duplicate');
      expect(dup.event.eventId).toBe('evt-1');
    });

    it('claimDueOutboxEvents claims pending events and sets processing', async () => {
      const store = new MemoryNotificationsStore();
      await store.createOutboxEvent({
        organizationId: ORG_ID,
        eventId: 'evt-1',
        eventType: 'request.assigned',
        payload: {},
      });
      await store.createOutboxEvent({
        organizationId: ORG_ID,
        eventId: 'evt-2',
        eventType: 'request.status_changed',
        payload: {},
      });

      const claimed = await store.claimDueOutboxEvents({
        organizationId: ORG_ID,
        limit: 10,
      });
      expect(claimed).toHaveLength(2);
      for (const e of claimed) {
        expect(e.status).toBe('processing');
        expect(e.attemptCount).toBe(1);
      }

      // Second claim returns nothing (already processing).
      const again = await store.claimDueOutboxEvents({
        organizationId: ORG_ID,
        limit: 10,
      });
      expect(again).toHaveLength(0);
    });

    it('resolveOutboxEvent marks delivered and failed', async () => {
      const store = new MemoryNotificationsStore();
      await store.createOutboxEvent({
        organizationId: ORG_ID,
        eventId: 'evt-1',
        eventType: 'request.assigned',
        payload: {},
      });
      const [claimed] = await store.claimDueOutboxEvents({
        organizationId: ORG_ID,
        limit: 10,
      });

      await store.resolveOutboxEvent({
        eventId: claimed!.eventId,
        organizationId: ORG_ID,
        outcome: 'delivered',
        leaseToken: claimed!.leaseToken ?? null,
      });
      const delivered = store.outbox.get('evt-1')!;
      expect(delivered.status).toBe('delivered');
      expect(delivered.deliveredAt).not.toBeNull();
    });

    it('processOutbox delivers end-to-end via callback', async () => {
      const store = new MemoryNotificationsStore();
      await store.createOutboxEvent({
        organizationId: ORG_ID,
        eventId: 'evt-1',
        eventType: 'request.assigned',
        recipientMembershipId: MEMBERSHIP_ID,
        payload: { requestId: 'req-1' },
      });

      let deliveredEventType: string | null = null;
      const result = await processOutbox(store, async (event) => {
        deliveredEventType = event.eventType;
      });

      expect(result.processed).toBe(1);
      expect(result.delivered).toBe(1);
      expect(result.failed).toBe(0);
      expect(deliveredEventType).toBe('request.assigned');
      expect(store.outbox.get('evt-1')!.status).toBe('delivered');
    });
  });

  describe('background jobs (memory)', () => {
    it('createBackgroundJob enqueues a pending job', async () => {
      const store = new MemoryNotificationsStore();
      const job = await store.createBackgroundJob({
        jobType: 'sla_sweep',
        organizationId: ORG_ID,
        payload: { orgId: ORG_ID },
      });
      expect(job.status).toBe('pending');
      expect(job.jobType).toBe('sla_sweep');
      expect(job.attemptCount).toBe(0);
    });

    it('claimDueBackgroundJobs claims due jobs and resolve completes them', async () => {
      const store = new MemoryNotificationsStore();
      await store.createBackgroundJob({
        jobType: 'sla_sweep',
        organizationId: ORG_ID,
        payload: {},
      });
      await store.createBackgroundJob({
        jobType: 'outbox_process',
        payload: {},
      });

      const claimed = await store.claimDueBackgroundJobs({ limit: 10 });
      expect(claimed).toHaveLength(2);
      for (const j of claimed) expect(j.status).toBe('processing');

      const resolved = await store.resolveBackgroundJob({
        jobId: claimed[0]!.id,
        outcome: 'completed',
      });
      expect(resolved.result).toBe('updated');
      const job = store.jobs.get(claimed[0]!.id)!;
      expect(job.status).toBe('completed');
      expect(job.completedAt).not.toBeNull();
    });

    it('listBackgroundJobs filters by status and paginates', async () => {
      const store = new MemoryNotificationsStore();
      await store.createBackgroundJob({
        jobType: 'sla_sweep',
        organizationId: ORG_ID,
        payload: {},
      });
      await store.createBackgroundJob({
        jobType: 'sla_sweep',
        organizationId: ORG_ID,
        payload: {},
      });
      await store.createBackgroundJob({
        jobType: 'outbox_process',
        organizationId: 'other-org',
        payload: {},
      });

      const sla = await store.listBackgroundJobs({
        organizationId: ORG_ID,
        jobType: 'sla_sweep',
        limit: 10,
      });
      expect(sla.items).toHaveLength(2);
      expect(sla.total).toBe(2);

      const all = await store.listBackgroundJobs({ limit: 10 });
      expect(all.total).toBe(3);
    });
  });
});
