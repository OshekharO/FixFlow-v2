# Changelog

Format: newest first. Phase-level entries; commit-level detail lives in git history.

## Phase 6 — Location Management, Asset Management, Preventive Maintenance (2026-12-16)

- Design: `docs/PHASE_6_DOMAIN_DESIGN.md`. Six new tables per `docs/DATABASE_DESIGN.md` §8–12, §24: `locations` (self-referencing tree per org, `type` enum organization/building/floor/department/room/area), `asset_categories` + `assets` (asset_tag unique per org, status active→out_of_service→retired terminal), `maintenance_categories`, `sla_policies`, `maintenance_schedules` (cadence weekly/monthly/quarterly/yearly/custom_days, version-guarded).
- Shared: Zod contracts in `packages/shared/src/schemas/{enums,locations,assets,preventive-maintenance}.ts` + lifecycle rules in `preventive-maintenance-lifecycle.ts`; `LocationTreeNodeShape` recursive via `z.lazy()`; all mutations carry `expectedVersion`; optional nullable fields use `| undefined` per strict TS (`exactOptionalPropertyTypes`).
- DB: Drizzle schema in `packages/db/src/schema/{locations,assets,preventive-maintenance}.ts`; migration `0004_locations_assets_preventive_maintenance.sql` (generated, PGlite-tested, **not yet applied live**); `requests.ts` gains nullable `location_id`/`asset_id` FKs; `boolean` used instead of `pgBoolean` for `is_active`; partial unique indexes on `(org, code)`/`(org, asset_tag)` in migration SQL.
- API: Hono routes at `/api/v1/locations`, `/api/v1/assets`, `/api/v1/preventive-maintenance` with `GET`/`POST`/`PATCH`/`DELETE` + tree endpoint for locations + category + SLA policy sub-resources; Drizzle store implementations + in-memory memory stores for tests; single-statement atomic CTE writes (ADR-0015), version-guarded updates (409), non-disclosing 404s, soft-delete on `DELETE`.
- Frontend: `/locations` (type filter, search, pagination, tree/list toggle), `/assets` (status filter, search, pagination), `/preventive-maintenance` (tabs: schedules/categories/SLA policies; cadence filter, search, pagination); `ComingSoonPage` retained only for `/reports`; navigation sections unchanged (Workspace/Maintenance/Operations).
- Permissions: `locations.manage` (org_admin, facility_manager), `assets.manage` (org_admin, facility_manager), `assets.view` (all roles), `schedules.manage` (org_admin, facility_manager); matrix updated in `docs/ROLE_PERMISSIONS.md`.
- Tests: shared 33 new schema tests (locations/assets/PM contracts + enums), db 8 new schema column tests, API 51 new memory-store tests (locations 14, assets 21, PM 16), web 8 new page jsdom tests; root total across all phases; typecheck/lint/format/builds clean; audit unchanged (4 accepted moderate dev-only `esbuild` entries, no new findings).
- ~ Playwright viewports: pre-existing assertion limitation unchanged (see Phase 5 entry); Phase 6 pages covered by jsdom tests.
- ~ Browser 18-step Phase 6 integration scenario: not yet executed against live dev servers (sandbox cannot reach Neon-backed smoke Worker); covered locally by PGlite store atomicity + route security tests.

## Phase 5 — Work orders + technicians module (2026-12-16)

- Design: `docs/WORK_ORDERS.md` + ADR-0018. Conversion-only work orders:
  approved request → `POST /api/v1/requests/:requestId/work-order`
  (exactly once, idempotent retry returns `200` existing `WO-000001`)
  → lifecycle `open → assigned → in_progress → on_hold →
completed_pending_verification → verified_closed` (terminal states never
  reopen; `cancelled` terminal) → assignment → completion (append-only
  evidence) → manager verification (separation of duties: assignee cannot
  verify own completion, even with `work_orders.verify`) → rejection with
  reason returns to `in_progress` → resubmission. `WO-`+6-digit numbering
  via `organization_work_order_counters` (no `MAX(id)+1`). Atomic
  conversion + dual audit rows (`request.converted` + `work_order.created`)
  via single-statement CTE (ADR-0015); `UNIQUE(organization_id,
request_id)` and `UNIQUE(organization_id, number)`; version-guarded
  writes; non-disclosing 404s.
- Shared: `workOrderStatusValues` (7 statuses); new permission
  `work_orders.cancel` (`org_admin` + `facility_manager`); pure lifecycle
  rules + visibility/separation-of-duties predicates in
  `work-order-lifecycle.ts`; Zod contracts for work order / completion /
  comment / activity / technician directory; dashboard `workOrderCounts`
  slice (`null` without `work_orders.view`); request contract gains
  nullable `workOrderId`.
- DB: migration `0003` (generated, PGlite-tested, **not yet applied
  live**) adds `work_orders`, `work_order_completions`,
  `work_order_comments`, `organization_work_order_counters` (16 tables
  total) plus `work_order_id` on `maintenance_requests`; request history
  preserved after conversion.
- API: `GET /api/v1/work-orders` (list + status/priority/assignee/
  requester/category/search filters + server pagination + counts), `GET
/api/v1/work-orders/:id`, conversion endpoint, `POST /api/v1/work-
orders/:id/assignment` (`422` target validation / `409` status lock),
  `POST /api/v1/work-orders/:id/transitions` (execution walk +
  `reviewCompletion` for verify/reject), `POST/GET /api/v1/work-
orders/:id/completion` (summary never in audit metadata), `GET/POST
/api/v1/work-orders/:id/comments` (internal-note filtering), `GET
/api/v1/work-orders/:id/activity`, `GET /api/v1/technicians` (derived
  from role=`technician` memberships + live workload counts; `403`
  without `technicians.view`). Every endpoint: auth + server tenant
  context + membership + permission + Zod + envelopes + audit +
  predictable errors; never trusts browser actor/org/role/permission
  values.
- Frontend: Work Orders list (search/status/priority/queue filters
  incl. `mine`/`unassigned`/`pending_verification`), Work Order detail
  (matrix-derived actions with destructive confirmation, assignment panel
  with assignable-roles filter, completion form gated to assignee-or-
  assign-holder, completions list with Verified/Rejected/Awaiting review,
  comments with internal-visibility select, audit-backed activity
  timeline); conversion form on request detail page (`approved` +
  `workOrdersConvert`) navigating to the new work order; linked work
  order card/link when `workOrderId` is set; dashboard work-order count
  cards; Technicians directory (eligibility + workload counts; no
  invented skills/availability/ratings). Org-scoped query keys; org
  switches invalidate stale queries.
- Tests: API 93 (12 route/security + concurrency incl. concurrent
  conversion exactly-one; 5 PGlite store atomicity incl. FK-rollback and
  `already_converted` retry), web 35 (10 new work-order page/conversion/
  directory jsdom tests), shared 31 (work-order lifecycle matrix /
  separation of duties / visibility / contracts), db 1; root total 160
  across 20 test files; typecheck/lint/format/builds clean; audit
  unchanged (4 accepted moderate dev-only `esbuild` entries, no new
  findings).
- ~ Playwright viewports: default spec asserts `/persisted membership
records/i` on `/` — an assertion with no matching rendered component
  that predates Phase 5; all 6 widths stop there before the overflow
  check (pre-existing spec limitation, not a Phase 5 regression; Phase 5
  pages covered by the 10 new jsdom tests).
- ~ Browser 18-step Phase 5 integration scenario: not yet executed
  against live dev servers (sandbox cannot reach Neon-backed smoke
  Worker); covered locally by PGlite store atomicity + route security
  tests.

## Phase 4 — Maintenance requests module (2026-12-16)

- Design: `docs/MAINTENANCE_REQUESTS.md` + ADR-0017. Controlled category
  enum (no per-org table), named lifecycle actions with pure shared
  rules, per-org `REQ-000001` numbering, audit-backed activity (no
  separate history table; comment bodies never in audit metadata).
  Existing priority/status enums reconciled (`normal→medium`,
  `urgent→critical`, `resolved→completed_pending_verification`,
  `closed→verified_closed`); `work_order_created` stays reserved for
  Phase 5.
- Shared: request/comment/activity/list Zod contracts, lifecycle +
  visibility predicates, six new permission keys (`requests.approve`,
  `requests.reject`, `requests.assign`, `requests.change_priority`,
  `requests.reopen`, `requests.view_internal_notes`; technician also
  granted `requests.update` under the assignee row rule), dashboard
  `requestCounts` slice.
- DB: migration `0002` (generated, PGlite-tested, **not yet applied
  live**) adds `maintenance_requests`, `maintenance_request_comments`,
  `organization_request_counters`. Atomic counter+insert+audit via
  single-statement CTE (ADR-0015); version-guarded writes.
- API: `GET/POST /api/v1/requests`, `GET/PATCH /requests/:id`,
  `POST /requests/:id/transitions`, `POST /requests/:id/assignment`,
  `GET/POST /requests/:id/comments`, `GET /requests/:id/activity`.
  Row-level visibility, non-disclosing 404s, 403-vs-409 transition
  classification, internal-comment filtering, scoped dashboard counts.
- Frontend: `/requests` queue, `/requests/new`, `/requests/:requestId`
  detail (edit, lifecycle actions, assignment, comments, activity);
  dashboard request-count cards. Org-scoped query keys throughout.
- Tests: API 76, web 25, shared 18, db 1; Playwright viewports 6/6;
  browser integration 5/5 incl. multi-role lifecycle (internal note
  invisible to requester). Typecheck/lint/format/builds clean; audit
  unchanged (4 accepted moderate dev-only `esbuild`).

## Phase 3 — Application dashboard, navigation & role-aware workspace (2026-12-16)

- Shell: grouped permission-filtered sidebar navigation (Workspace /
  Maintenance / Operations / Insights / Administration), workspace
  identity, header org switcher at all breakpoints, accessible account
  dropdown (Escape/outside-click, focus return), mobile drawer.
- Routes: `/` Overview dashboard, `/organization` (existing), ComingSoon
  placeholders for requests (P4), work orders + technicians (P5), assets +
  preventive maintenance (P6), reports (P8) — permission-gated, no fake
  CRUD or data; direct access without permission shows denied state.
- Dashboard: organization summary, persisted member count, caller role,
  latest-5 audit activity, admin quick links, upcoming-module links,
  service-status probes. Loading skeleton, error+retry, zero-org create,
  explicit Super Admin platform view. No operational metrics invented —
  modules have not shipped.
- API: `GET /api/v1/dashboard/overview` (shared tenant chain; member
  count needs `organization.members.read`, activity needs
  `organization.audit.view`, otherwise `null` slices; foreign/suspended
  orgs → non-disclosing 404). No migration; RLS still deferred (ADR-0015).
- Tests: API 63 (dashboard security 9), web 16, shared 2, db 1; Playwright
  viewports 6/6 (screenshots generated, not visually inspected — image
  reading unsupported here); integration 4/4 real-backend incl. refresh +
  org switching. Audit unchanged (4 accepted moderate dev-only esbuild).

## Phase 2.1 — Backend-auth security verification & hardening (2026-12-16)

- Gate A: workerd smoke harness (`apps/api/scripts/auth-smoke/`) exercises
  the real app + Better Auth — server-side sign-out revocation, generic
  login failure, tampered-cookie 401, untrusted-origin 403 confirmed.
- Gate B: migration `0001` applied to live Neon `main` via MCP (backup
  branch first) and baselined in `drizzle.__drizzle_migrations`.
- Gate C/G: production CTE atomicity + last-owner guard + cross-tenant
  isolation proven on a disposable real-Neon branch; RLS inventory matches
  ADR-0015 (0 policies, row security off on all 9 tables).
- Gate I: failed sign-ins audited (`auth.login_failed`, status only).
- Tests: `security-phase21.test.ts` (9) — expired session, production cookie
  flags, generic reset, reset rate-limit, verification completion,
  cross-tenant 404s, RBAC denials, immediate role-demotion effect.
- Gate J: real-browser integration spec (`integration-auth.spec.ts`,
  self-hosted servers, no interception) passes 2/2; fixed a sign-out hang
  in `session.tsx`/`AppShell.tsx` found by that run.
- Counts: API 54, web 10, shared 2, db 1; viewports 6/6; audit unchanged
  (4 accepted moderate dev-only `esbuild` entries). Live storage
  round-trip + `db:ping` still DNS-blocked in sandbox (see status doc).

## Phase 2 — Authentication, sessions, tenancy & RBAC (2026-12-16)

- Decisions: ADR-0014 self-hosted Better Auth on Workers (Drizzle adapter,
  server-side Postgres sessions, HttpOnly cookies, 7d/24h expiry, no
  production mailer yet); ADR-0015 single-statement CTE atomicity on
  `neon-http` (RLS deferred); ADR-0016 roles as code-seeded constants.
- Shared: permission catalog/role templates, identity + tenant/audit Zod
  schemas, `auth_not_configured` error code.
- DB: Better Auth tables + FixFlow extensions and tenancy/audit tables;
  migration `0001` generated (applied live in Phase 2.1 Gate B).
- API: auth factory with audit hooks, mailer port (dev transport only),
  auth/tenant/permission middleware, origin guard, rate limiting;
  `/me`, organizations create/list/switch, tenant members/roles/
  deactivate/reactivate/audit; last-owner guards; cross-tenant `404`.
- Web: cookie-session auth client (no stored tokens), session context,
  protected routes, login/register/forgot/reset/verify pages, org switcher,
  Organization admin page, first-run org creation prompt.
- Gate A remediation: `drizzle-orm@^0.45.4`, `vitest@^5.1.2`;
  `npm approve-scripts esbuild workerd`. Remaining 4 moderate `esbuild`
  audit entries are dev-only (`drizzle-kit` chain, GHSA-67mh-4wv8-2f99) —
  accepted, documented in IMPLEMENTATION_STATUS.
- Tests: API 45 (memory-adapter Better Auth + PGlite atomicity), web 9,
  shared 2, db 1; Playwright viewports 6/6.

## Phase 1 — Application infrastructure (2026-12-16)

- Scaffolded npm-workspaces monorepo (`apps/web`, `apps/api`,
  `packages/shared`, `packages/db`), strict TypeScript, ESLint/Prettier,
  GitHub Actions CI.
- Shared Zod contracts: API envelopes/error codes, lifecycle status enums,
  health/storage schemas.
- Drizzle DB layer: Phase 1 `app_meta` schema, `neon-http` client,
  generated migration; Neon project/branch/bucket/credential provisioned
  (Free, `aws-us-east-2` / PostgreSQL 17.12) and migration applied via MCP.
- Hono Worker: request-id/logger/CORS/secure-headers, health + ready
  endpoints, envelope errors, dev-only storage spike routes.
- `AttachmentStorage` port: Neon S3 adapter with custom WebCrypto SigV4
  (ADR-0012), memory dev/test adapter. Live round-trip blocked by sandbox
  DNS — see `IMPLEMENTATION_STATUS.md`.
- React SPA shell: Tailwind v4 semantic tokens, dark-mode class theme,
  vendored shadcn-style primitives (ADR-0013), live system-status cards,
  no fake operational data. ADR-0011 records the neon-http trade-off.
- Tests: 28 unit/integration passing (shared/db/api/web) + Playwright
  viewports 6/6. npm audit: 8 vulnerabilities unresolved (pre-deploy item).

## Phase 0 — Product foundation & architecture (2026-12-16)

- Inspected repository: near-empty (`README.md` title only, single initial
  commit `a76052b`, clean `main`). Nothing to preserve beyond the repo itself.
- Verified Neon Object Storage + plan limits and Cloudflare Workers/Pages
  free-tier limits against official documentation (2026-12-16).
- Created documentation set: `docs/PROJECT_OVERVIEW.md`,
  `docs/ARCHITECTURE.md`, `docs/DATABASE_DESIGN.md`,
  `docs/ROLE_PERMISSIONS.md`, `docs/API_DESIGN.md`, `docs/DESIGN_SYSTEM.md`,
  `docs/SECURITY.md`, `docs/STORAGE_STRATEGY.md`,
  `docs/DEVELOPMENT_ROADMAP.md`, `docs/DECISIONS.md`,
  `docs/IMPLEMENTATION_STATUS.md`, this changelog.
- Rewrote `README.md` as the project entry point.
- Added `.gitignore` and `.env.example` (placeholders only).
- Decisions recorded: modular monolith; npm-workspaces monorepo; shared-DB
  multi-tenancy with `organization_id`; permission-based RBAC; Better Auth
  (hosting via Phase 2 spike); Neon Object Storage private bucket with
  presigned transfers behind a storage port; transition-endpoint lifecycles.
- No application code, infrastructure, or external service was created,
  deployed, or claimed verified beyond documentation checks listed in
  STORAGE_STRATEGY.md §2/§5.
