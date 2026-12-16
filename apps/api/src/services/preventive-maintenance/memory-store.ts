import { computeNextDueAt } from '@fixflow/shared';
import type {
  MaintenanceCategoryView,
  PmActor,
  PmMutationResult,
  PreventiveMaintenanceListFilters,
  PreventiveMaintenanceStore,
  PreventiveMaintenanceView,
  SlaPolicyView,
} from './store.js';

/**
 * In-process PreventiveMaintenanceStore for tests and local spikes ONLY.
 * Production wiring never selects this store: without DATABASE_URL the API
 * fails closed instead of faking data. Mutations are check-then-write with
 * no awaits in between, atomic within a single JS isolate (ADR-0015 semantics).
 */
export class MemoryPreventiveMaintenanceStore implements PreventiveMaintenanceStore {
  readonly schedules = new Map<string, PreventiveMaintenanceView>();
  readonly categories = new Map<string, MaintenanceCategoryView>();
  readonly policies = new Map<string, SlaPolicyView>();
  readonly categoryVersions = new Map<string, number>();
  readonly policyVersions = new Map<string, number>();
  readonly idempotencyKeys = new Map<string, { workOrderId: string; workOrderNumber: string }>();

  private audit(
    organizationId: string,
    entityId: string,
    action: string,
    actor: PmActor,
    metadata: Record<string, unknown>,
  ): void {
    // No-op: memory store keeps audit minimal for tests.
    void organizationId;
    void entityId;
    void action;
    void actor;
    void metadata;
  }

  private scheduleOwned(
    organizationId: string,
    scheduleId: string,
  ): PreventiveMaintenanceView | null {
    const s = this.schedules.get(scheduleId);
    return s && s.organizationId === organizationId ? s : null;
  }

  private categoryOwned(
    organizationId: string,
    categoryId: string,
  ): MaintenanceCategoryView | null {
    const c = this.categories.get(categoryId);
    return c && c.organizationId === organizationId ? c : null;
  }

  private policyOwned(organizationId: string, policyId: string): SlaPolicyView | null {
    const p = this.policies.get(policyId);
    return p && p.organizationId === organizationId ? p : null;
  }

  async getSchedule(
    organizationId: string,
    scheduleId: string,
  ): Promise<PreventiveMaintenanceView | null> {
    return this.scheduleOwned(organizationId, scheduleId);
  }

  async listSchedules(args: {
    organizationId: string;
    filters: PreventiveMaintenanceListFilters;
    limit: number;
    offset: number;
  }): Promise<{ items: PreventiveMaintenanceView[]; total: number }> {
    const { organizationId, filters, limit, offset } = args;
    let items = Array.from(this.schedules.values()).filter(
      (s) => s.organizationId === organizationId,
    );
    if (filters.assetId !== undefined) items = items.filter((s) => s.assetId === filters.assetId);
    if (filters.cadence !== undefined) items = items.filter((s) => s.cadence === filters.cadence);
    if (filters.isActive !== undefined)
      items = items.filter((s) => s.isActive === filters.isActive);
    if (filters.q) {
      const q = filters.q.toLowerCase();
      items = items.filter((s) => s.name.toLowerCase().includes(q));
    }
    const total = items.length;
    items = items.slice(offset, offset + limit);
    return { items, total };
  }

  async createSchedule(
    args: Parameters<PreventiveMaintenanceStore['createSchedule']>[0],
  ): Promise<PmMutationResult & { schedule: PreventiveMaintenanceView }> {
    const {
      organizationId,
      assetId,
      name,
      cadence,
      intervalDays,
      nextDueAt,
      categoryId,
      slaPolicyId,
      actor,
    } = args;
    const now = new Date();
    const id = crypto.randomUUID();
    const view: PreventiveMaintenanceView = {
      id,
      organizationId,
      assetId,
      assetTag: null,
      assetName: null,
      name,
      cadence,
      intervalDays,
      nextDueAt,
      lastGeneratedAt: null,
      categoryId,
      categoryName: null,
      slaPolicyId,
      slaPolicyName: null,
      isActive: true,
      version: 1,
      createdAt: now,
      updatedAt: now,
    };
    this.schedules.set(id, view);
    this.audit(organizationId, id, 'schedule.created', actor, { name, cadence });
    return { result: 'updated', schedule: { ...view } };
  }

  async updateSchedule(
    args: Parameters<PreventiveMaintenanceStore['updateSchedule']>[0],
  ): Promise<PmMutationResult> {
    const { organizationId, scheduleId, expectedVersion, actor } = args;
    const existing = this.scheduleOwned(organizationId, scheduleId);
    if (!existing) return { result: 'not_found' };
    if (existing.version !== expectedVersion) return { result: 'version_conflict' };

    const updates: Partial<PreventiveMaintenanceView> = {};
    if (args.assetId !== undefined) updates.assetId = args.assetId;
    if (args.name !== undefined) updates.name = args.name;
    if (args.cadence !== undefined) updates.cadence = args.cadence;
    if (args.intervalDays !== undefined) updates.intervalDays = args.intervalDays;
    if (args.nextDueAt !== undefined) updates.nextDueAt = args.nextDueAt;
    if (args.categoryId !== undefined) updates.categoryId = args.categoryId;
    if (args.slaPolicyId !== undefined) updates.slaPolicyId = args.slaPolicyId;
    if (args.isActive !== undefined) updates.isActive = args.isActive;

    const now = new Date();
    const view: PreventiveMaintenanceView = {
      ...existing,
      ...updates,
      version: existing.version + 1,
      updatedAt: now,
    };
    this.schedules.set(scheduleId, view);
    this.audit(organizationId, scheduleId, 'schedule.updated', actor, updates);
    return { result: 'updated', schedule: view };
  }

  async deleteSchedule(organizationId: string, scheduleId: string): Promise<PmMutationResult> {
    const existing = this.scheduleOwned(organizationId, scheduleId);
    if (!existing) return { result: 'not_found' };
    const now = new Date();
    const updated: PreventiveMaintenanceView = {
      ...existing,
      isActive: false,
      version: existing.version + 1,
      updatedAt: now,
    };
    this.schedules.set(scheduleId, updated);
    return { result: 'updated', schedule: updated };
  }

  async generateOccurrence(
    args: Parameters<PreventiveMaintenanceStore['generateOccurrence']>[0],
  ): Promise<
    | { result: 'generated'; workOrderId: string; workOrderNumber: string }
    | { result: 'not_found' }
    | { result: 'version_conflict' }
    | { result: 'not_due' }
  > {
    const { organizationId, scheduleId, expectedVersion, idempotencyKey, actor } = args;
    const existing = this.scheduleOwned(organizationId, scheduleId);
    if (!existing) return { result: 'not_found' };

    // Idempotent retry: if a prior generation with this key already produced
    // a work order for this schedule, return it without mutating anything.
    // Checked before version/due so a retry after a successful generation
    // (which bumped version and advanced nextDueAt) still returns the same WO.
    if (idempotencyKey) {
      const prior = this.idempotencyKeys.get(idempotencyKey);
      if (prior) return { result: 'generated', ...prior };
    }

    if (existing.version !== expectedVersion) return { result: 'version_conflict' };
    const now = new Date();
    if (existing.nextDueAt > now) return { result: 'not_due' };

    const nextDueAt = computeNextDueAt(existing.cadence, existing.intervalDays, existing.nextDueAt);
    const workOrderId = crypto.randomUUID();
    const workOrderNumber = `WO-${Date.now()}`;

    this.schedules.set(scheduleId, {
      ...existing,
      lastGeneratedAt: now,
      nextDueAt,
      version: existing.version + 1,
      updatedAt: now,
    });
    if (idempotencyKey) {
      this.idempotencyKeys.set(idempotencyKey, { workOrderId, workOrderNumber });
    }
    this.audit(organizationId, scheduleId, 'occurrence.generated', actor, {
      scheduleId,
      idempotencyKey,
      dueAt: existing.nextDueAt.toISOString(),
    });
    return {
      result: 'generated',
      workOrderId,
      workOrderNumber,
    };
  }

  async getMaintenanceCategory(
    organizationId: string,
    categoryId: string,
  ): Promise<MaintenanceCategoryView | null> {
    return this.categoryOwned(organizationId, categoryId);
  }

  async listMaintenanceCategories(args: {
    organizationId: string;
    isActive?: boolean | undefined;
    q?: string | undefined;
    limit: number;
    offset: number;
  }): Promise<{ items: MaintenanceCategoryView[]; total: number }> {
    const { organizationId, isActive, q, limit, offset } = args;
    let items = Array.from(this.categories.values()).filter(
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

  async createMaintenanceCategory(
    args: Parameters<PreventiveMaintenanceStore['createMaintenanceCategory']>[0],
  ): Promise<PmMutationResult & { schedule: MaintenanceCategoryView }> {
    const { organizationId, name, description, defaultPriority, slaPolicyId, sortOrder, actor } =
      args;
    const now = new Date();
    const id = crypto.randomUUID();
    this.categoryVersions.set(id, 1);
    const view: MaintenanceCategoryView = {
      id,
      organizationId,
      name,
      description,
      defaultPriority,
      slaPolicyId,
      isActive: true,
      sortOrder,
      createdAt: now,
      updatedAt: now,
    };
    this.categories.set(id, view);
    this.audit(organizationId, id, 'maintenance_category.created', actor, { name });
    return { result: 'updated', schedule: { ...view } };
  }

  async updateMaintenanceCategory(
    args: Parameters<PreventiveMaintenanceStore['updateMaintenanceCategory']>[0],
  ): Promise<PmMutationResult> {
    const { organizationId, categoryId, expectedVersion, actor } = args;
    const existing = this.categoryOwned(organizationId, categoryId);
    if (!existing) return { result: 'not_found' };
    const currentVersion = this.categoryVersions.get(categoryId) ?? 1;
    if (currentVersion !== expectedVersion) return { result: 'version_conflict' };

    const updates: Partial<MaintenanceCategoryView> = {};
    if (args.name !== undefined) updates.name = args.name;
    if (args.description !== undefined) updates.description = args.description;
    if (args.defaultPriority !== undefined) updates.defaultPriority = args.defaultPriority;
    if (args.slaPolicyId !== undefined) updates.slaPolicyId = args.slaPolicyId;
    if (args.isActive !== undefined) updates.isActive = args.isActive;
    if (args.sortOrder !== undefined) updates.sortOrder = args.sortOrder;

    const now = new Date();
    this.categoryVersions.set(categoryId, currentVersion + 1);
    const view: MaintenanceCategoryView = { ...existing, ...updates, updatedAt: now };
    this.categories.set(categoryId, view);
    this.audit(organizationId, categoryId, 'maintenance_category.updated', actor, updates);
    return { result: 'updated', schedule: view };
  }

  async deleteMaintenanceCategory(
    organizationId: string,
    categoryId: string,
  ): Promise<PmMutationResult> {
    const existing = this.categoryOwned(organizationId, categoryId);
    if (!existing) return { result: 'not_found' };
    const inUse = Array.from(this.schedules.values()).some(
      (s) => s.organizationId === organizationId && s.categoryId === categoryId,
    );
    if (inUse) return { result: 'version_conflict' };
    this.categories.delete(categoryId);
    this.categoryVersions.delete(categoryId);
    return { result: 'updated', schedule: existing };
  }

  async getSlaPolicy(organizationId: string, policyId: string): Promise<SlaPolicyView | null> {
    return this.policyOwned(organizationId, policyId);
  }

  async listSlaPolicies(args: {
    organizationId: string;
    isActive?: boolean | undefined;
    q?: string | undefined;
    limit: number;
    offset: number;
  }): Promise<{ items: SlaPolicyView[]; total: number }> {
    const { organizationId, isActive, q, limit, offset } = args;
    let items = Array.from(this.policies.values()).filter(
      (p) => p.organizationId === organizationId,
    );
    if (isActive !== undefined) items = items.filter((p) => p.isActive === isActive);
    if (q) {
      const pattern = q.toLowerCase();
      items = items.filter((p) => p.name.toLowerCase().includes(pattern));
    }
    const total = items.length;
    items = items.slice(offset, offset + limit);
    return { items, total };
  }

  async createSlaPolicy(
    args: Parameters<PreventiveMaintenanceStore['createSlaPolicy']>[0],
  ): Promise<PmMutationResult & { schedule: SlaPolicyView }> {
    const {
      organizationId,
      name,
      priority,
      categoryId,
      responseHours,
      resolutionHours,
      escalationHours,
      isActive,
      actor,
    } = args;
    const now = new Date();
    const id = crypto.randomUUID();
    this.policyVersions.set(id, 1);
    const view: SlaPolicyView = {
      id,
      organizationId,
      name,
      priority,
      categoryId,
      categoryName: null,
      responseHours,
      resolutionHours,
      escalationHours,
      isActive,
      createdAt: now,
      updatedAt: now,
    };
    this.policies.set(id, view);
    this.audit(organizationId, id, 'sla_policy.created', actor, { name });
    return { result: 'updated', schedule: { ...view } };
  }

  async updateSlaPolicy(
    args: Parameters<PreventiveMaintenanceStore['updateSlaPolicy']>[0],
  ): Promise<PmMutationResult> {
    const { organizationId, policyId, expectedVersion, actor } = args;
    const existing = this.policyOwned(organizationId, policyId);
    if (!existing) return { result: 'not_found' };
    const currentVersion = this.policyVersions.get(policyId) ?? 1;
    if (currentVersion !== expectedVersion) return { result: 'version_conflict' };

    const updates: Partial<SlaPolicyView> = {};
    if (args.name !== undefined) updates.name = args.name;
    if (args.priority !== undefined) updates.priority = args.priority;
    if (args.categoryId !== undefined) updates.categoryId = args.categoryId;
    if (args.responseHours !== undefined) updates.responseHours = args.responseHours;
    if (args.resolutionHours !== undefined) updates.resolutionHours = args.resolutionHours;
    if (args.escalationHours !== undefined) updates.escalationHours = args.escalationHours;
    if (args.isActive !== undefined) updates.isActive = args.isActive;

    const now = new Date();
    this.policyVersions.set(policyId, currentVersion + 1);
    const view: SlaPolicyView = { ...existing, ...updates, updatedAt: now };
    this.policies.set(policyId, view);
    this.audit(organizationId, policyId, 'sla_policy.updated', actor, updates);
    return { result: 'updated', schedule: view };
  }

  async deleteSlaPolicy(organizationId: string, policyId: string): Promise<PmMutationResult> {
    const existing = this.policyOwned(organizationId, policyId);
    if (!existing) return { result: 'not_found' };
    const inUse = Array.from(this.schedules.values()).some(
      (s) => s.organizationId === organizationId && s.slaPolicyId === policyId,
    );
    if (inUse) return { result: 'version_conflict' };
    this.policies.delete(policyId);
    this.policyVersions.delete(policyId);
    return { result: 'updated', schedule: existing };
  }
}
