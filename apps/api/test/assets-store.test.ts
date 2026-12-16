import { describe, expect, it } from 'vitest';
import { MemoryAssetsStore } from '../src/services/assets/memory-store.js';
import type { AssetActor, AssetListFilters } from '../src/services/assets/store.js';

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const ACTOR: AssetActor = {
  userId: 'user-1',
  membershipId: 'membership-1',
  name: 'Test User',
};

function baseFilters(): AssetListFilters {
  return { status: undefined, categoryId: undefined, locationId: undefined, q: undefined };
}

describe('MemoryAssetsStore', () => {
  it('createAsset returns the created asset with version 1 and active status', async () => {
    const store = new MemoryAssetsStore();
    const result = await store.createAsset({
      organizationId: ORG_ID,
      categoryId: null,
      locationId: null,
      name: 'Chiller Unit 1',
      assetTag: 'CHLR-001',
      serialNumber: 'SN-12345',
      manufacturer: 'Carrier',
      model: '30RA',
      purchaseDate: null,
      purchaseCost: null,
      warrantyExpiresAt: null,
      status: 'active',
      notes: null,
      actor: ACTOR,
    });

    expect(result.result).toBe('updated');
    if (result.result !== 'updated') throw new Error('unreachable');
    expect(result.asset.name).toBe('Chiller Unit 1');
    expect(result.asset.assetTag).toBe('CHLR-001');
    expect(result.asset.status).toBe('active');
    expect(result.asset.categoryName).toBeNull();
    expect(result.asset.locationName).toBeNull();
  });

  it('getAsset returns null for unknown asset', async () => {
    const store = new MemoryAssetsStore();
    const found = await store.getAsset(ORG_ID, 'unknown-id');
    expect(found).toBeNull();
  });

  it('updateAsset bumps version and applies changes', async () => {
    const store = new MemoryAssetsStore();
    const created = await store.createAsset({
      organizationId: ORG_ID,
      categoryId: null,
      locationId: null,
      name: 'Pump A',
      assetTag: 'PMP-001',
      serialNumber: null,
      manufacturer: null,
      model: null,
      purchaseDate: null,
      purchaseCost: null,
      warrantyExpiresAt: null,
      status: 'active',
      notes: null,
      actor: ACTOR,
    });

    const updated = await store.updateAsset({
      organizationId: ORG_ID,
      assetId: created.asset.id,
      expectedVersion: 1,
      name: 'Pump A Renovated',
      status: 'out_of_service',
      actor: ACTOR,
    });

    expect(updated.result).toBe('updated');
    if (updated.result !== 'updated') throw new Error('unreachable');
    expect(updated.asset.name).toBe('Pump A Renovated');
    expect(updated.asset.status).toBe('out_of_service');
  });

  it('updateAsset returns version_conflict on wrong expectedVersion', async () => {
    const store = new MemoryAssetsStore();
    const created = await store.createAsset({
      organizationId: ORG_ID,
      categoryId: null,
      locationId: null,
      name: 'Test',
      assetTag: 'T-001',
      serialNumber: null,
      manufacturer: null,
      model: null,
      purchaseDate: null,
      purchaseCost: null,
      warrantyExpiresAt: null,
      status: 'active',
      notes: null,
      actor: ACTOR,
    });

    const result = await store.updateAsset({
      organizationId: ORG_ID,
      assetId: created.asset.id,
      expectedVersion: 99,
      name: 'Nope',
      actor: ACTOR,
    });

    expect(result.result).toBe('version_conflict');
  });

  it('updateAsset returns not_found for unknown asset', async () => {
    const store = new MemoryAssetsStore();
    const result = await store.updateAsset({
      organizationId: ORG_ID,
      assetId: 'unknown-id',
      expectedVersion: 1,
      name: 'Nope',
      actor: ACTOR,
    });

    expect(result.result).toBe('not_found');
  });

  it('deleteAsset removes the asset', async () => {
    const store = new MemoryAssetsStore();
    const created = await store.createAsset({
      organizationId: ORG_ID,
      categoryId: null,
      locationId: null,
      name: 'To Delete',
      assetTag: 'DEL-001',
      serialNumber: null,
      manufacturer: null,
      model: null,
      purchaseDate: null,
      purchaseCost: null,
      warrantyExpiresAt: null,
      status: 'active',
      notes: null,
      actor: ACTOR,
    });

    const result = await store.deleteAsset(ORG_ID, created.asset.id);
    expect(result.result).toBe('updated');
    if (result.result !== 'updated') throw new Error('unreachable');
    expect(result.asset.name).toBe('To Delete');

    const found = await store.getAsset(ORG_ID, created.asset.id);
    expect(found).toBeNull();
  });

  it('deleteAsset returns not_found for unknown asset', async () => {
    const store = new MemoryAssetsStore();
    const result = await store.deleteAsset(ORG_ID, 'unknown-id');
    expect(result.result).toBe('not_found');
  });

  it('listAssets filters by status', async () => {
    const store = new MemoryAssetsStore();
    await store.createAsset({
      organizationId: ORG_ID,
      categoryId: null,
      locationId: null,
      name: 'Active Pump',
      assetTag: 'PMP-001',
      serialNumber: null,
      manufacturer: null,
      model: null,
      purchaseDate: null,
      purchaseCost: null,
      warrantyExpiresAt: null,
      status: 'active',
      notes: null,
      actor: ACTOR,
    });
    await store.createAsset({
      organizationId: ORG_ID,
      categoryId: null,
      locationId: null,
      name: 'Retired Pump',
      assetTag: 'PMP-002',
      serialNumber: null,
      manufacturer: null,
      model: null,
      purchaseDate: null,
      purchaseCost: null,
      warrantyExpiresAt: null,
      status: 'retired',
      notes: null,
      actor: ACTOR,
    });

    const active = await store.listAssets({
      organizationId: ORG_ID,
      filters: { ...baseFilters(), status: 'active' },
      limit: 20,
      offset: 0,
    });
    expect(active.total).toBe(1);
    expect(active.items[0]!.status).toBe('active');

    const retired = await store.listAssets({
      organizationId: ORG_ID,
      filters: { ...baseFilters(), status: 'retired' },
      limit: 20,
      offset: 0,
    });
    expect(retired.total).toBe(1);
    expect(retired.items[0]!.status).toBe('retired');
  });

  it('listAssets searches by name or assetTag', async () => {
    const store = new MemoryAssetsStore();
    await store.createAsset({
      organizationId: ORG_ID,
      categoryId: null,
      locationId: null,
      name: 'Boiler Room Pump',
      assetTag: 'BR-PMP-01',
      serialNumber: null,
      manufacturer: null,
      model: null,
      purchaseDate: null,
      purchaseCost: null,
      warrantyExpiresAt: null,
      status: 'active',
      notes: null,
      actor: ACTOR,
    });

    const byName = await store.listAssets({
      organizationId: ORG_ID,
      filters: { ...baseFilters(), q: 'boiler' },
      limit: 20,
      offset: 0,
    });
    expect(byName.total).toBe(1);

    const byTag = await store.listAssets({
      organizationId: ORG_ID,
      filters: { ...baseFilters(), q: 'BR-PMP' },
      limit: 20,
      offset: 0,
    });
    expect(byTag.total).toBe(1);

    const none = await store.listAssets({
      organizationId: ORG_ID,
      filters: { ...baseFilters(), q: 'zzz' },
      limit: 20,
      offset: 0,
    });
    expect(none.total).toBe(0);
  });

  it('listAssets paginates with limit and offset', async () => {
    const store = new MemoryAssetsStore();
    for (let i = 0; i < 5; i++) {
      await store.createAsset({
        organizationId: ORG_ID,
        categoryId: null,
        locationId: null,
        name: `Asset ${i}`,
        assetTag: `TAG-${i}`,
        serialNumber: null,
        manufacturer: null,
        model: null,
        purchaseDate: null,
        purchaseCost: null,
        warrantyExpiresAt: null,
        status: 'active',
        notes: null,
        actor: ACTOR,
      });
    }

    const first = await store.listAssets({
      organizationId: ORG_ID,
      filters: baseFilters(),
      limit: 2,
      offset: 0,
    });
    expect(first.total).toBe(5);
    expect(first.items.length).toBe(2);

    const second = await store.listAssets({
      organizationId: ORG_ID,
      filters: baseFilters(),
      limit: 2,
      offset: 2,
    });
    expect(second.items.length).toBe(2);
  });

  it('createAssetCategory and updateAssetCategory work with versioning', async () => {
    const store = new MemoryAssetsStore();
    const created = await store.createAssetCategory({
      organizationId: ORG_ID,
      name: 'HVAC',
      description: 'Heating',
      isActive: true,
      sortOrder: 1,
      actor: ACTOR,
    });

    expect(created.result).toBe('updated');
    if (created.result !== 'updated') throw new Error('unreachable');
    expect(created.category.name).toBe('HVAC');
    expect(created.category.isActive).toBe(true);

    const updated = await store.updateAssetCategory({
      organizationId: ORG_ID,
      categoryId: created.category.id,
      expectedVersion: 1,
      name: 'HVAC Updated',
      description: 'Heating and Cooling',
      actor: ACTOR,
    });

    expect(updated.result).toBe('updated');
    if (updated.result !== 'updated') throw new Error('unreachable');
    expect(updated.category.name).toBe('HVAC Updated');
    expect(updated.category.description).toBe('Heating and Cooling');
  });

  it('updateAssetCategory returns version_conflict on wrong expectedVersion', async () => {
    const store = new MemoryAssetsStore();
    const created = await store.createAssetCategory({
      organizationId: ORG_ID,
      name: 'Test',
      description: null,
      isActive: true,
      sortOrder: 0,
      actor: ACTOR,
    });

    const result = await store.updateAssetCategory({
      organizationId: ORG_ID,
      categoryId: created.category.id,
      expectedVersion: 99,
      name: 'Nope',
      actor: ACTOR,
    });

    expect(result.result).toBe('version_conflict');
  });

  it('deleteAssetCategory returns version_conflict when assets use it', async () => {
    const store = new MemoryAssetsStore();
    const category = await store.createAssetCategory({
      organizationId: ORG_ID,
      name: 'In Use',
      description: null,
      isActive: true,
      sortOrder: 0,
      actor: ACTOR,
    });
    await store.createAsset({
      organizationId: ORG_ID,
      categoryId: category.category.id,
      locationId: null,
      name: 'Asset using category',
      assetTag: 'AST-001',
      serialNumber: null,
      manufacturer: null,
      model: null,
      purchaseDate: null,
      purchaseCost: null,
      warrantyExpiresAt: null,
      status: 'active',
      notes: null,
      actor: ACTOR,
    });

    const result = await store.deleteAssetCategory(ORG_ID, category.category.id);
    expect(result.result).toBe('version_conflict');
  });

  it('listAssetCategories filters by isActive and searches', async () => {
    const store = new MemoryAssetsStore();
    await store.createAssetCategory({
      organizationId: ORG_ID,
      name: 'Electrical',
      description: null,
      isActive: true,
      sortOrder: 0,
      actor: ACTOR,
    });
    await store.createAssetCategory({
      organizationId: ORG_ID,
      name: 'Plumbing',
      description: null,
      isActive: false,
      sortOrder: 1,
      actor: ACTOR,
    });

    const active = await store.listAssetCategories({
      organizationId: ORG_ID,
      isActive: true,
      q: undefined,
      limit: 20,
      offset: 0,
    });
    expect(active.total).toBe(1);

    const bySearch = await store.listAssetCategories({
      organizationId: ORG_ID,
      isActive: undefined,
      q: 'lectrical',
      limit: 20,
      offset: 0,
    });
    expect(bySearch.total).toBe(1);
    expect(bySearch.items[0]!.name).toBe('Electrical');
  });

  it('assets from different organizations are isolated', async () => {
    const store = new MemoryAssetsStore();
    await store.createAsset({
      organizationId: 'org-a',
      categoryId: null,
      locationId: null,
      name: 'Org A Asset',
      assetTag: 'A-001',
      serialNumber: null,
      manufacturer: null,
      model: null,
      purchaseDate: null,
      purchaseCost: null,
      warrantyExpiresAt: null,
      status: 'active',
      notes: null,
      actor: ACTOR,
    });
    await store.createAsset({
      organizationId: ORG_ID,
      categoryId: null,
      locationId: null,
      name: 'Org B Asset',
      assetTag: 'B-001',
      serialNumber: null,
      manufacturer: null,
      model: null,
      purchaseDate: null,
      purchaseCost: null,
      warrantyExpiresAt: null,
      status: 'active',
      notes: null,
      actor: ACTOR,
    });

    const orgA = await store.listAssets({
      organizationId: 'org-a',
      filters: baseFilters(),
      limit: 20,
      offset: 0,
    });
    const orgB = await store.listAssets({
      organizationId: ORG_ID,
      filters: baseFilters(),
      limit: 20,
      offset: 0,
    });

    expect(orgA.total).toBe(1);
    expect(orgB.total).toBe(1);
    expect(orgB.items[0]!.name).toBe('Org B Asset');
  });
});
