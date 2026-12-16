import type {
  MaintenanceRequestView,
  RequestActor,
  RequestActivityView,
  RequestCommentView,
  RequestCounts,
  RequestMutationResult,
  RequestsStore,
} from './store.js';

/**
 * In-process RequestsStore for tests and local spikes ONLY (mirrors
 * MemoryIdentityStore). Production wiring never selects this store:
 * without DATABASE_URL the API fails closed instead of faking data.
 * Mutations are check-then-write with no awaits in between, atomic
 * within a single JS isolate (ADR-0015 semantics).
 */
export class MemoryRequestsStore implements RequestsStore {
  readonly requests = new Map<string, MaintenanceRequestView>();
  readonly comments = new Map<string, RequestCommentView>();
  readonly audits: Array<RequestActivityView & { organizationId: string; requestId: string }> = [];
  readonly counters = new Map<string, number>();

  private audit(
    organizationId: string,
    requestId: string,
    action: string,
    actor: RequestActor,
    metadata: Record<string, unknown>,
  ): void {
    this.audits.push({
      id: crypto.randomUUID(),
      organizationId,
      requestId,
      action,
      actorMembershipId: actor.membershipId,
      actorName: actor.name,
      metadata,
      createdAt: new Date(),
    });
  }

  private owned(organizationId: string, requestId: string): MaintenanceRequestView | null {
    const req = this.requests.get(requestId);
    return req && req.organizationId === organizationId ? req : null;
  }

  async createRequest(args: Parameters<RequestsStore['createRequest']>[0]) {
    const now = new Date();
    const sequence = (this.counters.get(args.organizationId) ?? 0) + 1;
    this.counters.set(args.organizationId, sequence);
    const view: MaintenanceRequestView = {
      id: args.id,
      organizationId: args.organizationId,
      number: `REQ-${String(sequence).padStart(6, '0')}`,
      title: args.title,
      description: args.description,
      category: args.category,
      priority: args.priority,
      status: 'submitted',
      version: 1,
      requesterMembershipId: args.requesterMembershipId,
      assigneeMembershipId: null,
      workOrderId: null,
      requesterName: args.requesterName,
      assigneeName: null,
      completedAt: null,
      verifiedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    this.requests.set(view.id, view);
    this.audit(args.organizationId, view.id, 'request.created', args.actor, {
      priority: args.priority,
      category: args.category,
    });
    return { ...view };
  }

  async getRequest(organizationId: string, requestId: string) {
    const req = this.owned(organizationId, requestId);
    return req ? { ...req } : null;
  }

  async listRequests(args: Parameters<RequestsStore['listRequests']>[0]) {
    if (!args.scope.orgWide && !args.scope.membershipId) return { items: [], total: 0 };
    const mid = args.scope.membershipId;
    const q = args.filters.q?.toLowerCase();
    const filtered = [...this.requests.values()].filter((r) => {
      if (r.organizationId !== args.organizationId) return false;
      if (
        !args.scope.orgWide &&
        r.requesterMembershipId !== mid &&
        r.assigneeMembershipId !== mid
      ) {
        return false;
      }
      if (args.filters.status && r.status !== args.filters.status) return false;
      if (args.filters.priority && r.priority !== args.filters.priority) return false;
      if (args.filters.category && r.category !== args.filters.category) return false;
      if (
        q &&
        !r.title.toLowerCase().includes(q) &&
        !r.number.toLowerCase().includes(q) &&
        !r.description.toLowerCase().includes(q)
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
      items: filtered.slice(args.offset, args.offset + args.limit).map((r) => ({ ...r })),
      total: filtered.length,
    };
  }

  async updateRequest(
    args: Parameters<RequestsStore['updateRequest']>[0],
  ): Promise<RequestMutationResult> {
    const req = this.owned(args.organizationId, args.requestId);
    if (!req) return { result: 'not_found' };
    if (req.version !== args.expectedVersion) return { result: 'version_conflict' };
    const fromPriority = req.priority;
    if (args.patch.title !== undefined) req.title = args.patch.title;
    if (args.patch.description !== undefined) req.description = args.patch.description;
    if (args.patch.category !== undefined) req.category = args.patch.category;
    if (args.patch.priority !== undefined) req.priority = args.patch.priority;
    req.version += 1;
    req.updatedAt = new Date();
    this.audit(
      args.organizationId,
      req.id,
      args.patch.priority !== undefined && args.patch.priority !== fromPriority
        ? 'request.priority_changed'
        : 'request.updated',
      args.actor,
      {
        changedFields: args.changedFields,
        fromPriority,
        toPriority: req.priority,
      },
    );
    return { result: 'updated', request: { ...req } };
  }

  async applyTransition(
    args: Parameters<RequestsStore['applyTransition']>[0],
  ): Promise<RequestMutationResult> {
    const req = this.owned(args.organizationId, args.requestId);
    if (!req) return { result: 'not_found' };
    if (req.version !== args.expectedVersion || req.status !== args.fromStatus) {
      return { result: 'version_conflict' };
    }
    req.status = args.toStatus;
    req.version += 1;
    req.updatedAt = new Date();
    if (args.toStatus === 'completed_pending_verification') req.completedAt = new Date();
    if (args.action === 'reject_verification') req.completedAt = null;
    if (args.toStatus === 'verified_closed') req.verifiedAt = new Date();
    this.audit(args.organizationId, req.id, 'request.status_changed', args.actor, {
      action: args.action,
      fromStatus: args.fromStatus,
      toStatus: args.toStatus,
      ...(args.reason !== undefined ? { reason: args.reason } : {}),
    });
    return { result: 'updated', request: { ...req } };
  }

  async assignRequest(
    args: Parameters<RequestsStore['assignRequest']>[0],
  ): Promise<RequestMutationResult> {
    const req = this.owned(args.organizationId, args.requestId);
    if (!req) return { result: 'not_found' };
    if (req.version !== args.expectedVersion) return { result: 'version_conflict' };
    req.assigneeMembershipId = args.assigneeMembershipId;
    req.assigneeName = args.assigneeMembershipId ? args.assigneeName : null;
    req.version += 1;
    req.updatedAt = new Date();
    this.audit(
      args.organizationId,
      req.id,
      args.assigneeMembershipId ? 'request.assigned' : 'request.assignee_removed',
      args.actor,
      { assigneeMembershipId: args.assigneeMembershipId },
    );
    return { result: 'updated', request: { ...req } };
  }

  async createComment(args: Parameters<RequestsStore['createComment']>[0]) {
    const view: RequestCommentView = {
      id: args.id,
      organizationId: args.organizationId,
      requestId: args.requestId,
      authorMembershipId: args.authorMembershipId,
      authorName: args.actor.name,
      visibility: args.visibility,
      body: args.body,
      createdAt: new Date(),
    };
    this.comments.set(view.id, view);
    this.audit(args.organizationId, args.requestId, 'request.comment_added', args.actor, {
      commentId: view.id,
      visibility: view.visibility,
    });
    return { ...view };
  }

  async listComments(
    organizationId: string,
    requestId: string,
    viewer: { includeInternal: boolean; membershipId: string | null },
  ) {
    return [...this.comments.values()]
      .filter((c) => {
        if (c.organizationId !== organizationId || c.requestId !== requestId) return false;
        if (viewer.includeInternal) return true;
        return c.visibility === 'public' || c.authorMembershipId === viewer.membershipId;
      })
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id))
      .map((c) => ({ ...c }));
  }

  async listActivity(organizationId: string, requestId: string) {
    return this.audits
      .filter((a) => a.organizationId === organizationId && a.requestId === requestId)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id))
      .slice(0, 200)
      .map(({ organizationId: _org, requestId: _req, ...entry }) => entry);
  }

  async countRequests(
    organizationId: string,
    scope: { orgWide: boolean; membershipId: string | null },
  ): Promise<RequestCounts> {
    const counts: RequestCounts = { open: 0, awaitingReview: 0, inProgress: 0, resolved: 0 };
    if (!scope.orgWide && !scope.membershipId) return counts;
    for (const r of this.requests.values()) {
      if (r.organizationId !== organizationId) continue;
      if (
        !scope.orgWide &&
        r.requesterMembershipId !== scope.membershipId &&
        r.assigneeMembershipId !== scope.membershipId
      ) {
        continue;
      }
      if (['submitted', 'under_review', 'approved', 'work_order_created'].includes(r.status)) {
        counts.open += 1;
      }
      if (r.status === 'under_review') counts.awaitingReview += 1;
      if (r.status === 'in_progress') counts.inProgress += 1;
      if (r.status === 'completed_pending_verification' || r.status === 'verified_closed') {
        counts.resolved += 1;
      }
    }
    return counts;
  }
}
