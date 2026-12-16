/**
 * Central route paths for the authenticated workspace (Phase 3).
 * Future-module routes render deliberate ComingSoon pages until their
 * phases ship — they are never fake CRUD.
 */
export const ROUTES = {
  overview: '/',
  organization: '/organization',
  requests: '/requests',
  requestNew: '/requests/new',
  requestDetail: '/requests/:requestId',
  workOrders: '/work-orders',
  technicians: '/technicians',
  assets: '/assets',
  preventiveMaintenance: '/preventive-maintenance',
  reports: '/reports',
} as const;

/** Concrete detail path for a persisted maintenance request. */
export function requestDetailPath(requestId: string): string {
  return `/requests/${requestId}`;
}
