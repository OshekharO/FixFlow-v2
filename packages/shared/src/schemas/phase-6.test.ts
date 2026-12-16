import { describe, expect, it } from 'vitest';
import { locationTypeSchema } from './enums.js';
import {
  assetCategoryListResponseSchema,
  assetCategoryResponseSchema,
  assetListResponseSchema,
  assetResponseSchema,
  listAssetsQuerySchema,
  createAssetCategoryRequestSchema,
  createAssetRequestSchema,
  updateAssetRequestSchema,
} from './assets.js';
import {
  locationListResponseSchema,
  locationResponseSchema,
  locationTreeNodeSchema,
  locationTreeResponseSchema,
  listLocationsQuerySchema,
  createLocationRequestSchema,
  updateLocationRequestSchema,
} from './locations.js';
import {
  maintenanceCategoryListResponseSchema,
  maintenanceCategoryResponseSchema,
  slaPolicyListResponseSchema,
  slaPolicyResponseSchema,
  listPreventiveMaintenanceQuerySchema,
  createMaintenanceCategoryRequestSchema,
  createSlaPolicyRequestSchema,
  updateSlaPolicyRequestSchema,
  createPreventiveMaintenanceRequestSchema,
  updatePreventiveMaintenanceRequestSchema,
  preventiveMaintenanceListResponseSchema,
} from './preventive-maintenance.js';

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const ASSET_ID = '22222222-2222-4222-8222-222222222222';
const LOCATION_ID = '33333333-3333-4333-8333-333333333333';
const CATEGORY_ID = '44444444-4444-4444-8444-444444444444';
const SLA_ID = '55555555-5555-5555-8555-555555555555';
const NOW = '2026-01-01T00:00:00.000Z';

describe('Phase 6 enums', () => {
  it('rejects unknown location types', () => {
    expect(() => locationTypeSchema.parse('warehouse' as never)).toThrow();
  });
});

describe('Phase 6 location schemas', () => {
  it('createLocationRequestSchema accepts a well-formed payload', () => {
    const parsed = createLocationRequestSchema.parse({
      parentId: LOCATION_ID,
      type: 'building',
      name: 'Main Building',
      code: 'MB-01',
      description: 'Headquarters building',
      expectedVersion: 1,
    });
    expect(parsed.type).toBe('building');
    expect(parsed.expectedVersion).toBe(1);
  });

  it('createLocationRequestSchema rejects missing name', () => {
    expect(() =>
      createLocationRequestSchema.parse({
        type: 'building',
        name: '',
        expectedVersion: 1,
      }),
    ).toThrow();
  });

  it('createLocationRequestSchema rejects non-positive expectedVersion', () => {
    expect(() =>
      createLocationRequestSchema.parse({
        type: 'building',
        name: 'Test',
        expectedVersion: 0,
      }),
    ).toThrow();
  });

  it('updateLocationRequestSchema accepts optional fields', () => {
    const parsed = updateLocationRequestSchema.parse({
      name: 'Renamed',
      expectedVersion: 2,
    });
    expect(parsed.name).toBe('Renamed');
    expect(parsed.expectedVersion).toBe(2);
  });

  it('locationResponseSchema parses with nullable fields', () => {
    const parsed = locationResponseSchema.parse({
      id: LOCATION_ID,
      organizationId: ORG_ID,
      parentId: null,
      type: 'room',
      name: 'Room 101',
      code: null,
      description: null,
      isActive: true,
      version: 1,
      childCount: 0,
      createdAt: NOW,
      updatedAt: NOW,
    });
    expect(parsed.parentId).toBeNull();
    expect(parsed.code).toBeNull();
  });

  it('locationListResponseSchema parses list payload', () => {
    const parsed = locationListResponseSchema.parse({
      items: [
        {
          id: LOCATION_ID,
          organizationId: ORG_ID,
          parentId: null,
          type: 'organization',
          name: 'Org Root',
          code: null,
          description: null,
          isActive: true,
          version: 1,
          childCount: 2,
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
      total: 1,
      limit: 20,
      offset: 0,
    });
    expect(parsed.total).toBe(1);
    expect(parsed.items[0]!.type).toBe('organization');
  });

  it('locationTreeNodeSchema supports recursive children via z.lazy', () => {
    const parsed = locationTreeNodeSchema.parse({
      id: LOCATION_ID,
      type: 'building',
      name: 'Main Building',
      code: 'MB-01',
      isActive: true,
      childCount: 1,
      children: [
        {
          id: '66666666-6666-4666-8666-666666666666',
          type: 'floor',
          name: 'Floor 1',
          code: null,
          isActive: true,
          childCount: 0,
          children: [],
        },
      ],
    });
    expect(parsed.children[0]!.type).toBe('floor');
  });

  it('locationTreeResponseSchema parses roots and total', () => {
    const parsed = locationTreeResponseSchema.parse({
      roots: [],
      total: 0,
    });
    expect(parsed.roots).toEqual([]);
    expect(parsed.total).toBe(0);
  });

  it('listLocationsQuerySchema coerces limit and offset', () => {
    const parsed = listLocationsQuerySchema.parse({ limit: '25', offset: '0' });
    expect(parsed.limit).toBe(25);
    expect(parsed.offset).toBe(0);
  });
});

describe('Phase 6 asset schemas', () => {
  it('createAssetCategoryRequestSchema accepts well-formed payload', () => {
    const parsed = createAssetCategoryRequestSchema.parse({
      name: 'HVAC',
      description: 'Heating and cooling',
      sortOrder: 1,
    });
    expect(parsed.name).toBe('HVAC');
    expect(parsed.sortOrder).toBe(1);
  });

  it('assetCategoryResponseSchema parses nullable description', () => {
    const parsed = assetCategoryResponseSchema.parse({
      id: CATEGORY_ID,
      organizationId: ORG_ID,
      name: 'HVAC',
      description: null,
      isActive: true,
      sortOrder: 0,
      createdAt: NOW,
      updatedAt: NOW,
    });
    expect(parsed.description).toBeNull();
  });

  it('assetCategoryListResponseSchema parses list payload', () => {
    const parsed = assetCategoryListResponseSchema.parse({
      items: [
        {
          id: CATEGORY_ID,
          organizationId: ORG_ID,
          name: 'HVAC',
          description: null,
          isActive: true,
          sortOrder: 0,
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
      total: 1,
    });
    expect(parsed.total).toBe(1);
  });

  it('createAssetRequestSchema accepts well-formed payload with defaults', () => {
    const parsed = createAssetRequestSchema.parse({
      name: 'Chiller Unit 1',
      assetTag: 'CHLR-001',
    });
    expect(parsed.status).toBe('active');
    expect(parsed.categoryId).toBeUndefined();
    expect(parsed.locationId).toBeUndefined();
  });

  it('createAssetRequestSchema rejects empty assetTag', () => {
    expect(() =>
      createAssetRequestSchema.parse({
        name: 'Test',
        assetTag: '',
      }),
    ).toThrow();
  });

  it('updateAssetRequestSchema requires expectedVersion', () => {
    expect(() =>
      updateAssetRequestSchema.parse({
        name: 'Renamed',
      }),
    ).toThrow();
  });

  it('updateAssetRequestSchema accepts expectedVersion', () => {
    const parsed = updateAssetRequestSchema.parse({
      name: 'Renamed',
      expectedVersion: 3,
    });
    expect(parsed.expectedVersion).toBe(3);
  });

  it('assetResponseSchema parses with nullable relationships', () => {
    const parsed = assetResponseSchema.parse({
      id: ASSET_ID,
      organizationId: ORG_ID,
      categoryId: CATEGORY_ID,
      categoryName: 'HVAC',
      locationId: LOCATION_ID,
      locationName: 'Main Building',
      name: 'Chiller Unit 1',
      assetTag: 'CHLR-001',
      serialNumber: null,
      manufacturer: 'Carrier',
      model: '30RA',
      purchaseDate: null,
      purchaseCost: null,
      warrantyExpiresAt: null,
      status: 'active',
      notes: null,
      createdAt: NOW,
      updatedAt: NOW,
    });
    expect(parsed.status).toBe('active');
    expect(parsed.serialNumber).toBeNull();
  });

  it('assetListResponseSchema parses list payload', () => {
    const parsed = assetListResponseSchema.parse({
      items: [
        {
          id: ASSET_ID,
          organizationId: ORG_ID,
          categoryId: null,
          categoryName: null,
          locationId: null,
          locationName: null,
          name: 'Pump A',
          assetTag: 'PMP-001',
          serialNumber: null,
          manufacturer: null,
          model: null,
          purchaseDate: null,
          purchaseCost: null,
          warrantyExpiresAt: null,
          status: 'retired',
          notes: null,
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
      total: 1,
      limit: 20,
      offset: 0,
    });
    expect(parsed.items[0]!.status).toBe('retired');
  });

  it('listAssetsQuerySchema coerces limit and offset', () => {
    const parsed = listAssetsQuerySchema.parse({ limit: '10', offset: '5' });
    expect(parsed.limit).toBe(10);
    expect(parsed.offset).toBe(5);
  });
});

describe('Phase 6 preventive maintenance schemas', () => {
  it('createMaintenanceCategoryRequestSchema accepts well-formed payload', () => {
    const parsed = createMaintenanceCategoryRequestSchema.parse({
      name: 'Inspection',
      defaultPriority: 'high',
      slaPolicyId: SLA_ID,
      sortOrder: 2,
    });
    expect(parsed.defaultPriority).toBe('high');
    expect(parsed.slaPolicyId).toBe(SLA_ID);
  });

  it('maintenanceCategoryResponseSchema parses nullable priority and slaPolicyId', () => {
    const parsed = maintenanceCategoryResponseSchema.parse({
      id: CATEGORY_ID,
      organizationId: ORG_ID,
      name: 'Inspection',
      description: null,
      defaultPriority: null,
      slaPolicyId: null,
      isActive: true,
      sortOrder: 0,
      createdAt: NOW,
      updatedAt: NOW,
    });
    expect(parsed.defaultPriority).toBeNull();
    expect(parsed.slaPolicyId).toBeNull();
  });

  it('maintenanceCategoryListResponseSchema parses list payload', () => {
    const parsed = maintenanceCategoryListResponseSchema.parse({
      items: [
        {
          id: CATEGORY_ID,
          organizationId: ORG_ID,
          name: 'Inspection',
          description: null,
          defaultPriority: null,
          slaPolicyId: null,
          isActive: true,
          sortOrder: 0,
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
      total: 1,
    });
    expect(parsed.total).toBe(1);
  });

  it('createSlaPolicyRequestSchema defaults isActive to true', () => {
    const parsed = createSlaPolicyRequestSchema.parse({
      name: 'Standard SLA',
    });
    expect(parsed.isActive).toBe(true);
  });

  it('updateSlaPolicyRequestSchema requires expectedVersion', () => {
    expect(() =>
      updateSlaPolicyRequestSchema.parse({
        name: 'Renamed',
      }),
    ).toThrow();
  });

  it('slaPolicyResponseSchema parses nullable hours and priority', () => {
    const parsed = slaPolicyResponseSchema.parse({
      id: SLA_ID,
      organizationId: ORG_ID,
      name: 'Standard',
      priority: null,
      categoryId: null,
      categoryName: null,
      responseHours: null,
      resolutionHours: null,
      escalationHours: null,
      isActive: true,
      createdAt: NOW,
      updatedAt: NOW,
    });
    expect(parsed.responseHours).toBeNull();
  });

  it('slaPolicyListResponseSchema parses list payload', () => {
    const parsed = slaPolicyListResponseSchema.parse({
      items: [
        {
          id: SLA_ID,
          organizationId: ORG_ID,
          name: 'Standard',
          priority: 'high',
          categoryId: null,
          categoryName: null,
          responseHours: 4,
          resolutionHours: 24,
          escalationHours: 8,
          isActive: true,
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
      total: 1,
    });
    expect(parsed.items[0]!.priority).toBe('high');
  });

  it('createPreventiveMaintenanceRequestSchema requires assetId and cadence', () => {
    expect(() =>
      createPreventiveMaintenanceRequestSchema.parse({
        name: 'Quarterly check',
      }),
    ).toThrow();
  });

  it('createPreventiveMaintenanceRequestSchema accepts well-formed payload', () => {
    const parsed = createPreventiveMaintenanceRequestSchema.parse({
      assetId: ASSET_ID,
      name: 'Quarterly check',
      cadence: 'quarterly',
      nextDueAt: '2026-04-01T00:00:00.000Z',
    });
    expect(parsed.cadence).toBe('quarterly');
    expect(parsed.assetId).toBe(ASSET_ID);
  });

  it('updatePreventiveMaintenanceRequestSchema requires expectedVersion', () => {
    expect(() =>
      updatePreventiveMaintenanceRequestSchema.parse({
        name: 'Renamed',
      }),
    ).toThrow();
  });

  it('preventiveMaintenanceResponseSchema parses nullable relationships', () => {
    const parsed = preventiveMaintenanceListResponseSchema.parse({
      items: [
        {
          id: '77777777-7777-4777-8777-777777777777',
          organizationId: ORG_ID,
          assetId: ASSET_ID,
          assetTag: 'CHLR-001',
          assetName: 'Chiller Unit 1',
          name: 'Quarterly check',
          cadence: 'quarterly',
          intervalDays: 90,
          nextDueAt: '2026-04-01T00:00:00.000Z',
          lastGeneratedAt: null,
          categoryId: CATEGORY_ID,
          categoryName: 'Inspection',
          slaPolicyId: SLA_ID,
          slaPolicyName: 'Standard',
          isActive: true,
          version: 1,
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
      total: 1,
      limit: 20,
      offset: 0,
    });
    expect(parsed.items[0]!.cadence).toBe('quarterly');
    expect(parsed.items[0]!.intervalDays).toBe(90);
  });

  it('listPreventiveMaintenanceQuerySchema coerces limit and offset', () => {
    const parsed = listPreventiveMaintenanceQuerySchema.parse({ limit: '15', offset: '10' });
    expect(parsed.limit).toBe(15);
    expect(parsed.offset).toBe(10);
  });
});
