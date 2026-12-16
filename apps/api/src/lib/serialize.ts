import type { AuditLogView, MembershipView, OrganizationView } from '../services/identity/store.js';
import type {
  MaintenanceRequestView,
  RequestActivityView,
  RequestCommentView,
} from '../services/requests/store.js';
import type {
  WorkOrderActivityView,
  WorkOrderCommentView,
  WorkOrderCompletionView,
  WorkOrderView,
} from '../services/work-orders/store.js';
import type { LocationView, LocationTreeNodeView } from '../services/locations/store.js';
import type { AssetView, AssetCategoryView } from '../services/assets/store.js';
import type {
  PreventiveMaintenanceView,
  SlaPolicyView,
  MaintenanceCategoryView,
} from '../services/preventive-maintenance/store.js';

export function organizationToJson(org: OrganizationView) {
  return {
    id: org.id,
    name: org.name,
    slug: org.slug,
    status: org.status,
    createdAt: org.createdAt.toISOString(),
    updatedAt: org.updatedAt.toISOString(),
  };
}

export function membershipToJson(m: MembershipView) {
  return {
    id: m.id,
    organizationId: m.organizationId,
    userId: m.userId,
    role: m.role,
    status: m.status,
    ...(m.email !== undefined ? { email: m.email } : {}),
    ...(m.name !== undefined ? { name: m.name } : {}),
    joinedAt: m.joinedAt ? m.joinedAt.toISOString() : null,
    createdAt: m.createdAt.toISOString(),
    updatedAt: m.updatedAt.toISOString(),
  };
}

export function auditLogToJson(a: AuditLogView) {
  return {
    id: a.id,
    organizationId: a.organizationId,
    actorUserId: a.actorUserId,
    action: a.action,
    entityType: a.entityType,
    entityId: a.entityId,
    metadata: a.metadata,
    createdAt: a.createdAt.toISOString(),
  };
}

export function maintenanceRequestToJson(r: MaintenanceRequestView) {
  return {
    id: r.id,
    organizationId: r.organizationId,
    number: r.number,
    title: r.title,
    description: r.description,
    category: r.category,
    priority: r.priority,
    status: r.status,
    version: r.version,
    requesterMembershipId: r.requesterMembershipId,
    assigneeMembershipId: r.assigneeMembershipId,
    workOrderId: r.workOrderId,
    requesterName: r.requesterName,
    assigneeName: r.assigneeName,
    completedAt: r.completedAt ? r.completedAt.toISOString() : null,
    verifiedAt: r.verifiedAt ? r.verifiedAt.toISOString() : null,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

export function requestCommentToJson(c: RequestCommentView) {
  return {
    id: c.id,
    organizationId: c.organizationId,
    requestId: c.requestId,
    authorMembershipId: c.authorMembershipId,
    authorName: c.authorName,
    visibility: c.visibility,
    body: c.body,
    createdAt: c.createdAt.toISOString(),
  };
}

export function requestActivityToJson(a: RequestActivityView) {
  return {
    id: a.id,
    action: a.action,
    actorMembershipId: a.actorMembershipId,
    actorName: a.actorName,
    metadata: a.metadata,
    createdAt: a.createdAt.toISOString(),
  };
}

export function workOrderToJson(w: WorkOrderView) {
  return {
    id: w.id,
    organizationId: w.organizationId,
    number: w.number,
    requestId: w.requestId,
    requestNumber: w.requestNumber,
    title: w.title,
    description: w.description,
    category: w.category,
    priority: w.priority,
    status: w.status,
    version: w.version,
    assigneeMembershipId: w.assigneeMembershipId,
    assigneeName: w.assigneeName,
    requesterMembershipId: w.requesterMembershipId,
    requesterName: w.requesterName,
    createdByMembershipId: w.createdByMembershipId,
    createdByName: w.createdByName,
    dueDate: w.dueDate ? w.dueDate.toISOString() : null,
    startedAt: w.startedAt ? w.startedAt.toISOString() : null,
    completionSubmittedAt: w.completionSubmittedAt ? w.completionSubmittedAt.toISOString() : null,
    completionSummary: w.completionSummary,
    verifiedAt: w.verifiedAt ? w.verifiedAt.toISOString() : null,
    closedAt: w.closedAt ? w.closedAt.toISOString() : null,
    createdAt: w.createdAt.toISOString(),
    updatedAt: w.updatedAt.toISOString(),
  };
}

export function workOrderCompletionToJson(c: WorkOrderCompletionView) {
  return {
    id: c.id,
    organizationId: c.organizationId,
    workOrderId: c.workOrderId,
    submittedByMembershipId: c.submittedByMembershipId,
    submittedByName: c.submittedByName,
    summary: c.summary,
    submittedAt: c.submittedAt.toISOString(),
    reviewedByMembershipId: c.reviewedByMembershipId,
    reviewedAt: c.reviewedAt ? c.reviewedAt.toISOString() : null,
    reviewOutcome: c.reviewOutcome,
    rejectionReason: c.rejectionReason,
  };
}

export function workOrderCommentToJson(c: WorkOrderCommentView) {
  return {
    id: c.id,
    organizationId: c.organizationId,
    workOrderId: c.workOrderId,
    authorMembershipId: c.authorMembershipId,
    authorName: c.authorName,
    visibility: c.visibility,
    body: c.body,
    createdAt: c.createdAt.toISOString(),
  };
}

export function workOrderActivityToJson(a: WorkOrderActivityView) {
  return {
    id: a.id,
    action: a.action,
    actorMembershipId: a.actorMembershipId,
    actorName: a.actorName,
    metadata: a.metadata,
    createdAt: a.createdAt.toISOString(),
  };
}

export function locationToJson(l: LocationView) {
  return {
    id: l.id,
    organizationId: l.organizationId,
    parentId: l.parentId,
    type: l.type,
    name: l.name,
    code: l.code,
    description: l.description,
    isActive: l.isActive,
    version: l.version,
    childCount: l.childCount,
    createdAt: l.createdAt.toISOString(),
    updatedAt: l.updatedAt.toISOString(),
  };
}

export function locationTreeNodeToJson(node: LocationTreeNodeView): LocationTreeNodeView {
  return {
    id: node.id,
    type: node.type,
    name: node.name,
    code: node.code,
    isActive: node.isActive,
    childCount: node.childCount,
    children: node.children.map(locationTreeNodeToJson),
  };
}

export function assetToJson(a: AssetView) {
  return {
    id: a.id,
    organizationId: a.organizationId,
    categoryId: a.categoryId,
    categoryName: a.categoryName,
    locationId: a.locationId,
    locationName: a.locationName,
    name: a.name,
    assetTag: a.assetTag,
    serialNumber: a.serialNumber,
    manufacturer: a.manufacturer,
    model: a.model,
    purchaseDate: a.purchaseDate ? a.purchaseDate.toISOString() : null,
    purchaseCost: a.purchaseCost,
    warrantyExpiresAt: a.warrantyExpiresAt ? a.warrantyExpiresAt.toISOString() : null,
    status: a.status,
    notes: a.notes,
    createdAt: a.createdAt.toISOString(),
    updatedAt: a.updatedAt.toISOString(),
  };
}

export function assetCategoryToJson(c: AssetCategoryView) {
  return {
    id: c.id,
    organizationId: c.organizationId,
    name: c.name,
    description: c.description,
    isActive: c.isActive,
    sortOrder: c.sortOrder,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
  };
}

export function preventiveMaintenanceToJson(p: PreventiveMaintenanceView) {
  return {
    id: p.id,
    organizationId: p.organizationId,
    assetId: p.assetId,
    assetTag: p.assetTag,
    assetName: p.assetName,
    name: p.name,
    cadence: p.cadence,
    intervalDays: p.intervalDays,
    nextDueAt: p.nextDueAt.toISOString(),
    lastGeneratedAt: p.lastGeneratedAt ? p.lastGeneratedAt.toISOString() : null,
    categoryId: p.categoryId,
    categoryName: p.categoryName,
    slaPolicyId: p.slaPolicyId,
    slaPolicyName: p.slaPolicyName,
    isActive: p.isActive,
    version: p.version,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
  };
}

export function maintenanceCategoryToJson(c: MaintenanceCategoryView) {
  return {
    id: c.id,
    organizationId: c.organizationId,
    name: c.name,
    description: c.description,
    defaultPriority: c.defaultPriority,
    slaPolicyId: c.slaPolicyId,
    isActive: c.isActive,
    sortOrder: c.sortOrder,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
  };
}

export function slaPolicyToJson(p: SlaPolicyView) {
  return {
    id: p.id,
    organizationId: p.organizationId,
    name: p.name,
    priority: p.priority,
    categoryId: p.categoryId,
    categoryName: p.categoryName,
    responseHours: p.responseHours,
    resolutionHours: p.resolutionHours,
    escalationHours: p.escalationHours,
    isActive: p.isActive,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
  };
}
