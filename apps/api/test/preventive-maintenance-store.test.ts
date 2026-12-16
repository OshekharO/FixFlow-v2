import { describe, expect, it } from 'vitest';
import { MemoryPreventiveMaintenanceStore } from '../src/services/preventive-maintenance/memory-store.js';
import { computeNextDueAt } from '@fixflow/shared';
import type {
  MaintenanceCategoryView,
  PmActor,
  PreventiveMaintenanceListFilters,
  PreventiveMaintenanceView,
  SlaPolicyView,
} from '../src/services/preventive-maintenance/store.js';

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const ASSET_ID = '22222222-2222-4222-8222-222222222222';
const ACTOR: PmActor = {
  userId: 'user-1',
  membershipId: 'membership-1',
  name: 'Test User',
};

function baseFilters(): PreventiveMaintenanceListFilters {
  return { assetId: undefined, cadence: undefined, isActive: undefined, q: undefined };
}

const NOW = new Date('2026-01-01T00:00:00.000Z');

describe('MemoryPreventiveMaintenanceStore', () => {
  it('createSchedule returns schedule with version 1', async () => {
    const store = new MemoryPreventiveMaintenanceStore();
    const result = await store.createSchedule({
      organizationId: ORG_ID,
      assetId: ASSET_ID,
      name: 'Quarterly Chiller Check',
      cadence: 'quarterly',
      intervalDays: 90,
      nextDueAt: NOW,
      categoryId: null,
      slaPolicyId: null,
      actor: ACTOR,
    });

    expect(result.result).toBe('updated');
    if (result.result !== 'updated') throw new Error('unreachable');
    expect(result.schedule.name).toBe('Quarterly Chiller Check');
    expect(result.schedule.cadence).toBe('quarterly');
    expect(result.schedule.intervalDays).toBe(90);
    expect(result.schedule.isActive).toBe(true);
    expect(result.schedule.version).toBe(1);
  });

  it('getSchedule returns null for unknown schedule', async () => {
    const store = new MemoryPreventiveMaintenanceStore();
    const found = await store.getSchedule(ORG_ID, 'unknown-id');
    expect(found).toBeNull();
  });

  it('updateSchedule bumps version and applies changes', async () => {
    const store = new MemoryPreventiveMaintenanceStore();
    const created = await store.createSchedule({
      organizationId: ORG_ID,
      assetId: ASSET_ID,
      name: 'Monthly Check',
      cadence: 'monthly',
      intervalDays: 30,
      nextDueAt: NOW,
      categoryId: null,
      slaPolicyId: null,
      actor: ACTOR,
    });

    const updated = await store.updateSchedule({
      organizationId: ORG_ID,
      scheduleId: created.schedule.id,
      name: 'Monthly Check Renamed',
      cadence: 'weekly',
      intervalDays: 7,
      isActive: false,
      expectedVersion: 1,
      actor: ACTOR,
    });

    expect(updated.result).toBe('updated');
    if (updated.result !== 'updated') throw new Error('unreachable');
    const scheduleView = updated.schedule as PreventiveMaintenanceView;
    expect(scheduleView.name).toBe('Monthly Check Renamed');
    expect(scheduleView.cadence).toBe('weekly');
    expect(scheduleView.intervalDays).toBe(7);
    expect(scheduleView.isActive).toBe(false);
    expect(scheduleView.version).toBe(2);
  });

  it('updateSchedule returns version_conflict on wrong expectedVersion', async () => {
    const store = new MemoryPreventiveMaintenanceStore();
    const created = await store.createSchedule({
      organizationId: ORG_ID,
      assetId: ASSET_ID,
      name: 'Test',
      cadence: 'yearly',
      intervalDays: 365,
      nextDueAt: NOW,
      categoryId: null,
      slaPolicyId: null,
      actor: ACTOR,
    });

    const result = await store.updateSchedule({
      organizationId: ORG_ID,
      scheduleId: created.schedule.id,
      expectedVersion: 99,
      name: 'Nope',
      actor: ACTOR,
    });

    expect(result.result).toBe('version_conflict');
  });

  it('deleteSchedule removes the schedule', async () => {
    const store = new MemoryPreventiveMaintenanceStore();
    const created = await store.createSchedule({
      organizationId: ORG_ID,
      assetId: ASSET_ID,
      name: 'To Delete',
      cadence: 'custom_days',
      intervalDays: 14,
      nextDueAt: NOW,
      categoryId: null,
      slaPolicyId: null,
      actor: ACTOR,
    });

    const result = await store.deleteSchedule(ORG_ID, created.schedule.id);
    expect(result.result).toBe('updated');

    const found = await store.getSchedule(ORG_ID, created.schedule.id);
    expect(found).not.toBeNull();
    expect(found!.isActive).toBe(false);
    expect(found!.version).toBe(2);
  });

  it('listSchedules filters by cadence', async () => {
    const store = new MemoryPreventiveMaintenanceStore();
    await store.createSchedule({
      organizationId: ORG_ID,
      assetId: ASSET_ID,
      name: 'Weekly',
      cadence: 'weekly',
      intervalDays: 7,
      nextDueAt: NOW,
      categoryId: null,
      slaPolicyId: null,
      actor: ACTOR,
    });
    await store.createSchedule({
      organizationId: ORG_ID,
      assetId: ASSET_ID,
      name: 'Monthly',
      cadence: 'monthly',
      intervalDays: 30,
      nextDueAt: NOW,
      categoryId: null,
      slaPolicyId: null,
      actor: ACTOR,
    });

    const weekly = await store.listSchedules({
      organizationId: ORG_ID,
      filters: { ...baseFilters(), cadence: 'weekly' },
      limit: 20,
      offset: 0,
    });
    expect(weekly.total).toBe(1);
    expect(weekly.items[0]!.cadence).toBe('weekly');
  });

  it('listSchedules searches by name', async () => {
    const store = new MemoryPreventiveMaintenanceStore();
    await store.createSchedule({
      organizationId: ORG_ID,
      assetId: ASSET_ID,
      name: 'Chiller Inspection',
      cadence: 'quarterly',
      intervalDays: 90,
      nextDueAt: NOW,
      categoryId: null,
      slaPolicyId: null,
      actor: ACTOR,
    });

    const found = await store.listSchedules({
      organizationId: ORG_ID,
      filters: { ...baseFilters(), q: 'Chiller' },
      limit: 20,
      offset: 0,
    });
    expect(found.total).toBe(1);

    const none = await store.listSchedules({
      organizationId: ORG_ID,
      filters: { ...baseFilters(), q: 'zzz' },
      limit: 20,
      offset: 0,
    });
    expect(none.total).toBe(0);
  });

  it('createMaintenanceCategory and updateMaintenanceCategory work with versioning', async () => {
    const store = new MemoryPreventiveMaintenanceStore();
    const created = await store.createMaintenanceCategory({
      organizationId: ORG_ID,
      name: 'Inspection',
      description: null,
      defaultPriority: 'high',
      slaPolicyId: null,
      sortOrder: 1,
      actor: ACTOR,
    });

    expect(created.result).toBe('updated');
    if (created.result !== 'updated') throw new Error('unreachable');
    expect(created.schedule.name).toBe('Inspection');
    expect(created.schedule.defaultPriority).toBe('high');

    const updated = await store.updateMaintenanceCategory({
      organizationId: ORG_ID,
      categoryId: created.schedule.id,
      name: 'Inspection Updated',
      defaultPriority: 'critical',
      expectedVersion: 1,
      actor: ACTOR,
    });

    expect(updated.result).toBe('updated');
    if (updated.result !== 'updated') throw new Error('unreachable');
    const categoryView = updated.schedule as MaintenanceCategoryView;
    expect(categoryView.name).toBe('Inspection Updated');
    expect(categoryView.defaultPriority).toBe('critical');
  });

  it('updateMaintenanceCategory returns version_conflict on wrong expectedVersion', async () => {
    const store = new MemoryPreventiveMaintenanceStore();
    const created = await store.createMaintenanceCategory({
      organizationId: ORG_ID,
      name: 'Test',
      description: null,
      defaultPriority: null,
      slaPolicyId: null,
      sortOrder: 0,
      actor: ACTOR,
    });

    const result = await store.updateMaintenanceCategory({
      organizationId: ORG_ID,
      categoryId: created.schedule.id,
      expectedVersion: 99,
      name: 'Nope',
      actor: ACTOR,
    });

    expect(result.result).toBe('version_conflict');
  });

  it('deleteMaintenanceCategory removes the category', async () => {
    const store = new MemoryPreventiveMaintenanceStore();
    const created = await store.createMaintenanceCategory({
      organizationId: ORG_ID,
      name: 'To Delete',
      description: null,
      defaultPriority: null,
      slaPolicyId: null,
      sortOrder: 0,
      actor: ACTOR,
    });

    const result = await store.deleteMaintenanceCategory(ORG_ID, created.schedule.id);
    expect(result.result).toBe('updated');

    const found = await store.getMaintenanceCategory(ORG_ID, created.schedule.id);
    expect(found).toBeNull();
  });

  it('listMaintenanceCategories filters by isActive and searches', async () => {
    const store = new MemoryPreventiveMaintenanceStore();
    await store.createMaintenanceCategory({
      organizationId: ORG_ID,
      name: 'Electrical',
      description: null,
      defaultPriority: null,
      slaPolicyId: null,
      sortOrder: 0,
      actor: ACTOR,
    });
    await store.createMaintenanceCategory({
      organizationId: ORG_ID,
      name: 'Plumbing',
      description: null,
      defaultPriority: null,
      slaPolicyId: null,
      sortOrder: 1,
      actor: ACTOR,
    });

    const all = await store.listMaintenanceCategories({
      organizationId: ORG_ID,
      limit: 20,
      offset: 0,
    });
    expect(all.total).toBe(2);

    const bySearch = await store.listMaintenanceCategories({
      organizationId: ORG_ID,
      q: 'lectrical',
      limit: 20,
      offset: 0,
    });
    expect(bySearch.total).toBe(1);
    expect(bySearch.items[0]!.name).toBe('Electrical');
  });

  it('createSlaPolicy defaults isActive to true', async () => {
    const store = new MemoryPreventiveMaintenanceStore();
    const created = await store.createSlaPolicy({
      organizationId: ORG_ID,
      name: 'Standard SLA',
      priority: 'high',
      categoryId: null,
      responseHours: 4,
      resolutionHours: 24,
      escalationHours: 8,
      isActive: true,
      actor: ACTOR,
    });

    expect(created.result).toBe('updated');
    if (created.result !== 'updated') throw new Error('unreachable');
    expect(created.schedule.isActive).toBe(true);
    expect(created.schedule.responseHours).toBe(4);
  });

  it('updateSlaPolicy applies changes and bumps version', async () => {
    const store = new MemoryPreventiveMaintenanceStore();
    const created = await store.createSlaPolicy({
      organizationId: ORG_ID,
      name: 'SLA',
      priority: null,
      categoryId: null,
      responseHours: 4,
      resolutionHours: 24,
      escalationHours: 8,
      isActive: true,
      actor: ACTOR,
    });

    const updated = await store.updateSlaPolicy({
      organizationId: ORG_ID,
      policyId: created.schedule.id,
      name: 'SLA Updated',
      responseHours: 2,
      expectedVersion: 1,
      actor: ACTOR,
    });

    expect(updated.result).toBe('updated');
    if (updated.result !== 'updated') throw new Error('unreachable');
    const policyView = updated.schedule as SlaPolicyView;
    expect(policyView.name).toBe('SLA Updated');
    expect(policyView.responseHours).toBe(2);
  });

  it('listSlaPolicies returns items', async () => {
    const store = new MemoryPreventiveMaintenanceStore();
    await store.createSlaPolicy({
      organizationId: ORG_ID,
      name: 'Policy A',
      priority: 'low',
      categoryId: null,
      responseHours: 1,
      resolutionHours: 4,
      escalationHours: 2,
      isActive: true,
      actor: ACTOR,
    });

    const found = await store.listSlaPolicies({
      organizationId: ORG_ID,
      limit: 20,
      offset: 0,
    });
    expect(found.total).toBe(1);
    expect(found.items[0]!.name).toBe('Policy A');
  });

  it('entities from different organizations are isolated', async () => {
    const store = new MemoryPreventiveMaintenanceStore();
    await store.createSchedule({
      organizationId: 'org-a',
      assetId: ASSET_ID,
      name: 'Org A Schedule',
      cadence: 'monthly',
      intervalDays: 30,
      nextDueAt: NOW,
      categoryId: null,
      slaPolicyId: null,
      actor: ACTOR,
    });
    await store.createSchedule({
      organizationId: ORG_ID,
      assetId: ASSET_ID,
      name: 'Org B Schedule',
      cadence: 'monthly',
      intervalDays: 30,
      nextDueAt: NOW,
      categoryId: null,
      slaPolicyId: null,
      actor: ACTOR,
    });

    const orgA = await store.listSchedules({
      organizationId: 'org-a',
      filters: baseFilters(),
      limit: 20,
      offset: 0,
    });
    const orgB = await store.listSchedules({
      organizationId: ORG_ID,
      filters: baseFilters(),
      limit: 20,
      offset: 0,
    });

    expect(orgA.total).toBe(1);
    expect(orgB.total).toBe(1);
    expect(orgB.items[0]!.name).toBe('Org B Schedule');
  });

  it('generateOccurrence returns not_due when nextDueAt is in the future', async () => {
    const store = new MemoryPreventiveMaintenanceStore();
    const future = new Date('2026-12-31T00:00:00.000Z');
    const created = await store.createSchedule({
      organizationId: ORG_ID,
      assetId: ASSET_ID,
      name: 'Future Schedule',
      cadence: 'monthly',
      intervalDays: 30,
      nextDueAt: future,
      categoryId: null,
      slaPolicyId: null,
      actor: ACTOR,
    });

    const result = await store.generateOccurrence({
      organizationId: ORG_ID,
      scheduleId: created.schedule.id,
      expectedVersion: 1,
      actor: ACTOR,
    });

    expect(result.result).toBe('not_due');
  });

  it('generateOccurrence generates when nextDueAt is in the past and advances nextDueAt', async () => {
    const store = new MemoryPreventiveMaintenanceStore();
    const past = new Date('2026-01-01T00:00:00.000Z');
    const created = await store.createSchedule({
      organizationId: ORG_ID,
      assetId: ASSET_ID,
      name: 'Past Due Schedule',
      cadence: 'monthly',
      intervalDays: 30,
      nextDueAt: past,
      categoryId: null,
      slaPolicyId: null,
      actor: ACTOR,
    });

    const result = await store.generateOccurrence({
      organizationId: ORG_ID,
      scheduleId: created.schedule.id,
      expectedVersion: 1,
      actor: ACTOR,
    });

    expect(result.result).toBe('generated');
    if (result.result !== 'generated') throw new Error('unreachable');
    expect(result.workOrderId).toBeDefined();
    expect(result.workOrderNumber).toMatch(/^WO-/);

    const updated = await store.getSchedule(ORG_ID, created.schedule.id);
    expect(updated).not.toBeNull();
    if (updated) {
      expect(updated.lastGeneratedAt).not.toBeNull();
      expect(updated.version).toBe(2);
      // Monthly cadence: next due should be ~1 month after the previous due date
      expect(updated.nextDueAt.getUTCMonth()).toBe(1); // February
      expect(updated.nextDueAt.getUTCFullYear()).toBe(2026);
    }
  });

  it('generateOccurrence returns version_conflict on wrong expectedVersion', async () => {
    const store = new MemoryPreventiveMaintenanceStore();
    const created = await store.createSchedule({
      organizationId: ORG_ID,
      assetId: ASSET_ID,
      name: 'Version Conflict',
      cadence: 'weekly',
      intervalDays: 7,
      nextDueAt: NOW,
      categoryId: null,
      slaPolicyId: null,
      actor: ACTOR,
    });

    const result = await store.generateOccurrence({
      organizationId: ORG_ID,
      scheduleId: created.schedule.id,
      expectedVersion: 99,
      actor: ACTOR,
    });

    expect(result.result).toBe('version_conflict');
  });

  it('deleteSchedule soft-deletes (isActive=false) instead of removing', async () => {
    const store = new MemoryPreventiveMaintenanceStore();
    const created = await store.createSchedule({
      organizationId: ORG_ID,
      assetId: ASSET_ID,
      name: 'To Soft-Delete',
      cadence: 'weekly',
      intervalDays: 7,
      nextDueAt: NOW,
      categoryId: null,
      slaPolicyId: null,
      actor: ACTOR,
    });

    const result = await store.deleteSchedule(ORG_ID, created.schedule.id);
    expect(result.result).toBe('updated');

    const found = await store.getSchedule(ORG_ID, created.schedule.id);
    expect(found).not.toBeNull();
    if (found) {
      expect(found.isActive).toBe(false);
      expect(found.version).toBe(2);
    }
  });

  it('generateOccurrence with idempotencyKey returns same work order on retry', async () => {
    const store = new MemoryPreventiveMaintenanceStore();
    const past = new Date('2026-01-01T00:00:00.000Z');
    const created = await store.createSchedule({
      organizationId: ORG_ID,
      assetId: ASSET_ID,
      name: 'Idempotent Schedule',
      cadence: 'monthly',
      intervalDays: 30,
      nextDueAt: past,
      categoryId: null,
      slaPolicyId: null,
      actor: ACTOR,
    });

    const key = 'idempotency-key-1';
    const first = await store.generateOccurrence({
      organizationId: ORG_ID,
      scheduleId: created.schedule.id,
      expectedVersion: 1,
      idempotencyKey: key,
      actor: ACTOR,
    });
    expect(first.result).toBe('generated');
    if (first.result !== 'generated') throw new Error('unreachable');

    // Retry with the same key and same expectedVersion: schedule version was
    // bumped by the first generation, so this would normally be a conflict.
    // Instead, idempotency returns the same work order.
    const retry = await store.generateOccurrence({
      organizationId: ORG_ID,
      scheduleId: created.schedule.id,
      expectedVersion: 1,
      idempotencyKey: key,
      actor: ACTOR,
    });
    expect(retry.result).toBe('generated');
    if (retry.result !== 'generated') throw new Error('unreachable');
    expect(retry.workOrderId).toBe(first.workOrderId);
    expect(retry.workOrderNumber).toBe(first.workOrderNumber);

    // No duplicate schedule advancement: version still 2.
    const updated = await store.getSchedule(ORG_ID, created.schedule.id);
    expect(updated).not.toBeNull();
    if (updated) expect(updated.version).toBe(2);
  });

  it('generateOccurrence with different idempotencyKeys creates separate work orders', async () => {
    const store = new MemoryPreventiveMaintenanceStore();
    const past = new Date('2026-01-01T00:00:00.000Z');
    const created = await store.createSchedule({
      organizationId: ORG_ID,
      assetId: ASSET_ID,
      name: 'Multi-key Schedule',
      cadence: 'weekly',
      intervalDays: 7,
      nextDueAt: past,
      categoryId: null,
      slaPolicyId: null,
      actor: ACTOR,
    });

    const first = await store.generateOccurrence({
      organizationId: ORG_ID,
      scheduleId: created.schedule.id,
      expectedVersion: 1,
      idempotencyKey: 'key-a',
      actor: ACTOR,
    });
    expect(first.result).toBe('generated');
    if (first.result !== 'generated') throw new Error('unreachable');

    // Schedule is now not due (nextDueAt advanced) and version is 2, so a
    // second generation with a different key but old expectedVersion conflicts.
    const second = await store.generateOccurrence({
      organizationId: ORG_ID,
      scheduleId: created.schedule.id,
      expectedVersion: 1,
      idempotencyKey: 'key-b',
      actor: ACTOR,
    });
    expect(second.result).toBe('version_conflict');
  });

  it('generateOccurrence without idempotencyKey still works', async () => {
    const store = new MemoryPreventiveMaintenanceStore();
    const past = new Date('2026-01-01T00:00:00.000Z');
    const created = await store.createSchedule({
      organizationId: ORG_ID,
      assetId: ASSET_ID,
      name: 'No Key Schedule',
      cadence: 'weekly',
      intervalDays: 7,
      nextDueAt: past,
      categoryId: null,
      slaPolicyId: null,
      actor: ACTOR,
    });

    const result = await store.generateOccurrence({
      organizationId: ORG_ID,
      scheduleId: created.schedule.id,
      expectedVersion: 1,
      actor: ACTOR,
    });
    expect(result.result).toBe('generated');
    if (result.result !== 'generated') throw new Error('unreachable');
    expect(result.workOrderId).toBeDefined();
    expect(result.workOrderNumber).toMatch(/^WO-/);
  });

  it('listSchedules excludes soft-deleted schedules? No - it includes all (memory store behavior)', async () => {
    const store = new MemoryPreventiveMaintenanceStore();
    await store.createSchedule({
      organizationId: ORG_ID,
      assetId: ASSET_ID,
      name: 'Active',
      cadence: 'weekly',
      intervalDays: 7,
      nextDueAt: NOW,
      categoryId: null,
      slaPolicyId: null,
      actor: ACTOR,
    });
    const toDelete = await store.createSchedule({
      organizationId: ORG_ID,
      assetId: ASSET_ID,
      name: 'To Delete',
      cadence: 'weekly',
      intervalDays: 7,
      nextDueAt: NOW,
      categoryId: null,
      slaPolicyId: null,
      actor: ACTOR,
    });
    await store.deleteSchedule(ORG_ID, toDelete.schedule.id);

    const listed = await store.listSchedules({
      organizationId: ORG_ID,
      filters: baseFilters(),
      limit: 20,
      offset: 0,
    });
    // Memory store lists all schedules including soft-deleted ones (unlike Drizzle which filters by is_active)
    expect(listed.total).toBe(2);
  });

  describe('computeNextDueAt (shared lifecycle)', () => {
    it('weekly adds 7 days', () => {
      const anchor = new Date('2026-01-01T00:00:00.000Z');
      const result = computeNextDueAt('weekly', null, anchor);
      expect(result.getUTCDate()).toBe(8);
      expect(result.getUTCMonth()).toBe(0); // January
    });

    it('monthly adds 1 calendar month (not 30 fixed days)', () => {
      const anchor = new Date('2026-01-15T00:00:00.000Z');
      const result = computeNextDueAt('monthly', null, anchor);
      expect(result.getUTCDate()).toBe(15);
      expect(result.getUTCMonth()).toBe(1); // February
      expect(result.getUTCFullYear()).toBe(2026);
    });

    it('quarterly adds 3 calendar months', () => {
      const anchor = new Date('2026-01-15T00:00:00.000Z');
      const result = computeNextDueAt('quarterly', null, anchor);
      expect(result.getUTCDate()).toBe(15);
      expect(result.getUTCMonth()).toBe(3); // April
      expect(result.getUTCFullYear()).toBe(2026);
    });

    it('yearly adds 1 calendar year', () => {
      const anchor = new Date('2026-01-15T00:00:00.000Z');
      const result = computeNextDueAt('yearly', null, anchor);
      expect(result.getUTCDate()).toBe(15);
      expect(result.getUTCMonth()).toBe(0); // January
      expect(result.getUTCFullYear()).toBe(2027);
    });

    it('custom_days adds intervalDays', () => {
      const anchor = new Date('2026-01-01T00:00:00.000Z');
      const result = computeNextDueAt('custom_days', 14, anchor);
      expect(result.getUTCDate()).toBe(15);
    });

    it('custom_days throws without intervalDays', () => {
      const anchor = new Date('2026-01-01T00:00:00.000Z');
      expect(() => computeNextDueAt('custom_days', null, anchor)).toThrow(
        'interval_days is required for custom_days cadence',
      );
    });
  });
});
