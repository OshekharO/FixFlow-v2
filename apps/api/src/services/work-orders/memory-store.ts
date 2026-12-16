import type { MemoryRequestsStore } from '../requests/memory-store.js';
import type {
  ConvertRequestResult,
  TechnicianWorkload,
  WorkOrderActivityView,
  WorkOrderCommentView,
  WorkOrderCompletionView,
  WorkOrderCounts,
  WorkOrderMutationResult,
  WorkOrderView,
  WorkOrdersStore,
} from './store.js';

/**
 * In-process WorkOrdersStore for tests and the smoke harness ONLY
 * (mirrors MemoryRequestsStore). Conversion mutates the linked
 * MemoryRequestsStore synchronously (no awaits between check and
 * write), so exactly one concurrent conversion wins within the isolate.
 */
export class MemoryWorkOrdersStore implements WorkOrdersStore {
  readonly workOrders = new Map<string, WorkOrderView>();
  readonly completions = new Map<string, WorkOrderCompletionView>();
  readonly comments = new Map<string, WorkOrderCommentView>();
  readonly audits: Array<WorkOrderActivityView & { organizationId: string; workOrderId: string }> =
    [];
  readonly counters = new Map<string, number>();

  constructor(private readonly requestsStore: MemoryRequestsStore) {}

  private audit(
    organizationId: string,
    workOrderId: string,
    action: string,
    actor: { membershipId: string | null; name: string | null },
    metadata: Record<string, unknown>,
  ): void {
    this.audits.push({
      id: crypto.randomUUID(),
      organizationId,
      workOrderId,
      action,
      actorMembershipId: actor.membershipId,
      actorName: actor.name,
      metadata,
      createdAt: new Date(),
    });
  }

  private owned(organizationId: string, workOrderId: string): WorkOrderView | null {
    const wo = this.workOrders.get(workOrderId);
    return wo && wo.organizationId === organizationId ? wo : null;
  }

  private byRequestId(organizationId: string, requestId: string): WorkOrderView | null {
    for (const wo of this.workOrders.values()) {
      if (wo.organizationId === organizationId && wo.requestId === requestId) return wo;
    }
    return null;
  }

  async convertRequest(
    args: Parameters<WorkOrdersStore['convertRequest']>[0],
  ): Promise<ConvertRequestResult> {
    const request = this.requestsStore.requests.get(args.requestId);
    if (!request || request.organizationId !== args.organizationId) {
      return { result: 'not_found' };
    }
    const existing = this.byRequestId(args.organizationId, args.requestId);
    if (existing) return { result: 'already_converted', workOrder: { ...existing } };
    if (request.status !== 'approved') return { result: 'ineligible' };
    if (request.version !== args.expectedVersion) return { result: 'version_conflict' };
    const sequence = (this.counters.get(args.organizationId) ?? 0) + 1;
    this.counters.set(args.organizationId, sequence);
    const now = new Date();
    const view: WorkOrderView = {
      id: args.workOrderId,
      organizationId: args.organizationId,
      number: `WO-${String(sequence).padStart(6, '0')}`,
      requestId: args.requestId,
      requestNumber: args.requestSnapshot.number,
      title: args.requestSnapshot.title,
      description: args.instructions ?? args.requestSnapshot.description,
      category: args.requestSnapshot.category,
      priority: args.requestSnapshot.priority,
      status: 'open',
      version: 1,
      assigneeMembershipId: null,
      assigneeName: null,
      requesterMembershipId: args.requestSnapshot.requesterMembershipId,
      requesterName: request.requesterName,
      createdByMembershipId: args.actor.membershipId ?? '',
      createdByName: args.actor.name,
      dueDate: args.dueDateIso ? new Date(args.dueDateIso) : null,
      startedAt: null,
      completionSubmittedAt: null,
      completionSummary: null,
      verifiedAt: null,
      closedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    this.workOrders.set(view.id, view);
    request.status = 'work_order_created';
    request.version += 1;
    request.updatedAt = now;
    request.workOrderId = view.id;
    this.requestsStore.audits.push({
      id: crypto.randomUUID(),
      organizationId: args.organizationId,
      requestId: request.id,
      action: 'request.converted',
      actorMembershipId: args.actor.membershipId,
      actorName: args.actor.name,
      metadata: {
        workOrderId: view.id,
        workOrderNumber: view.number,
        fromStatus: 'approved',
        toStatus: 'work_order_created',
      },
      createdAt: now,
    });
    this.audit(args.organizationId, view.id, 'work_order.created', args.actor, {
      requestId: request.id,
      requestNumber: request.number,
    });
    return { result: 'converted', workOrder: { ...view } };
  }

  async getWorkOrder(organizationId: string, workOrderId: string) {
    const wo = this.owned(organizationId, workOrderId);
    return wo ? { ...wo } : null;
  }

  async getWorkOrderByRequestId(organizationId: string, requestId: string) {
    const wo = this.byRequestId(organizationId, requestId);
    return wo ? { ...wo } : null;
  }

  async listWorkOrders(args: Parameters<WorkOrdersStore['listWorkOrders']>[0]) {
    if (!args.scope.orgWide && !args.scope.membershipId) return { items: [], total: 0 };
    const mid = args.scope.membershipId;
    const q = args.filters.q?.toLowerCase();
    const filtered = [...this.workOrders.values()].filter((w) => {
      if (w.organizationId !== args.organizationId) return false;
      if (
        !args.scope.orgWide &&
        w.requesterMembershipId !== mid &&
        w.assigneeMembershipId !== mid
      ) {
        return false;
      }
      if (args.filters.status && w.status !== args.filters.status) return false;
      if (args.filters.priority && w.priority !== args.filters.priority) return false;
      if (args.filters.category && w.category !== args.filters.category) return false;
      if (
        args.filters.assigneeMembershipId &&
        w.assigneeMembershipId !== args.filters.assigneeMembershipId
      ) {
        return false;
      }
      if (
        args.filters.requesterMembershipId &&
        w.requesterMembershipId !== args.filters.requesterMembershipId
      ) {
        return false;
      }
      if (
        args.filters.mineMembershipId &&
        w.assigneeMembershipId !== args.filters.mineMembershipId
      ) {
        return false;
      }
      if (args.filters.scope === 'unassigned') {
        if (w.assigneeMembershipId !== null) return false;
        if (!['open', 'assigned', 'in_progress', 'on_hold'].includes(w.status)) return false;
      }
      if (args.filters.scope === 'pending_verification') {
        if (w.status !== 'completed_pending_verification') return false;
      }
      if (
        q &&
        !w.title.toLowerCase().includes(q) &&
        !w.number.toLowerCase().includes(q) &&
        !w.requestNumber.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
    filtered.sort((a, b) => {
      const byDate = b.createdAt.getTime() - a.createdAt.getTime();
      return byDate !== 0 ? byDate : b.id.localeCompare(a.id);
    });
    return {
      items: filtered.slice(args.offset, args.offset + args.limit).map((w) => ({ ...w })),
      total: filtered.length,
    };
  }

  async applyTransition(
    args: Parameters<WorkOrdersStore['applyTransition']>[0],
  ): Promise<WorkOrderMutationResult> {
    const wo = this.owned(args.organizationId, args.workOrderId);
    if (!wo) return { result: 'not_found' };
    if (wo.version !== args.expectedVersion || wo.status !== args.fromStatus) {
      return { result: 'version_conflict' };
    }
    wo.status = args.toStatus;
    wo.version += 1;
    wo.updatedAt = new Date();
    if (args.action === 'start_work' && wo.startedAt === null) wo.startedAt = new Date();
    if (args.toStatus === 'verified_closed') {
      wo.verifiedAt = new Date();
      wo.closedAt = wo.verifiedAt;
    }
    this.audit(args.organizationId, wo.id, 'work_order.status_changed', args.actor, {
      action: args.action,
      fromStatus: args.fromStatus,
      toStatus: args.toStatus,
      ...(args.reason !== undefined ? { reason: args.reason } : {}),
    });
    return { result: 'updated', workOrder: { ...wo } };
  }

  async assignWorkOrder(
    args: Parameters<WorkOrdersStore['assignWorkOrder']>[0],
  ): Promise<WorkOrderMutationResult> {
    const wo = this.owned(args.organizationId, args.workOrderId);
    if (!wo) return { result: 'not_found' };
    if (wo.version !== args.expectedVersion || (wo.status !== 'open' && wo.status !== 'assigned')) {
      return { result: 'version_conflict' };
    }
    const previousAssigneeMembershipId = wo.assigneeMembershipId;
    wo.assigneeMembershipId = args.assigneeMembershipId;
    wo.assigneeName = args.assigneeMembershipId ? args.assigneeName : null;
    wo.status = args.assigneeMembershipId ? 'assigned' : 'open';
    wo.version += 1;
    wo.updatedAt = new Date();
    this.audit(
      args.organizationId,
      wo.id,
      args.assigneeMembershipId ? 'work_order.assigned' : 'work_order.assignee_removed',
      args.actor,
      { previousAssigneeMembershipId, assigneeMembershipId: args.assigneeMembershipId },
    );
    return { result: 'updated', workOrder: { ...wo } };
  }

  async submitCompletion(
    args: Parameters<WorkOrdersStore['submitCompletion']>[0],
  ): Promise<WorkOrderMutationResult> {
    const wo = this.owned(args.organizationId, args.workOrderId);
    if (!wo) return { result: 'not_found' };
    if (wo.version !== args.expectedVersion || wo.status !== 'in_progress') {
      return { result: 'version_conflict' };
    }
    const now = new Date();
    const completion: WorkOrderCompletionView = {
      id: args.completionId,
      organizationId: args.organizationId,
      workOrderId: wo.id,
      submittedByMembershipId: args.actor.membershipId ?? '',
      submittedByName: args.actor.name,
      summary: args.summary,
      submittedAt: now,
      reviewedByMembershipId: null,
      reviewedAt: null,
      reviewOutcome: null,
      rejectionReason: null,
    };
    this.completions.set(completion.id, completion);
    wo.status = 'completed_pending_verification';
    wo.completionSubmittedAt = now;
    wo.completionSummary = args.summary;
    wo.version += 1;
    wo.updatedAt = now;
    this.audit(args.organizationId, wo.id, 'work_order.completion_submitted', args.actor, {
      completionId: completion.id,
    });
    return { result: 'updated', workOrder: { ...wo } };
  }

  async reviewCompletion(
    args: Parameters<WorkOrdersStore['reviewCompletion']>[0],
  ): Promise<WorkOrderMutationResult> {
    const wo = this.owned(args.organizationId, args.workOrderId);
    if (!wo) return { result: 'not_found' };
    if (wo.version !== args.expectedVersion || wo.status !== 'completed_pending_verification') {
      return { result: 'version_conflict' };
    }
    const pending = [...this.completions.values()]
      .filter(
        (c) =>
          c.organizationId === args.organizationId &&
          c.workOrderId === wo.id &&
          c.reviewOutcome === null,
      )
      .sort(
        (a, b) => b.submittedAt.getTime() - a.submittedAt.getTime() || b.id.localeCompare(a.id),
      )[0];
    const now = new Date();
    if (pending) {
      pending.reviewOutcome = args.outcome;
      pending.reviewedByMembershipId = args.actor.membershipId;
      pending.reviewedAt = now;
      pending.rejectionReason = args.outcome === 'rejected' ? (args.reason ?? null) : null;
    }
    if (args.outcome === 'verified') {
      wo.status = 'verified_closed';
      wo.verifiedAt = now;
      wo.closedAt = now;
    } else {
      wo.status = 'in_progress';
    }
    wo.version += 1;
    wo.updatedAt = now;
    this.audit(
      args.organizationId,
      wo.id,
      args.outcome === 'verified'
        ? 'work_order.completion_verified'
        : 'work_order.completion_rejected',
      args.actor,
      {
        completionId: pending?.id ?? null,
        ...(args.reason !== undefined ? { reason: args.reason } : {}),
      },
    );
    return { result: 'updated', workOrder: { ...wo } };
  }

  async listCompletions(organizationId: string, workOrderId: string) {
    return [...this.completions.values()]
      .filter((c) => c.organizationId === organizationId && c.workOrderId === workOrderId)
      .sort((a, b) => b.submittedAt.getTime() - a.submittedAt.getTime() || b.id.localeCompare(a.id))
      .map((c) => ({ ...c }));
  }

  async createComment(args: Parameters<WorkOrdersStore['createComment']>[0]) {
    const view: WorkOrderCommentView = {
      id: args.id,
      organizationId: args.organizationId,
      workOrderId: args.workOrderId,
      authorMembershipId: args.authorMembershipId,
      authorName: args.actor.name,
      visibility: args.visibility,
      body: args.body,
      createdAt: new Date(),
    };
    this.comments.set(view.id, view);
    this.audit(args.organizationId, args.workOrderId, 'work_order.comment_added', args.actor, {
      commentId: view.id,
      visibility: view.visibility,
    });
    return { ...view };
  }

  async listComments(
    organizationId: string,
    workOrderId: string,
    viewer: { includeInternal: boolean; membershipId: string | null },
  ) {
    return [...this.comments.values()]
      .filter((c) => {
        if (c.organizationId !== organizationId || c.workOrderId !== workOrderId) return false;
        if (viewer.includeInternal) return true;
        return c.visibility === 'public' || c.authorMembershipId === viewer.membershipId;
      })
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id))
      .map((c) => ({ ...c }));
  }

  async listActivity(organizationId: string, workOrderId: string) {
    return this.audits
      .filter((a) => a.organizationId === organizationId && a.workOrderId === workOrderId)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id))
      .slice(0, 200)
      .map(({ organizationId: _org, workOrderId: _wo, ...entry }) => entry);
  }

  async countWorkOrders(
    organizationId: string,
    scope: { orgWide: boolean; membershipId: string | null },
  ): Promise<WorkOrderCounts> {
    const counts: WorkOrderCounts = {
      open: 0,
      inProgress: 0,
      onHold: 0,
      pendingVerification: 0,
      unassigned: 0,
      mine: 0,
    };
    if (!scope.orgWide && !scope.membershipId) return counts;
    for (const w of this.workOrders.values()) {
      if (w.organizationId !== organizationId) continue;
      if (
        !scope.orgWide &&
        w.requesterMembershipId !== scope.membershipId &&
        w.assigneeMembershipId !== scope.membershipId
      ) {
        continue;
      }
      if (w.status === 'open' || w.status === 'assigned') counts.open += 1;
      if (w.status === 'in_progress') counts.inProgress += 1;
      if (w.status === 'on_hold') counts.onHold += 1;
      if (w.status === 'completed_pending_verification') counts.pendingVerification += 1;
      if (
        w.assigneeMembershipId === null &&
        ['open', 'assigned', 'in_progress', 'on_hold'].includes(w.status)
      ) {
        counts.unassigned += 1;
      }
      if (
        scope.membershipId &&
        w.assigneeMembershipId === scope.membershipId &&
        ['assigned', 'in_progress', 'on_hold'].includes(w.status)
      ) {
        counts.mine += 1;
      }
    }
    return counts;
  }

  async listTechnicianWorkload(organizationId: string): Promise<TechnicianWorkload[]> {
    const byTech = new Map<string, TechnicianWorkload>();
    for (const w of this.workOrders.values()) {
      if (w.organizationId !== organizationId || !w.assigneeMembershipId) continue;
      if (!['assigned', 'in_progress', 'on_hold'].includes(w.status)) continue;
      const entry = byTech.get(w.assigneeMembershipId) ?? {
        membershipId: w.assigneeMembershipId,
        activeWorkOrders: 0,
        inProgressWorkOrders: 0,
      };
      entry.activeWorkOrders += 1;
      if (w.status === 'in_progress' || w.status === 'on_hold') entry.inProgressWorkOrders += 1;
      byTech.set(w.assigneeMembershipId, entry);
    }
    return [...byTech.values()];
  }
}
