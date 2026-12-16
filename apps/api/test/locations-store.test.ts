import { describe, expect, it } from 'vitest';
import { MemoryLocationsStore } from '../src/services/locations/memory-store.js';
import type { LocationActor, LocationListFilters } from '../src/services/locations/store.js';

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const ACTOR: LocationActor = {
  userId: 'user-1',
  membershipId: 'membership-1',
  name: 'Test User',
};

function baseFilters(): LocationListFilters {
  return { type: undefined, isActive: undefined, q: undefined };
}

describe('MemoryLocationsStore', () => {
  it('createLocation returns the created location with version 1', async () => {
    const store = new MemoryLocationsStore();
    const result = await store.createLocation({
      organizationId: ORG_ID,
      parentId: null,
      type: 'building',
      name: 'Main Building',
      code: 'MB-01',
      description: 'HQ',
      actor: ACTOR,
    });

    expect(result.result).toBe('updated');
    if (result.result !== 'updated') throw new Error('unreachable');
    expect(result.location.name).toBe('Main Building');
    expect(result.location.version).toBe(1);
    expect(result.location.isActive).toBe(true);
    expect(result.location.childCount).toBe(0);
    expect(result.location.organizationId).toBe(ORG_ID);
  });

  it('getLocation returns null for unknown location', async () => {
    const store = new MemoryLocationsStore();
    const found = await store.getLocation(ORG_ID, 'unknown-id');
    expect(found).toBeNull();
  });

  it('getLocation returns the created location', async () => {
    const store = new MemoryLocationsStore();
    const created = await store.createLocation({
      organizationId: ORG_ID,
      parentId: null,
      type: 'floor',
      name: 'Floor 1',
      code: null,
      description: null,
      actor: ACTOR,
    });
    const found = await store.getLocation(ORG_ID, created.location.id);
    expect(found).not.toBeNull();
    expect(found!.name).toBe('Floor 1');
    expect(found!.type).toBe('floor');
  });

  it('updateLocation bumps version and applies changes', async () => {
    const store = new MemoryLocationsStore();
    const created = await store.createLocation({
      organizationId: ORG_ID,
      parentId: null,
      type: 'room',
      name: 'Room 101',
      code: 'R-101',
      description: null,
      actor: ACTOR,
    });

    const updated = await store.updateLocation({
      organizationId: ORG_ID,
      locationId: created.location.id,
      expectedVersion: 1,
      name: 'Room 101 Renovated',
      code: 'R-101B',
      actor: ACTOR,
    });

    expect(updated.result).toBe('updated');
    if (updated.result !== 'updated') throw new Error('unreachable');
    expect(updated.location.name).toBe('Room 101 Renovated');
    expect(updated.location.code).toBe('R-101B');
    expect(updated.location.version).toBe(2);
    expect(updated.location.description).toBeNull();
  });

  it('updateLocation returns version_conflict on wrong expectedVersion', async () => {
    const store = new MemoryLocationsStore();
    const created = await store.createLocation({
      organizationId: ORG_ID,
      parentId: null,
      type: 'area',
      name: 'Yard',
      code: null,
      description: null,
      actor: ACTOR,
    });

    const result = await store.updateLocation({
      organizationId: ORG_ID,
      locationId: created.location.id,
      expectedVersion: 99,
      name: 'Nope',
      actor: ACTOR,
    });

    expect(result.result).toBe('version_conflict');
  });

  it('updateLocation returns not_found for unknown location', async () => {
    const store = new MemoryLocationsStore();
    const result = await store.updateLocation({
      organizationId: ORG_ID,
      locationId: 'unknown-id',
      expectedVersion: 1,
      name: 'Nope',
      actor: ACTOR,
    });

    expect(result.result).toBe('not_found');
  });

  it('deleteLocation returns version_conflict when children exist', async () => {
    const store = new MemoryLocationsStore();
    const parent = await store.createLocation({
      organizationId: ORG_ID,
      parentId: null,
      type: 'building',
      name: 'Parent',
      code: null,
      description: null,
      actor: ACTOR,
    });
    await store.createLocation({
      organizationId: ORG_ID,
      parentId: parent.location.id,
      type: 'floor',
      name: 'Child',
      code: null,
      description: null,
      actor: ACTOR,
    });

    const result = await store.deleteLocation(ORG_ID, parent.location.id);
    expect(result.result).toBe('version_conflict');
  });

  it('deleteLocation soft-deletes (is_active=false) a childless location', async () => {
    const store = new MemoryLocationsStore();
    const created = await store.createLocation({
      organizationId: ORG_ID,
      parentId: null,
      type: 'room',
      name: 'To Delete',
      code: null,
      description: null,
      actor: ACTOR,
    });

    const result = await store.deleteLocation(ORG_ID, created.location.id);
    expect(result.result).toBe('updated');
    if (result.result !== 'updated') throw new Error('unreachable');
    expect(result.location.name).toBe('To Delete');

    const found = await store.getLocation(ORG_ID, created.location.id);
    expect(found).toBeNull();
  });

  it('listLocations excludes deleted locations', async () => {
    const store = new MemoryLocationsStore();
    const created = await store.createLocation({
      organizationId: ORG_ID,
      parentId: null,
      type: 'department',
      name: 'Dept',
      code: null,
      description: null,
      actor: ACTOR,
    });
    await store.deleteLocation(ORG_ID, created.location.id);

    const all = await store.listLocations({
      organizationId: ORG_ID,
      filters: baseFilters(),
      limit: 20,
      offset: 0,
    });
    expect(all.total).toBe(0);
  });

  it('listLocations filters by type', async () => {
    const store = new MemoryLocationsStore();
    await store.createLocation({
      organizationId: ORG_ID,
      parentId: null,
      type: 'building',
      name: 'Building A',
      code: null,
      description: null,
      actor: ACTOR,
    });
    await store.createLocation({
      organizationId: ORG_ID,
      parentId: null,
      type: 'floor',
      name: 'Floor 1',
      code: null,
      description: null,
      actor: ACTOR,
    });

    const buildings = await store.listLocations({
      organizationId: ORG_ID,
      filters: { ...baseFilters(), type: 'building' },
      limit: 20,
      offset: 0,
    });
    expect(buildings.total).toBe(1);
    expect(buildings.items[0]!.type).toBe('building');

    const floors = await store.listLocations({
      organizationId: ORG_ID,
      filters: { ...baseFilters(), type: 'floor' },
      limit: 20,
      offset: 0,
    });
    expect(floors.total).toBe(1);
    expect(floors.items[0]!.type).toBe('floor');
  });

  it('listLocations filters by isActive after soft delete', async () => {
    const store = new MemoryLocationsStore();
    const created = await store.createLocation({
      organizationId: ORG_ID,
      parentId: null,
      type: 'department',
      name: 'Dept',
      code: null,
      description: null,
      actor: ACTOR,
    });
    await store.deleteLocation(ORG_ID, created.location.id);

    const active = await store.listLocations({
      organizationId: ORG_ID,
      filters: { ...baseFilters(), isActive: true },
      limit: 20,
      offset: 0,
    });
    expect(active.total).toBe(0);
  });

  it('listLocations searches by name or code', async () => {
    const store = new MemoryLocationsStore();
    await store.createLocation({
      organizationId: ORG_ID,
      parentId: null,
      type: 'area',
      name: 'Parking Lot',
      code: 'PK-01',
      description: null,
      actor: ACTOR,
    });

    const byName = await store.listLocations({
      organizationId: ORG_ID,
      filters: { ...baseFilters(), q: 'parking' },
      limit: 20,
      offset: 0,
    });
    expect(byName.total).toBe(1);

    const byCode = await store.listLocations({
      organizationId: ORG_ID,
      filters: { ...baseFilters(), q: 'PK-01' },
      limit: 20,
      offset: 0,
    });
    expect(byCode.total).toBe(1);

    const none = await store.listLocations({
      organizationId: ORG_ID,
      filters: { ...baseFilters(), q: 'zzz' },
      limit: 20,
      offset: 0,
    });
    expect(none.total).toBe(0);
  });

  it('listLocations paginates with limit and offset', async () => {
    const store = new MemoryLocationsStore();
    for (let i = 0; i < 5; i++) {
      await store.createLocation({
        organizationId: ORG_ID,
        parentId: null,
        type: 'room',
        name: `Room ${i}`,
        code: null,
        description: null,
        actor: ACTOR,
      });
    }

    const first = await store.listLocations({
      organizationId: ORG_ID,
      filters: baseFilters(),
      limit: 2,
      offset: 0,
    });
    expect(first.total).toBe(5);
    expect(first.items.length).toBe(2);

    const second = await store.listLocations({
      organizationId: ORG_ID,
      filters: baseFilters(),
      limit: 2,
      offset: 2,
    });
    expect(second.items.length).toBe(2);
    expect(second.items[0]!.name).not.toBe(first.items[0]!.name);
  });

  it('getLocationTree returns roots with children nested', async () => {
    const store = new MemoryLocationsStore();
    const building = await store.createLocation({
      organizationId: ORG_ID,
      parentId: null,
      type: 'building',
      name: 'Building A',
      code: null,
      description: null,
      actor: ACTOR,
    });
    const floor = await store.createLocation({
      organizationId: ORG_ID,
      parentId: building.location.id,
      type: 'floor',
      name: 'Floor 1',
      code: null,
      description: null,
      actor: ACTOR,
    });
    await store.createLocation({
      organizationId: ORG_ID,
      parentId: floor.location.id,
      type: 'room',
      name: 'Room 101',
      code: null,
      description: null,
      actor: ACTOR,
    });

    const tree = await store.getLocationTree(ORG_ID);
    expect(tree.length).toBe(1);
    expect(tree[0]!.name).toBe('Building A');
    expect(tree[0]!.childCount).toBe(1);
    expect(tree[0]!.children[0]!.name).toBe('Floor 1');
    expect(tree[0]!.children[0]!.childCount).toBe(1);
    expect(tree[0]!.children[0]!.children[0]!.name).toBe('Room 101');
  });

  it('locations from different organizations are isolated', async () => {
    const store = new MemoryLocationsStore();
    await store.createLocation({
      organizationId: 'org-a',
      parentId: null,
      type: 'building',
      name: 'Org A Building',
      code: null,
      description: null,
      actor: ACTOR,
    });
    await store.createLocation({
      organizationId: ORG_ID,
      parentId: null,
      type: 'building',
      name: 'Org B Building',
      code: null,
      description: null,
      actor: ACTOR,
    });

    const orgA = await store.listLocations({
      organizationId: 'org-a',
      filters: baseFilters(),
      limit: 20,
      offset: 0,
    });
    const orgB = await store.listLocations({
      organizationId: ORG_ID,
      filters: baseFilters(),
      limit: 20,
      offset: 0,
    });

    expect(orgA.total).toBe(1);
    expect(orgB.total).toBe(1);
    expect(orgB.items[0]!.name).toBe('Org B Building');
  });
});
