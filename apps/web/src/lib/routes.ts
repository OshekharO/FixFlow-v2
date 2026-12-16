/**
 * Central route paths for the authenticated workspace (Phase 3).
 * Future-module routes render deliberate ComingSoon pages until their
 * phases ship — they are never fake CRUD.
 */
export const ROUTES = {
  overview: '/',
  organization: '/organization',
  requests: '/requests',
  workOrders: '/work-orders',
  technicians: '/technicians',
  assets: '/assets',
  preventiveMaintenance: '/preventive-maintenance',
  reports: '/reports',
} as const;
