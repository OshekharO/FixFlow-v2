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

Out of scope for Phase 8 (later phases own them): drill-down detail
pages, scheduled email reports, predictive forecasting, anomaly
detection, custom report builder, per-user saved views, and any
write/mutation endpoint. Costs record category+amount at the work-order
level only — labor, materials, scheduling, and payroll are deferred.

## New tables

Migration `0008_work_order_cost_entries.sql` adds `work_order_cost_entries`
with an append-only insert-only policy (no update/delete; changes require
a new entry). Columns: `id`, `work_order_id` (FK → `work_orders`),
`organization_id` (denormalized for tenant scoping), `category`
(`materials`|`labor`|`external_service`|`other` via `cost_category_enum`),
`amount_cents` (integer, non-negative), `description?`, `created_at`,
`created_by_membership_id?`. A `CHECK(amount_cents >= 0)` constraint and
indexes on `(organization_id)` and `(work_order_id)` support the cost
aggregate queries.

`work_orders` gains no new columns in Phase 8: cost entries are a child
table linked by `work_order_id`, so existing work-order rows need no
backfill and conversion logic is untouched.

## Permissions

Two new keys, seeded to `org_admin` and `facility_manager`:

- `maintenance_costs.view` — gate the costs section of `/reports` and the
  costs report endpoint (`GET /api/v1/analytics/reports/costs`).
- `maintenance_costs.manage` — gate cost entry creation (a future endpoint
  not part of Phase 8; reserved here so Phase 9+ can reuse it).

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
- `vitest` API: 185/185 pass (incl. 8 new analytics tests)
- `vitest` web: 53/53 pass (incl. 9 new ReportsPage tests)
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
