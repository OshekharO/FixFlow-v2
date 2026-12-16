import type {
  AssetActor,
  AssetCategoryMutationResult,
  AssetCategoryView,
  AssetListFilters,
  AssetMutationResult,
  AssetView,
  AssetsStore,
} from './store.js';

/**
 * In-process AssetsStore for tests and local spikes ONLY (mirrors
 * MemoryRequestsStore). Production wiring never selects this store:
 * without DATABASE_URL the API fails closed instead of faking data.
 * Mutations are check-then-write with no awaits in between, atomic
 * within a single JS isolate (ADR-0015 semantics).
 */
export class MemoryAssetsStore implements AssetsStore {
  readonly assets = new Map<string, AssetView>();
  readonly assetCategories = new Map<string, AssetCategoryView>();
  readonly assetVersions = new Map<string, number>();
  readonly categoryVersions = new Map<string, number>();

  private audit(
    organizationId: string,
    assetId: string,
    action: string,
    actor: AssetActor,
    metadata: Record<string, unknown>,
  ): void {
    // No-op: memory store keeps audit minimal for tests.
    void organizationId;
    void assetId;
    void action;
    void actor;
    void metadata;
  }

  private owned(organizationId: string, assetId: string): AssetView | null {
    const asset = this.assets.get(assetId);
    return asset && asset.organizationId === organizationId ? asset : null;
  }

  private categoryOwned(organizationId: string, categoryId: string): AssetCategoryView | null {
    const cat = this.assetCategories.get(categoryId);
    return cat && cat.organizationId === organizationId ? cat : null;
  }

  async getAsset(organizationId: string, assetId: string): Promise<AssetView | null> {
    return this.owned(organizationId, assetId);
  }

  async listAssets(args: {
    organizationId: string;
    filters: AssetListFilters;
    limit: number;
    offset: number;
  }): Promise<{ items: AssetView[]; total: number }> {
    const { organizationId, filters, limit, offset } = args;
    let items = Array.from(this.assets.values()).filter((a) => a.organizationId === organizationId);
    if (filters.status !== undefined) items = items.filter((a) => a.status === filters.status);
    if (filters.categoryId !== undefined)
      items = items.filter((a) => a.categoryId === filters.categoryId);
    if (filters.locationId !== undefined)
      items = items.filter((a) => a.locationId === filters.locationId);
    if (filters.q) {
      const q = filters.q.toLowerCase();
      items = items.filter(
        (a) => a.name.toLowerCase().includes(q) || a.assetTag.toLowerCase().includes(q),
      );
    }
    const total = items.length;
    items = items.slice(offset, offset + limit);
    return { items, total };
  }

  async createAsset(
    args: Parameters<AssetsStore['createAsset']>[0],
  ): Promise<AssetMutationResult & { asset: AssetView }> {
    const {
      organizationId,
      categoryId,
      locationId,
      name,
      assetTag,
      serialNumber,
      manufacturer,
      model,
      purchaseDate,
      purchaseCost,
      warrantyExpiresAt,
      status,
      notes,
      actor,
    } = args;

    const now = new Date();
    const id = crypto.randomUUID();
    this.assetVersions.set(id, 1);
    const view: AssetView = {
      id,
      organizationId,
      categoryId,
      categoryName: null,
      locationId,
      locationName: null,
      name,
      assetTag,
      serialNumber,
      manufacturer,
      model,
      purchaseDate,
      purchaseCost,
      warrantyExpiresAt,
      status,
      notes,
      createdAt: now,
      updatedAt: now,
    };
    this.assets.set(id, view);
    this.audit(organizationId, id, 'asset.created', actor, { name, assetTag, status });
    return { result: 'updated', asset: { ...view } };
  }

  async updateAsset(args: Parameters<AssetsStore['updateAsset']>[0]): Promise<AssetMutationResult> {
    const { organizationId, assetId, expectedVersion, actor } = args;
    const existing = this.owned(organizationId, assetId);
    if (!existing) return { result: 'not_found' };
    const currentVersion = this.assetVersions.get(assetId) ?? 1;
    if (currentVersion !== expectedVersion) return { result: 'version_conflict' };

    const updates: Partial<AssetView> = {};
    if (args.categoryId !== undefined) updates.categoryId = args.categoryId;
    if (args.locationId !== undefined) updates.locationId = args.locationId;
    if (args.name !== undefined) updates.name = args.name;
    if (args.assetTag !== undefined) updates.assetTag = args.assetTag;
    if (args.serialNumber !== undefined) updates.serialNumber = args.serialNumber;
    if (args.manufacturer !== undefined) updates.manufacturer = args.manufacturer;
    if (args.model !== undefined) updates.model = args.model;
    if (args.purchaseDate !== undefined) updates.purchaseDate = args.purchaseDate;
    if (args.purchaseCost !== undefined) updates.purchaseCost = args.purchaseCost;
    if (args.warrantyExpiresAt !== undefined) updates.warrantyExpiresAt = args.warrantyExpiresAt;
    if (args.status !== undefined) updates.status = args.status;
    if (args.notes !== undefined) updates.notes = args.notes;

    const now = new Date();
    this.assetVersions.set(assetId, currentVersion + 1);
    const view: AssetView = { ...existing, ...updates, updatedAt: now };
    this.assets.set(assetId, view);
    this.audit(organizationId, assetId, 'asset.updated', actor, updates);
    return { result: 'updated', asset: view };
  }

  async deleteAsset(organizationId: string, assetId: string): Promise<AssetMutationResult> {
    const existing = this.owned(organizationId, assetId);
    if (!existing) return { result: 'not_found' };
    this.assets.delete(assetId);
    this.assetVersions.delete(assetId);
    return { result: 'updated', asset: existing };
  }

  async listAssetCategories(args: {
    organizationId: string;
    isActive?: boolean | undefined;
    q?: string | undefined;
    limit: number;
    offset: number;
  }): Promise<{ items: AssetCategoryView[]; total: number }> {
    const { organizationId, isActive, q, limit, offset } = args;
    let items = Array.from(this.assetCategories.values()).filter(
      (c) => c.organizationId === organizationId,
    );
    if (isActive !== undefined) items = items.filter((c) => c.isActive === isActive);
    if (q) {
      const pattern = q.toLowerCase();
      items = items.filter((c) => c.name.toLowerCase().includes(pattern));
    }
    const total = items.length;
    items = items.slice(offset, offset + limit);
    return { items, total };
  }

  async createAssetCategory(
    args: Parameters<AssetsStore['createAssetCategory']>[0],
  ): Promise<AssetCategoryMutationResult & { category: AssetCategoryView }> {
    const { organizationId, name, description, isActive, sortOrder, actor } = args;
    const now = new Date();
    const id = crypto.randomUUID();
    this.categoryVersions.set(id, 1);
    const view: AssetCategoryView = {
      id,
      organizationId,
      name,
      description,
      isActive,
      sortOrder,
      createdAt: now,
      updatedAt: now,
    };
    this.assetCategories.set(id, view);
    this.audit(organizationId, id, 'asset_category.created', actor, { name });
    return { result: 'updated', category: { ...view } };
  }

  async updateAssetCategory(
    args: Parameters<AssetsStore['updateAssetCategory']>[0],
  ): Promise<AssetCategoryMutationResult> {
    const { organizationId, categoryId, expectedVersion, actor } = args;
    const existing = this.categoryOwned(organizationId, categoryId);
    if (!existing) return { result: 'not_found' };
    const currentVersion = this.categoryVersions.get(categoryId) ?? 1;
    if (currentVersion !== expectedVersion) return { result: 'version_conflict' };

    const updates: Partial<AssetCategoryView> = {};
    if (args.name !== undefined) updates.name = args.name;
    if (args.description !== undefined) updates.description = args.description;
    if (args.isActive !== undefined) updates.isActive = args.isActive;
    if (args.sortOrder !== undefined) updates.sortOrder = args.sortOrder;

    const now = new Date();
    this.categoryVersions.set(categoryId, currentVersion + 1);
    const view: AssetCategoryView = { ...existing, ...updates, updatedAt: now };
    this.assetCategories.set(categoryId, view);
    this.audit(organizationId, categoryId, 'asset_category.updated', actor, updates);
    return { result: 'updated', category: view };
  }

  async deleteAssetCategory(
    organizationId: string,
    categoryId: string,
  ): Promise<AssetCategoryMutationResult> {
    const existing = this.categoryOwned(organizationId, categoryId);
    if (!existing) return { result: 'not_found' };
    const inUse = Array.from(this.assets.values()).some(
      (a) => a.organizationId === organizationId && a.categoryId === categoryId,
    );
    if (inUse) return { result: 'version_conflict' };
    this.assetCategories.delete(categoryId);
    this.categoryVersions.delete(categoryId);
    return { result: 'updated', category: existing };
  }
}
