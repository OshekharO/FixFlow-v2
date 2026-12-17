# Reports & analytics (Phase 8)

The reporting layer: server-side aggregates over work orders, requests,
costs, assets, preventive maintenance, and technician performance — plus
CSV export — behind module-scoped permissions. This document is the
Phase 8 contract; the code enforces it in
`apps/api/src/routes/analytics.ts` (all endpoints + export),
`apps/web/src/routes/reports/ReportsPage.tsx` (frontend),
`packages/shared/src/schemas/analytics.ts` (Zod contracts), and
`packages/db/src/schema/costs.ts` (cost entries table).

Design contract: analytics is **read-only aggregation**, never a write
path. All aggregates are computed server-side in SQL; the frontend never
touches raw rows or computes metrics. Tenant scoping is enforced
server-side via `tenantContext` (the `x-organization-id` header); the
browser never supplies or is trusted for org/actor/role values.

Phase 8.1 adds **cost recording at the work-order level**: a form on the
work-order detail page lets users with `maintenanceCostsManage` record
actual costs (category + amount + currency + optional description +
attachment reference). Entries are append-only: corrections insert a new
versioned row, never overwrite history. Cost entries are tenant-isolated
— a work order must belong to the caller's organization.

Out of scope for Phase 8 (later phases own them): drill-down detail
pages, scheduled email reports, predictive forecasting, anomaly
detection, custom report builder, per-user saved views, and payroll.
Labor, parts, materials, external service, and other categories are
supported at the work-order level; labor/payroll aggregation across
work orders is deferred to Phase 9+.

## New tables

Migration `0008_work_order_cost_entries.sql` adds `work_order_cost_entries`
with an append-only insert-only policy (no update/delete; changes require
a new entry). Columns: `id`, `work_order_id` (FK → `work_orders`),
`organization_id` (denormalized for tenant scoping), `category`
(`labor`|`parts`|`materials`|`external_service`|`other` via `cost_category_enum`),
`amount` (`numeric(12,2)`, non-negative), `currency` (text, default `USD`),
`description?`, `recorded_by_membership_id` (FK → `organization_memberships`, NOT NULL),
`recorded_at` (timestamp, default now), `attachment_reference?`,
`version` (integer, default 1), `created_at`, `updated_at`. A
`CHECK(amount >= 0)` constraint and indexes on `(organization_id,
work_order_id)`, `(organization_id, category)`, and `(organization_id,
recorded_at)` support the cost aggregate queries.

`work_orders` gains no new columns in Phase 8: cost entries are a child
table linked by `work_order_id`, so existing work-order rows need no
backfill and conversion logic is untouched.

## Permissions

Two new keys, seeded to `org_admin` and `facility_manager`:

- `maintenance_costs.view` — gate the costs section of `/reports` and the
  costs report endpoint (`GET /api/v1/analytics/reports/costs`).
- `maintenance_costs.manage` — gate cost entry creation on work-order
  detail pages (`POST /api/v1/work-orders/:workOrderId/costs`).
  Technicians do NOT have this permission.

Existing module view permissions gate their own sections/endpoints:
`requests.view`, `work_orders.view`, `assets.view`,
`preventive_maintenance.view`, `technicians.view`, `dashboard.view`.
No endpoint returns data the caller's membership cannot see; invisible
slices render as "Unavailable" or empty, never `0` or a partial count.

## API endpoints

All under `GET /api/v1/analytics/*` (plus one POST for export), behind
`requireAuth → tenantContext → requirePermission`, with Zod query
validation and standard error envelopes.

### GET /api/v1/analytics/overview

Organization-level snapshot: open/in-progress/on-hold/closed work order
counts, open/in-progress/closed request counts, PM due/overdue counts,
asset counts (total/active/maintenance/retired), and cost summary
(total spend, material/labor/external/other breakdown). `maintenance_costs.view`
is required for any non-null cost slice; otherwise `costSummary` is `null`.

### GET /api/v1/analytics/reports/requests

Request trends (daily created/completed/overdue timeseries over a
configurable `range`), status breakdown (donut-ready counts), priority
breakdown, category breakdown, and top requester organizations.

Query params: `range` (`7d`|`30d`|`90d`|`1y`, default `30d`),
`status?`, `priority?`, `category?`, `from?`, `to?`.

### GET /api/v1/analytics/reports/work-orders

Work order trends, status breakdown, priority breakdown, category
breakdown, completion rate, average time-to-complete (days), and
overdue count. Same query params as requests.

### GET /api/v1/analytics/reports/sla

SLA compliance: breached/escalated/at_risk/resolved/on_track counts,
average resolution time, and breach rate. Same query params plus
`slaState?`.

### GET /api/v1/analytics/reports/costs

Cost trend (daily spend timeseries), category breakdown, top cost
centers (work orders by spend), monthly totals, and grand total. Requires
`maintenance_costs.view` (`403` otherwise). Query params: `range`,
`category?`, `from?`, `to?`.

### GET /api/v1/analytics/reports/assets

Asset inventory: total/active/in_maintenance/retired counts, category
breakdown, location breakdown, and maintenance-due count. Requires
`assets.view`.

### GET /api/v1/analytics/reports/technician-performance

Per-technician: assigned/in-progress/completed counts, on-time rate,
average completion days, and workload. Requires `technicians.view`.

### POST /api/v1/analytics/export

Request a CSV export of any report. Body: `{ report: 'overview'|'requests'|'work_orders'|'sla'|'costs'|'assets'|'technician_performance', range?, ...filters }`. Returns `{ exportId }` plus a `Location` header pointing at `GET /api/v1/analytics/export/:exportId/download`. Costs report inside export requires `maintenance_costs.view`.

CSV escaping: fields containing commas, quotes, or newlines are double-quoted with internal quotes doubled; leading `=`, `+`, `-`, `@`, or tab characters are prefixed with a tab to prevent formula injection.

### POST /api/v1/work-orders/:workOrderId/costs (Phase 8.1)

Record an actual cost entry on a work order. Requires `maintenanceCostsManage` (`403` otherwise). Body validated by `createWorkOrderCostEntryRequestSchema`:

```ts
{
  category: 'labor' | 'parts' | 'materials' | 'external_service' | 'other';
  amount: string;            // decimal string, e.g. "150.00"
  currency?: string;         // default "USD"
  description?: string;
  attachmentReference?: string;
}
```

Tenant isolation: the work order must belong to the caller's organization (`organization_id` match); otherwise returns `404` (non-disclosing). On success, appends an insert-only row with `version = 1` and returns the created entry. Corrections insert a new versioned row; no updates or deletes.

### GET /api/v1/work-orders/:workOrderId/costs (Phase 8.1)

List all cost entries for a work order, newest first. Requires `maintenanceCostsView` (`403` otherwise). Same tenant isolation as POST — foreign work orders return `404`. Returns an array of `{ id, workOrderId, category, amount, currency, description?, attachmentReference?, recordedByMembershipId, recordedAt, version }`.

## Time bucketing

Timeseries endpoints bucket into equal-width daily points across the
requested range, filling missing days with zero (not null). Bucket width
is derived from `range`: `7d`→1 day, `30d`→1 day, `90d`→1 day, `1y`→1
day (all daily; the range controls the window, not the granularity).
`createdAtRangeFilter` builds the inclusive `from`/exclusive `to` window
from `from`/`to` params when present, otherwise from `range` anchored to
`max(created_at)` in the caller's organization.

## Mock data contract (tests)

Tests use PGlite with in-memory fixtures. `timeseriesPointSchema` requires
`value: z.number().int().nonnegative()` — mock timeseries values must be
integers. `trendPointSchema` / `dailyPointSchema` allow decimals.
Cost-entry mock amounts use integer cents.

## Verification

- `tsc --noEmit`: 0 errors on `apps/api` and `apps/web`
- `prettier --check`: all project files pass
- `eslint`: all changed files pass
- `vitest` API: 191/191 pass (incl. 8 analytics + 6 PGlite cost calculation tests)
- `vitest` web: 53/53 pass (incl. 9 ReportsPage tests)
- `wrangler deploy --dry-run`: API Worker bundle OK
- `vite build`: web production build OK
- `npm audit`: 4 pre-existing moderate `esbuild` (dev-only `drizzle-kit`
  chain), unchanged; no new findings
- Migrations `0002`→`0008` generated and PGlite-tested locally; not yet
  applied to live Neon (sandbox DNS blocks live verification)

## Blocked (environment, not code)

Live migration application and real-Neon verification of `0008` remain
blocked by sandbox DNS (`ENOTFOUND` for Neon hosts). PGlite proves the
embedded-PostgreSQL behavior; apply `0002`→`0008` from a DNS-capable
environment and record live evidence before deploy.
