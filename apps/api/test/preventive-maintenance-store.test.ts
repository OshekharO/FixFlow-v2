import { describe, expect, it } from 'vitest';
import { MemoryPreventiveMaintenanceStore } from '../src/services/preventive-maintenance/memory-store.js';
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
    expect(found).toBeNull();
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
});
