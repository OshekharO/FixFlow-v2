import type {
  LocationActor,
  LocationListFilters,
  LocationMutationResult,
  LocationTreeNodeView,
  LocationView,
  LocationsStore,
} from './store.js';

/**
 * In-process LocationsStore for tests and local spikes ONLY (mirrors
 * MemoryRequestsStore). Production wiring never selects this store:
 * without DATABASE_URL the API fails closed instead of faking data.
 * Mutations are check-then-write with no awaits in between, atomic
 * within a single JS isolate (ADR-0015 semantics).
 */
export class MemoryLocationsStore implements LocationsStore {
  readonly locations = new Map<string, LocationView>();

  private audit(
    organizationId: string,
    locationId: string,
    action: string,
    actor: LocationActor,
    metadata: Record<string, unknown>,
  ): void {
    // No-op: memory store keeps audit minimal for tests.
    void organizationId;
    void locationId;
    void action;
    void actor;
    void metadata;
  }

  private owned(organizationId: string, locationId: string): LocationView | null {
    const loc = this.locations.get(locationId);
    return loc && loc.organizationId === organizationId ? loc : null;
  }

  private descendants(organizationId: string, parentId: string | null): string[] {
    const result: string[] = [];
    for (const loc of this.locations.values()) {
      if (loc.organizationId === organizationId && loc.parentId === parentId) {
        result.push(loc.id);
      }
    }
    return result;
  }

  async getLocation(organizationId: string, locationId: string): Promise<LocationView | null> {
    return this.owned(organizationId, locationId);
  }

  async listLocations(args: {
    organizationId: string;
    filters: LocationListFilters;
    limit: number;
    offset: number;
  }): Promise<{ items: LocationView[]; total: number }> {
    const { organizationId, filters, limit, offset } = args;
    let items = Array.from(this.locations.values()).filter(
      (l) => l.organizationId === organizationId,
    );
    if (filters.type !== undefined) items = items.filter((l) => l.type === filters.type);
    if (filters.isActive !== undefined)
      items = items.filter((l) => l.isActive === filters.isActive);
    if (filters.q) {
      const q = filters.q.toLowerCase();
      items = items.filter(
        (l) => l.name.toLowerCase().includes(q) || (l.code ?? '').toLowerCase().includes(q),
      );
    }
    const total = items.length;
    items = items.slice(offset, offset + limit);
    return { items, total };
  }

  async getLocationTree(organizationId: string): Promise<LocationTreeNodeView[]> {
    const roots = Array.from(this.locations.values()).filter(
      (l) => l.organizationId === organizationId && l.parentId === null,
    );
    const build = (parentId: string | null): LocationTreeNodeView[] => {
      const children = Array.from(this.locations.values()).filter(
        (l) => l.organizationId === organizationId && l.parentId === parentId,
      );
      return children.map((c) => ({
        id: c.id,
        type: c.type,
        name: c.name,
        code: c.code,
        isActive: c.isActive,
        childCount: this.descendants(organizationId, c.id).length,
        children: build(c.id),
      }));
    };
    return roots.map((r) => ({
      id: r.id,
      type: r.type,
      name: r.name,
      code: r.code,
      isActive: r.isActive,
      childCount: this.descendants(organizationId, r.id).length,
      children: build(r.id),
    }));
  }

  async createLocation(
    args: Parameters<LocationsStore['createLocation']>[0],
  ): Promise<LocationMutationResult & { location: LocationView }> {
    const { organizationId, parentId, type, name, code, description, actor } = args;
    const now = new Date();
    const id = crypto.randomUUID();
    const view: LocationView = {
      id,
      organizationId,
      parentId,
      type,
      name,
      code,
      description,
      isActive: true,
      version: 1,
      childCount: 0,
      createdAt: now,
      updatedAt: now,
    };
    this.locations.set(id, view);
    this.audit(organizationId, id, 'location.created', actor, { name, type });
    return { result: 'updated', location: { ...view } };
  }

  async updateLocation(
    args: Parameters<LocationsStore['updateLocation']>[0],
  ): Promise<LocationMutationResult> {
    const { organizationId, locationId, expectedVersion, actor } = args;
    const existing = this.owned(organizationId, locationId);
    if (!existing) return { result: 'not_found' };
    if (existing.version !== expectedVersion) return { result: 'version_conflict' };

    const updates: Partial<LocationView> = {};
    if (args.parentId !== undefined) updates.parentId = args.parentId;
    if (args.type !== undefined) updates.type = args.type;
    if (args.name !== undefined) updates.name = args.name;
    if (args.code !== undefined) updates.code = args.code;
    if (args.description !== undefined) updates.description = args.description;
    if (args.isActive !== undefined) updates.isActive = args.isActive;

    const now = new Date();
    const view: LocationView = {
      ...existing,
      ...updates,
      version: existing.version + 1,
      updatedAt: now,
    };
    this.locations.set(locationId, view);
    this.audit(organizationId, locationId, 'location.updated', actor, updates);
    return { result: 'updated', location: view };
  }

  async deleteLocation(
    organizationId: string,
    locationId: string,
  ): Promise<LocationMutationResult> {
    const existing = this.owned(organizationId, locationId);
    if (!existing) return { result: 'not_found' };
    const hasChildren = this.descendants(organizationId, locationId).length > 0;
    if (hasChildren) return { result: 'version_conflict' };
    this.locations.delete(locationId);
    return { result: 'updated', location: existing };
  }
}
