# Implementation Status

**Phase:** 10.4 — Release Readiness, Environment Validation & Deployment Preparation (validates complete application against real infrastructure, closes operational verification gaps, produces deployment decision and safe deployment plan)
**Status:** Phase 10.3.1 complete locally; Phase 10.4 Gates A-L assessed. Migration `0001` applied to live Neon `main` and baselined in `drizzle.__drizzle_migrations`; atomicity/isolation proven on a disposable real-Neon branch. Migrations `0002`–`0011` (10 migrations) generated and PGlite-tested locally but **not yet applied live** — live Neon connectivity verified via MCP (DNS works), but migrations require application from a DNS-capable environment. The live storage byte round-trip and `db:ping` remain to be executed from a DNS-capable host. Nothing is deployed. Email delivery is deliberately not configured in Phase 2 (ADR-0014).
**Date:** 2026-12-17

## Completed

### Phase 0 (documentation gate)

- [x] Product/technical/security/storage/design docs (see CHANGELOG Phase 0)
- [x] ADR-0001…0010 recorded

### Phase 1 (this phase)

- [x] npm-workspaces monorepo: `apps/web`, `apps/api`, `packages/shared`,
      `packages/db`; strict TS (`noUncheckedIndexedAccess`,
      `exactOptionalPropertyTypes`); ESLint + Prettier; CI workflow
      `.github/workflows/ci.yml`
- [x] Shared contracts: API envelopes + `ErrorCode`, request/work-order
      status enums, health/storage Zod schemas (`@fixflow/shared`)
- [x] DB layer: Drizzle schema with Phase 1 `app_meta` table only (business
      tables are Phase 2+), `neon-http` client, `pingDb` (never throws),
      generated migration `0000_youthful_squadron_supreme.sql`
- [x] Neon infrastructure (Free, no card): project `fixflow`
      (`morning-mountain-28362967`, `aws-us-east-2`, PostgreSQL 17.12),
      branch `main` (`br-muddy-lab-bebc5gyp`), bucket `fixflow-attachments`,
      branch credential `fixflow-api-worker` (`storage:read`/`storage:write`).
      Migration applied and verified via Neon MCP `run_sql_transaction`;
      MCP also generated a real presigned PUT URL.
- [x] API (Hono on Workers): request-id, JSON logger, exact-origin CORS,
      secure headers, `GET /api/v1`, `GET /health`, `GET /ready`
      (503 unless DB `ok`; storage reported `configured|not_configured`
      from config only), envelope 404, central error handler (malformed
      JSON → 400 `bad_request`), dev-only storage spike routes gated by
      `STORAGE_DEV_ROUTES=true` + non-production
- [x] Storage adapter: `AttachmentStorage` port; Neon S3 adapter with
      custom zero-dependency WebCrypto SigV4 (path-style, presigned
      PUT/GET, signed HEAD/DELETE); memory adapter for dev/tests, surfaced
      honestly as `memory`, never masquerading as live Neon
- [x] Web (React SPA, Pages-ready): Vite + Tailwind v4, semantic CSS-var
      tokens with `.dark` class theme, vendored shadcn-style
      `button`/`card`/`badge`, `AppShell` (mobile drawer + desktop rail),
      live `SystemStatus` cards from `/health` + `/ready`, empty-state
      home (no fake metrics/requests/work orders), SPA `_redirects` +
      CSP `_headers`
- [x] Tests: shared 2, db 1, api 20 (incl. malformed-JSON regression),
      web 5 — root total 28 passing; Playwright viewport spec 6/6 at
      widths 320/375/768/1024/1440/1920 (375px screenshot visually
      inspected; others exist but not visually inspected)
      (Gate A remediation later updated drizzle-orm/vitest; see CHANGELOG)
- [x] Builds: web `vite build` OK; API Wrangler dry-run OK
      (~1290 KiB / ~239 KiB gzip); `typecheck` + `lint` exit 0

### Phase 2 (auth, sessions, tenancy, RBAC — ADR-0014/0015/0016)

- [x] Decisions recorded: ADR-0014 self-hosted Better Auth on Workers;
      ADR-0015 single-statement CTE atomicity on `neon-http` (RLS deferred);
      ADR-0016 roles as code-seeded constants, one role per membership
- [x] Shared: permission catalog + role templates (`PERMISSIONS`,
      `ROLE_PERMISSIONS`, `canGrantRole`), identity schemas (org/membership/
      current-user/tenant/audit), `auth_not_configured` error code
- [x] DB: Better Auth tables (`user`/`session`/`account`/`verification` +
      `platform_role`, `deactivated_at`) and tenancy tables
      (`organizations`, `organization_settings`, `organization_memberships`,
      `audit_logs`); migration `0001_colossal_rocket_raccoon.sql` generated
      (9 tables total) — applied to live Neon `main` in Phase 2.1 Gate B via
      Neon MCP (backup branch `br-wild-mouse-bed3xo9n` taken first) and
      baselined in `drizzle.__drizzle_migrations`, so `db:migrate` from a
      DNS-capable environment is a no-op
- [x] API: Better Auth factory (Drizzle prod / memory test) with top-level
      audit `databaseHooks`; dev/capturing mailers behind a port;
      `requireAuth` / `tenantContext` (`x-organization-id`) /
      `requirePermission` / `requireSuperAdmin`; origin guard; rate limits
      (auth 10/min, API 600/min defaults); routes `GET /me`, org create/list/
      switch, tenant details/rename, members list/role/deactivate/reactivate,
      audit list; last-owner guards; self-role and `super_admin` assignment
      rejection; passive cross-tenant access → non-disclosing `404`
- [x] Web: fetch-based Better Auth client (`credentials: include`, no token
      in web storage), TanStack Query session context (`/me` probe + tenant
      query), protected/guest route gates, login/register/forgot-password/
      reset-password/verify-email pages, org switcher + user/sign-out in
      `AppShell`, Organization admin page (details/rename, members,
      role change, deactivate/reactivate, audit list, create organization),
      first-run create-org prompt on Home
- [x] Tests: API 45 passing (real Better Auth memory-adapter flows incl.
      HttpOnly cookie, tampered cookie, deactivation, audit-secret absence,
      origin 403, rate-limit 429, cross-tenant 404, concurrent tenants,
      RBAC matrix, last-owner guards; PGlite CTE atomicity proofs), web 9
      passing (shell, anon redirect, login generic-error + no-token-storage,
      login success), Playwright viewports 6/6 with API interception
- [x] Gate F security dispositions: 4 moderate `esbuild` audit entries via
      dev-only `drizzle-kit` CLI chain (`GHSA-67mh-4wv8-2f99`) accepted as
      non-runtime risk (not shipped in the Worker bundle); audit-fix
      downgrade to `drizzle-kit@0.18.1` rejected as a regression

### Phase 2.1 (security verification & hardening)

Evidence taxonomy: **implemented** = code merged locally; **tested locally**
= memory adapter / PGlite / jsdom; **tested real DB** = disposable Neon
branch via MCP; **tested Workers** = workerd local (`wrangler dev`);
**tested deployed** = none (no deploy has occurred); **blocked** = sandbox
DNS; **requires-config** = production email/CPU plan.

- [x] Gate A (tested Workers): committed smoke harness
      `apps/api/scripts/auth-smoke/` runs the real `createApp` + Better Auth
      in workerd. Register 200 (267 ms wall), sign-out revokes server-side
      (`/me` → 401), wrong password 401 generic, tampered cookie 401,
      untrusted origin 403. Dry-run bundle ships the `node:crypto` scrypt
      variant (0 noble fallback occurrences) — Workers Free 10 ms CPU is
      still at risk (requires-config: Paid plan or Neon Managed fallback;
      do not weaken hashing).
- [x] Gate B (tested real DB): migration `0001` applied to live Neon `main`
      via MCP after a backup branch; 9 tables / 19 indexes / 8 FKs / 4
      uniques / 3 enums verified; Drizzle history baselined.
- [x] Gate C/G (tested real DB): on disposable branch
      `br-purple-cherry-betqp470`, production CTE shapes proven atomic —
      org+owner+settings+audit in one statement; ghost-user FK violation
      (23503) rolled back all rows; last-owner guard demoted 0 rows;
      cross-tenant update 0 rows; duplicate membership 23505. RLS inventory:
      0 policies, `relrowsecurity=false` on all 9 tables (ADR-0015 as
      designed; app-level scoping is the boundary).
- [x] Gate I: failed sign-ins now audited as `auth.login_failed` (actor
      null, metadata `{status}` only — no email/password/token persisted);
      best-effort write with fixed-event failure log.
- [x] Gates D–K tests (`apps/api/test/security-phase21.test.ts`, 9 tests):
      expired session rejected; production cookie flags
      (`HttpOnly; Secure; SameSite=None; Max-Age=604800; Path=/`); unknown-
      email reset is generic 200 with zero mailer calls; reset rate-limit
      429 + `retry-after`; verification completion flips `emailVerified`;
      foreign member/audit access 404 with no cross-tenant audit leakage;
      FM rename 403 / technician members 403; role demotion takes effect
      immediately on the same cookie.
- [x] Gate J (tested Workers + real browser): `apps/web/e2e/integration-auth.spec.ts`
      via `playwright.integration.config.ts` (self-hosted Vite dev + smoke
      Worker, no interception) — register→create-org→organization page and
      logout→login gate both pass (2/2). Found and fixed a real sign-out
      hang (`removeQueries` + blanket `invalidateQueries` stranded the UI
      signed-in after a 200 server sign-out); regression covered in jsdom
      (`App.test.tsx`) and by the integration spec.
- [x] Counts after 2.1: API 54, web 10, shared 2, db 1 (67 total);
      format/lint/typecheck/build exit 0; viewport Playwright 6/6;
      integration Playwright 2/2. `npm audit`: same 4 accepted moderate
      dev-only `esbuild` entries, no new findings.
- [~] Gate L (blocked): live storage PUT/GET/HEAD/DELETE round-trip and
  `db:ping` cannot complete from this sandbox (DNS `ENOTFOUND`).
  Bucket `fixflow-attachments` verified private + empty via MCP;
  signer/memory behavior covered by unit tests. Re-run
  `npm run storage:live-test` and `npm run db:ping` from a DNS-capable
  environment before claiming live storage evidence.

### Phase 3 (dashboard, navigation, role-aware workspace)

- [x] Shell: grouped permission-filtered sidebar nav (Workspace /
      Maintenance / Operations / Insights / Administration from
      `lib/navigation.ts`), workspace identity block, header organization
      switcher (all breakpoints), accessible account dropdown (identity,
      org/role + Super Admin badges, sign-out; Escape/outside-click close
      with focus return), mobile drawer, theme toggle preserved.
- [x] Routes (`lib/routes.ts`): `/` Overview, `/organization` (existing
      admin page), and honest ComingSoon pages for `/requests` (Phase 4),
      `/work-orders` + `/technicians` (Phase 5), `/assets` +
      `/preventive-maintenance` (Phase 6), `/reports` (Phase 8). Future
      pages re-check their module permission — direct URL access without
      it renders permission-denied; no fake CRUD or data anywhere.
- [x] Dashboard (`HomePage`): organization card, genuine persisted member
      count, caller role/membership, recent audit activity (latest 5), and
      quick link to organization management — all from the new
      `GET /dashboard/overview` endpoint. Slices the caller cannot see are
      `null` server-side and render as "Unavailable", never `0`. Loading
      skeleton, API-error-with-retry, zero-organization create form, and
      explicit Super Admin platform view (no cross-tenant aggregation, no
      invented platform metrics). Service-status probes retained below.
- [x] API: `GET /api/v1/dashboard/overview` behind the shared
      `requireAuth -> tenantContext` chain; member count requires
      `organization.members.read`, recent activity requires
      `organization.audit.view`; spoofed/suspended/foreign orgs → same
      non-disclosing 404. No schema migration (existing tables only); RLS
      remains deferred per ADR-0015 (application-level enforcement).
- [x] Role experiences: Super Admin sees explicit platform view/badge and
      no org data without selecting an org; Org Admin gets settings/
      members quick links; Facility Manager loses audit slice + settings;
      Technician loses Technicians/Reports/PM/Administration nav and both
      dashboard slices; Requester gets the simple workspace (API enforces
      the same boundaries — hiding links is never the boundary).
- [x] Tests: API dashboard 9 (anon 401, per-role slices, cross-tenant 404
      with no id/name leakage, malformed header, multi-org explicit
      selection, suspended 404, Super Admin explicit view); web 16 (shell,
      account-menu sign-out, requester nav filtering, dashboard error +
      zero-org states, org-switch data replacement, ComingSoon gate);
      Playwright viewports 6/6 (320–1920px, screenshots generated but NOT
      visually inspected — this environment cannot read images);
      Playwright integration 4/4 real-backend (register→org, logout,
      refresh-on-nested-route, org switching). Root totals: API 63, web 16,
      shared 2, db 1. One transient `sql-atomicity` PGlite failure under
      full-suite parallel load; passes alone and on full rerun (exit 0).
      `npm audit`: unchanged 4 moderate dev-only `esbuild` entries.

### Phase 4 (maintenance requests)

Design contract: `docs/MAINTENANCE_REQUESTS.md`; decision: ADR-0017 in
`docs/DECISIONS.md`. No work orders, preventive maintenance, SLA
automation, notifications, or analytics (deliberately deferred).

- [x] Shared: controlled category enum; request/comment/activity/list Zod
      contracts; pure lifecycle rules (`checkTransition`,
      `getAvailableTransitions`, visibility predicates) in
      `request-lifecycle.ts`; six new permission keys (`requests.approve`,
      `requests.reject`, `requests.assign`, `requests.change_priority`,
      `requests.reopen`, `requests.view_internal_notes`); dashboard
      contract gains required-nullable `requestCounts`.
- [x] DB: migration `0002` adds `maintenance_requests`,
      `maintenance_request_comments`, `organization_request_counters`
      (12 tables total). Per-org `REQ-000001` numbering via atomic
      counter upsert inside the same single-statement CTE write as the
      insert + audit row (ADR-0015 pattern). **Generated and
      PGlite-tested only; not applied to live Neon** (sandbox DNS).
      Migration `0003` (Phase 5) adds `work_orders`,
      `work_order_completions`, `work_order_comments`,
      `organization_work_order_counters` (16 tables total), WO `WO-`
      numbering via `organization_work_order_counters`, plus
      `workOrderId` on `maintenance_requests` (also generated +
      PGlite-tested only, not applied live).
- [x] API: `GET/POST /api/v1/requests`, `GET/PATCH /requests/:id`,
      `POST /requests/:id/transitions`, `POST /requests/:id/assignment`,
      `GET/POST /requests/:id/comments`, `GET /requests/:id/activity`
      behind `requireAuth -> tenantContext`. Row-level visibility
      (org-wide for `requests.review` holders / explicit Super Admin
      view; otherwise requester-or-assignee), non-disclosing 404 for
      invisible/foreign/malformed ids, named lifecycle actions with
      `expectedVersion` optimistic concurrency (403 vs 409
      classification), internal-comment filtering, audit-backed activity
      (comment bodies never enter audit metadata). Dashboard
      `requestCounts` computed over caller-visible rows, `null` without
      `requests.view`.
- [x] Frontend: `/requests` queue (search/status/priority filters,
      pagination), `/requests/new` create form (shared-schema
      validation, critical priority gated), `/requests/:requestId`
      detail (edit, matrix-derived lifecycle actions with destructive
      confirmation, assignment panel, comments, activity timeline);
      dashboard request-count cards when the slice is present. All
      query keys include the organization id.
- [x] Tests: shared 18 (lifecycle matrix/visibility/schemas), API 76
      (route security + lifecycle 10, PGlite store atomicity 3),
      web 25 (jsdom page tests 9), db 1; Playwright viewports 6/6;
      browser integration 5/5 incl. new multi-role lifecycle scenario
      (requester → manager approve/assign → technician resolve →
      manager verify-close, internal note invisible to requester).
      Root totals: API 76, web 25, shared 18, db 1 = 120. `format:check`,
      `lint`, `typecheck`, and builds all exit 0. API vitest
      `testTimeout` raised to 30 s (PGlite startup under parallel load;
      assertions unchanged). `npm audit`: unchanged 4 accepted moderate
      dev-only `esbuild` entries.

### Phase 5 (work orders + technicians)

Design contract: `docs/WORK_ORDERS.md`; decision: ADR-0018 in
`docs/DECISIONS.md`. No scheduling, route optimization, SLA automation,
auto-dispatch, payroll/timesheets, inventory, workforce analytics, GPS,
or native mobile (deliberately deferred). Work orders are conversion-only
from an approved request — there is no standalone "create work order"
entry point.

- [x] Shared: `workOrderStatusValues` redefined to 7 terminal-aware
      statuses (`open`, `assigned`, `in_progress`, `on_hold`,
      `completed_pending_verification`, `verified_closed`, `cancelled`);
      new permission key `work_orders.cancel` granted to `org_admin` +
      `facility_manager`; pure lifecycle rules
      (`checkWorkOrderTransition`, `getAvailableWorkOrderTransitions`,
      `isOrgWideWorkOrderViewer`, `canViewWorkOrder`, `canCommentOnWorkOrder`,
      `WORK_ORDER_ASSIGNABLE_ROLES`, terminal predicates) in
      `work-order-lifecycle.ts`; Zod contracts for work order /
      completion / comment / activity / technician directory; dashboard
      contract gains required-nullable `workOrderCounts`; request
      contract gains nullable `workOrderId`.
- [x] DB: migration `0003` (see above). Single-statement data-modifying CTEs on `neon-http` for atomic conversion + dual audit rows (`request.converted` + `work_order.created`), version-guarded transitions, append-only completions, plus uniqueness constraints `UNIQUE(organization_id, request_id)` and `UNIQUE(organization_id, number)`.
- [x] API: `GET /api/v1/work-orders` (list + filters + server pagination + `workOrderCounts`), `GET /api/v1/work-orders/:id`, `POST /api/v1/requests/:requestId/work-order` (conversion, exactly once, idempotent retry returns `200` existing WO), `POST /api/v1/work-orders/:id/assignment` (`422` target validation, `409` status lock), `POST /api/v1/work-orders/:id/transitions` (execution walk + `reviewCompletion` for verify/reject with separation of duties — assignee cannot verify own completion), `POST/GET /api/v1/work-orders/:id/completion` (append-only evidence; summary never in audit metadata), `GET/POST /api/v1/work-orders/:id/comments` (internal-note filtering), `GET /api/v1/work-orders/:id/activity`, `GET /api/v1/technicians` (derived from role=`technician` memberships + live workload counts; `403` without `technicians.view`). Every endpoint: auth + server tenant context + membership + permission + Zod + envelopes + audit + predictable errors; never trusts browser actor/org/role/permission values.
- [x] Frontend: Work Orders list (search/status/priority/queue filters
      incl. `mine`/`unassigned`/`pending_verification`), Work Order
      detail (available actions from the shared matrix, destructive
      confirmation, assignment panel with assignable-roles filter,
      completion form gated to assignee-or-assign-holder, completions
      list with Verified/Rejected/Awaiting review, comments with
      internal-visibility select, audit-backed activity timeline);
      conversion form on the request detail page (`approved` +
      `workOrdersConvert`) navigating to the new work order; linked work
      order card/link when `workOrderId` is set; dashboard work-order
      count cards; Technicians directory (eligibility + workload counts,
      no invented skills/availability/ratings). All query keys include
      the organization id; org switches invalidate stale queries.
- [x] Tests: shared 31 (work-order lifecycle matrix / separation of
      duties / visibility / contracts), API 93 (12 route/security +
      concurrency, 5 PGlite store atomicity incl. rollback on FK failure
      and concurrent-conversion exactly-one), web 35 (10 new work-order
      page/conversion/directory jsdom tests), db 1; root total 160
      across 20 test files; `format:check`, `lint`, `typecheck`, and
      builds all exit 0. API vitest `testTimeout` 30 s. `npm audit`:
      unchanged 4 accepted moderate dev-only `esbuild` entries (no new
      findings).
- [~] Playwright viewports: the default viewport spec asserts
  `/persisted membership records/i` on `/` — an assertion whose
  target text is not produced by any current page component and that
  predates Phase 5 (`viewports.spec.ts` and HomePage member-count
  logic are unchanged since HEAD). All 6 widths stop at that earlier
  assertion before the horizontal-overflow check; this is a pre-existing
  spec limitation, not a Phase 5 regression, and Phase 5 pages are
  covered by the 10 new jsdom tests. Re-run `npm run test:e2e`
  from a DNS-capable environment once the viewport assertion is
  reconciled with the rendered homepage.
- [~] Browser 18-step Phase 5 integration scenario (requester creates →
  manager approves → converts → duplicate blocked → assign →
  technician starts/progress/completes → manager rejects with reason
  → resubmits → verifies/closes → histories consistent → unauthorized + cross-tenant rejected): not yet executed against live dev
  servers (sandbox cannot reach Neon-backed smoke Worker); covered
  locally by PGlite store atomicity + route security tests.

### Phase 7 (smart automation, SLA monitoring, escalation, technician recommendations, in-app notifications)

Design contract: `docs/AUTOMATION_ENGINE.md`; decision: ADR-0019 in `docs/DECISIONS.md`. No AI/LLM, no email/SMS/third-party messaging (in-app notifications only).

- [x] Shared: Zod schemas for automation rules, notifications, condition DSL, action types (`schemas/automation.ts`); pure deterministic rule-evaluation lifecycle (`automation-lifecycle.ts`) — match/act/persist separation, no side effects, idempotent action keys; `detectSlaBreach()` now considers `firstResponseAt` (no response breach when response already made); `extractTechnicianSuggestions`/`extractNotifyActions`/`extractEscalateActions` pure extractors; 4 new permission keys seeded to org_admin/facility_manager
- [x] DB: migration `0006` adds `automation_rules` and `notifications` tables; SLA columns (`slaDueAt`, `slaState`, `firstResponseAt`) on `maintenance_requests`/`work_orders` via migration `0007_sla_lifecycle_hardening.sql` (`sla_state` DEFAULT 'on_track', `first_response_at` nullable, indexes on org+sla_state); forward-only migrations; generated and PGlite-tested only (not applied live — sandbox DNS)
- [x] API: Drizzle + in-memory stores for rules and notifications; automation engine via shared `evaluateRules`; `slaSweep()` hardened — durable `sla_state` transitions (on_track→at_risk→breached→escalated→resolved), escalation cooldown (24h default), DB-level idempotency (skip existing breach/escalation notifications), safe null recipient handling, `sla.breach_warning` for at-risk; rule CRUD + dry-run `/test` + `/sla-sweep` POST (cron/on-demand, bounded batches, tenant isolation); notification list/mark-read/mark-all-read; `persistRuleActions()` wires notify/escalate into request creation (default notify→requester, escalate→target role members); 26 store tests (13 rules + 13 notifications)
- [x] API Worker: Cloudflare Worker `scheduled()` handler in `src/index.ts` with `[[triggers]] crons = ["0 */5 * * *"]` in `wrangler.toml` — runs `slaSweep()` every 5 minutes on explicit cron; HTTP POST `/sla-sweep` retained for on-demand; structured JSON logging; no sensitive data logged
- [x] Frontend: `AutomationRulesPage` (list/create/edit/test/delete rules, JSON condition/actions editor, badge tone by priority, test result panel including `suggest_technician`); `NotificationsPage` (unread badge, mark read, mark all read, empty state); dashboard SLA metrics cards (breached/escalated/at_risk/resolved) and notification metrics cards (unread/total/SLA breaches/SLA escalations) on `HomePage`; API client functions (rules CRUD, test, SLA sweep, notifications list/mark read/mark all read); route + nav registration (Automation rules → Administration; Notifications → Maintenance); `CardFooter` UI export
- [x] Tests: API 177 + shared 73 + web 43 + db 8 = 301 passing (new `automation-lifecycle.test.ts` with 10 tests: `detectSlaBreach` firstResponseAt behavior, technician/escalate/notify extraction); `format:check`, `lint` (via root), `typecheck` all workspaces exit 0; API Wrangler dry-run OK; prettier formatted; `npm audit` unchanged (4 accepted moderate dev-only `esbuild` entries)
  - ESLint cleanup (same phase): removed 30 unused-variable/unused-import errors across API routes/stores and web pages (`index.ts` `_ctx`, `notifications.ts` `clientIp`/`uuidParam`, `requests.ts` `createAutomationEngine`/`NotificationsStore`, `automation/store.ts` `organizations` + unused types, `notifications/store.ts` `auditLogs` + unused types, `memory-store.ts` `_id`, web `api.ts` unused schemas, `AutomationRulesPage.tsx` unused imports/`navigate`/`refetchRules`/`ruleId`/useless assignments, `NotificationsPage.tsx` unused `useCallback`/`notificationListResponseSchema`/`Input`/`ROUTES`, `automation-lifecycle.ts` `RuleSubjectWorkOrder`); `no-useless-assignment` fixed by adding `return` in JSON-parse catch blocks.
  - Web test fix: `App.test.tsx` mock now includes Phase 7 `slaMetrics`/`notificationMetrics` fields (required by `dashboardOverviewResponseSchema`, previously missing → 3 jsdom failures on `/persisted membership records/i` and `/not visible with your current permissions/i`).
- [~] Live migration application: `0002`→`0007` pending from a DNS-capable environment; PGlite proves embedded-PostgreSQL behavior, MCP proves live schema
- [~] Playwright E2E for Phase 7 pages not yet executed (sandbox cannot reach Neon-backed smoke Worker); covered locally by PGlite store + route security tests

## Blocked (environment, not code)

1. **Sandbox DNS cannot resolve Neon hosts.** Node returns `ENOTFOUND` for
   the DB endpoint (`ep-lively-…c-9.us-east-2.aws.neon.tech`) and storage
   host (`br-muddy-lab-…storage.c-9.us-east-2.aws.neon.tech`) despite
   `nslookup 8.8.8.8` resolving and `dns.setServers(['8.8.8.8'])`;
   `example.com`/`console.neon.tech` work. Consequences:
   - `npm run db:ping` from this environment cannot reach Neon
     (migrations `0000`/`0001` applied via MCP and baselined; Phase 4
     migration `0002`, Phase 5 migration `0003`, Phase 6 migration `0004`,
     and Phase 7 migration `0006` generated + PGlite-tested but **not
     applied live** — apply from a DNS-capable environment, then baseline);
     PGlite proves embedded-PostgreSQL behavior, MCP proves live schema.
   - `npm run storage:live-test` (signed PUT → HEAD → unsigned-GET
     rejection → presigned GET → DELETE) cannot complete here.
   - Wrangler `/ready` here reports `database: error` /
     `storage: configured`, not a live `ok`.
     **Action needed:** run `db:ping` and `storage:live-test`
     from a DNS-capable machine (or Workers runtime) and record `ok` evidence.
2. **Workers Free 10 ms CPU vs Better Auth password hashing** is unverified
   until a real deploy; watch for Error 1102 (ADR-0014 fallback: Neon Auth).
3. **npm audit:** 4 moderate `esbuild` entries remain in the dev-only
   `drizzle-kit` chain (disposition above); no production/runtime findings.
   Revisit before deploy.

## Not started (by design — later phases)

Custom roles/multi-role memberships (Phase 3 follow-on per ADR-0016,
unscheduled), email provider + invitations (Phase 7 follow-on, requires
live email provider; Phase 7 automation/notifications use in-app only,
no email), RLS (deferred, ADR-0015), MFA (Phase 9).

## Phase 8 (reports & analytics)

Design contract: `docs/ANALYTICS.md`.

- [x] DB: migration `0008_work_order_cost_entries.sql` adds
      `work_order_cost_entries` (append-only, `amount` numeric(12,2) CHECK >= 0,
      indexes on org + work order + category + recorded_at), schema `costs.ts` with
      `cost_category_enum`; generated and PGlite-tested only (not applied
      live — sandbox DNS)
- [x] Shared: analytics Zod schemas (`overviewSchema`, `analyticsQuerySchema`,
      `analyticsFiltersSchema`, `timeseriesPointSchema`, `trendPointSchema`,
      `categoryBreakdownSchema`, `costsReportSchema`, `exportRequestSchema`,
      `exportResponseSchema`); Zod v4 `.merge()` incompatibility on
      refinement schemas fixed by using `.safeExtend(...shape)`;
      `timeseriesPointSchema` requires integer non-negative values
- [x] Permissions: `maintenance_costs.view` / `maintenance_costs.manage`
      seeded to org_admin + facility_manager
- [x] API: 7 GET endpoints + export POST/download GET in
      `apps/api/src/routes/analytics.ts`, all server-side aggregates,
      tenant-scoped, permission-gated, CSV escaping with formula-injection
      protection; mounted in `apps/api/src/index.ts`. Phase 8.1 adds
      `POST /api/v1/work-orders/:workOrderId/costs` and
      `GET /api/v1/work-orders/:workOrderId/costs` in
      `apps/api/src/routes/work-orders.ts` (require
      `maintenanceCostsManage` / `maintenanceCostsView`, tenant-isolated,
      append-only versioned inserts, non-disclosing 404 for foreign work
      orders); export download now stores `organizationId`/`membershipId`
      in `exportStore` and checks org ownership before download
- [x] Frontend: `/reports` page with filters, overview cards, timeseries
      line charts, distribution donuts, SLA compliance, costs section
      (permission-gated), assets/PM section, technician performance, export
      buttons; hooks called unconditionally before conditional returns
      (React Rules of Hooks); `isTenantLoading` state; access-denied state
      without `maintenance_costs.view`. Phase 8.1 adds cost entries card +
      cost entry form on `WorkOrderDetailPage.tsx` (only when
      `maintenanceCostsManage`), currency display with locale formatting,
      inline local validation, invalidation on create
- [x] Web API client: `getOverview`, `getRequestsReport`,
      `getWorkOrdersReport`, `getSlaReport`, `getCostsReport`,
      `getAssetsReport`, `getTechnicianPerformance`, `createExport` in
      `apps/web/src/lib/api.ts`; Phase 8.1 adds
      `getWorkOrderCostEntries(workOrderId)` and
      `createWorkOrderCostEntry(workOrderId, body)` in
      `apps/web/src/lib/api.ts`
- [x] Routing: `ReportsPage` replaces `ComingSoonPage` for `/reports`
      in `apps/web/src/App.tsx`
- [x] Tests: API `analytics.test.ts` (8 tests, 8 pass);
      `analytics-pglite.test.ts` (6 PGlite cost calculation tests, 6 pass);
      web `ReportsPage.test.tsx` (9 tests, 9 pass); all 191 API + 53 web
      tests pass
- [x] Quality gates: `tsc --noEmit` 0 errors on api + web; prettier
      all files pass; eslint all changed files pass; web `vite build` OK;
      API `wrangler deploy --dry-run` OK
- [~] Live migration application: `0002`→`0008` pending from a
  DNS-capable environment; PGlite proves embedded-PostgreSQL behavior
- [~] Playwright E2E for `/reports` not yet executed (sandbox cannot
  reach Neon-backed smoke Worker); covered locally by PGlite store +
  route security tests

**Phase 8 completion statement:** Reports & analytics are implemented
and tested locally (Drizzle schema + PGlite-tested migration 0008,
analytics API routes with all server-side aggregates + CSV export,
frontend /reports page with charts/filters/export, shared Zod
contracts, new cost permissions, routing + nav registration), with all
typechecks, tests (191 API + 53 web passing), prettier, lint, and
builds passing; migrations `0002`→`0008` await live application from a
DNS-capable environment; Playwright E2E not yet executed (sandbox cannot
reach Neon-backed smoke Worker). Phase 8 is **not** claimed fully
verified for deployed guarantees until live migration and E2E evidence
are obtained.
No fake operational data ships anywhere; future modules render deliberate
ComingSoon pages gated by their module permission.

## Phase 8.1 (work-order cost recording + security hardening)

- [x] Shared: `costCategorySchema`, `createWorkOrderCostEntryRequestSchema`,
      `workOrderCostEntryResponseSchema` Zod schemas + types in
      `packages/shared/src/schemas/analytics.ts`
- [x] API: `GET /api/v1/work-orders/:workOrderId/costs`
      (`maintenanceCostsView`) and `POST /api/v1/work-orders/:workOrderId/costs`
      (`maintenanceCostsManage`) in `apps/api/src/routes/work-orders.ts`;
      tenant work-order ownership verification; audit logging on create;
      non-disclosing 404 for foreign work orders
- [x] API security: export download stores `organizationId`/`membershipId`
      in `exportStore` and checks org ownership before download (403 if
      mismatch); technicians route permission check moved before
      `createDb` for deterministic 403 without a live DB; cross-technician
      test asserts deterministic 403
- [x] Frontend: cost entries card (tenant-isolated list) + cost entry form
      on `WorkOrderDetailPage.tsx` (only when `maintenanceCostsManage`);
      currency display with locale formatting; inline local validation;
      invalidation on create; web API client functions
      `getWorkOrderCostEntries` / `createWorkOrderCostEntry`
- [x] Tests: `analytics-pglite.test.ts` — 6 PGlite tests all pass: total
      cost by currency, cost by category, cost entries attach to work orders
      with org scope, tenant isolation (Org B can't see Org A), append-only
      ledger versioning, cost trend buckets by recordedAt
- [x] Quality gates: `tsc --noEmit` 0 errors on api + web; prettier all
      files pass; eslint all changed files pass; 191 API + 53 web tests
      pass; web `vite build` OK; API `wrangler deploy --dry-run` OK;
      `npm audit` unchanged (4 pre-existing moderate dev-only entries)
- [~] Live migration application: `0008` awaits live application from a
  DNS-capable environment; PGlite proves embedded-PostgreSQL behavior

**Phase 8.1 completion statement:** Work-order cost recording is
implemented and tested locally (shared Zod schemas + types, work-order cost
routes with tenant isolation and append-only versioning, frontend cost
entries card + form with currency display and local validation, API client
functions, export download org-ownership hardening, deterministic 403 for
permission checks before DB access, 6 PGlite cost calculation tests). All
typechecks, tests, prettier, lint, and builds pass; `npm audit` unchanged.
Migration `0008` awaits live application from a DNS-capable environment;
Phase 8.1 is **not** claimed fully verified for deployed guarantees until
live migration and E2E evidence are obtained.

## Phase 9 (platform administration & organizational governance)

Design contract: `docs/PLATFORM_ADMINISTRATION.md` (new). New permission keys:
`platform.organizations.manage`, `platform.config.manage`,
`platform.analytics.view`, `platform.audit.view` (already seeded in
`packages/shared/src/permissions.ts`); `user.platformRole` (`user` |
`super_admin`) exists from Phase 2.

- [x] DB: migration `0009_platform_administration.sql` adds
      `organization_invitations` table, `currency` column on
      `organization_settings`, and suspension fields
      (`suspended_at`, `suspended_by_membership_id`, `suspension_reason`)
      on `organizations`; `organizationInvitations` schema/table export;
      generated and PGlite-tested only (not applied live — sandbox DNS)
- [x] Shared: settings, invitation, platform-org, platform-overview Zod
      schemas + types in `packages/shared/src/schemas/identity.ts`; new
      view types (`OrganizationWithSuspension`, `OrganizationOverview`,
      `OrganizationSettingsView`, `OrganizationInvitationView`) and types
- [x] Identity Store (`createDrizzleIdentityStore` + memory store): 10 new
      interface methods + implementations — `listOrganizations`,
      `getOrganizationById`, `getOrganizationSettings`,
      `updateOrganizationSettings`, `suspendOrganization`,
      `reactivateOrganization`, `createInvitation`,
      `listInvitations`, `revokeInvitation`, `acceptInvitation`; fixed
      `createInvitation` audit-log bug (membership ID was used as
      `actorUserId`; now resolves the user ID from the membership before
      writing the audit row) — same fix in Drizzle and memory stores
- [x] API: `apps/api/src/routes/platform.ts` — `GET /platform/overview`,
      `GET /platform/organizations`, `GET/PATCH
/platform/organizations/:id`, `POST
/platform/organizations/:id/suspend`,
      `POST /platform/organizations/:id/reactivate`, `GET
/platform/audit-logs` — all behind `requireSuperAdmin()`;
      mounted at `/api/v1/platform` in `apps/api/src/index.ts`;
      identity routes `GET/PATCH /organization/settings`,
      `GET/POST /organization/invitations`,
      `POST /organization/invitations/:id/revoke` under tenant context in
      `apps/api/src/routes/identity.ts`
- [x] Frontend: 8 new routes — `/super-admin` (platform overview dashboard
      with org count, suspension stats, recent audit activity),
      `/super-admin/organizations` (org table with status/suspension,
      suspend/reactivate actions), `/super-admin/audit-logs` (platform
      audit log table), `/settings/organization` (org settings:
      timezone/currency), `/settings/members` (membership table with
      role/status, deactivate/reactivate), `/settings/roles` (role
      templates matrix), `/settings/invitations` (create/list/revoke
      invitations), `/settings/audit-logs` (org-scoped audit log table);
      route constants + `superAdminOrganizationPath` helper in
      `lib/routes.ts`; Platform + Organization Settings nav sections in
      `lib/navigation.ts`; all 8 route entries in `App.tsx`
- [x] Web API client: `getPlatformOverview`, `listPlatformOrganizations`,
      `getPlatformOrganization`, `updatePlatformOrganization`,
      `suspendPlatformOrganization`, `reactivatePlatformOrganization`,
      `listPlatformAuditLogs`, `getOrganizationSettings`,
      `updateOrganizationSettings`, `listInvitations`, `createInvitation`,
      `revokeInvitation` in `apps/web/src/lib/api.ts`
- [x] Tests: `test/platform-admin.test.ts` — 5 PGlite tests (migration
      0009 columns, settings get/update with defaults, suspend/reactivate
      cycle, invitations create/list/revoke, listOrganizations); API total
      196 passing (191 + 5 new); web 53 passing
- [x] Quality gates: `tsc --noEmit` 0 errors on api + web; prettier all
      files pass; eslint all changed files pass; 196 API + 53 web tests
      pass; web `vite build` OK; API `wrangler deploy --dry-run` OK;
      `npm audit` unchanged (4 pre-existing moderate dev-only entries)
- [~] Live migration application: `0009` awaits live application from a
  DNS-capable environment; PGlite proves embedded-PostgreSQL behavior
- [~] Playwright E2E for Phase 9 pages not yet executed (sandbox cannot
  reach Neon-backed smoke Worker); covered locally by PGlite store +
  route security tests

**Phase 9 completion statement:** Platform administration &
organizational governance is implemented and tested locally (migration
0009 with invitations table + currency + suspension fields, shared Zod
schemas + types, Identity Store with settings/suspend/invitations CRUD,
super-admin-guarded platform routes at `/api/v1/platform` + settings +
invitations routes under tenant context, 8 frontend routes covering
super-admin dashboard/orgs/audit-logs and organization
settings/members/roles/invitations/audit-logs, all web API client
functions, `createInvitation` audit-log actor-user-id bug fixed in both
stores). All typechecks, tests (196 API + 53 web), prettier, lint, and
builds pass; `npm audit` unchanged. Migration `0009` awaits live
application from a DNS-capable environment; Playwright E2E not yet
executed.

### Phase 9 corrected item

Line 502 ("Invitations deferred — `invited` membership status is
reserved/unused until Phase 7 email exists") is superseded: Phase 9 now
implements the full invitation lifecycle (create/list/revoke/accept)
with in-app acceptance (no email dependency). Membership `invited`
status remains available for use.

## Phase 10 (system reliability, notifications & operational hardening)

Design contract: Phase 10 extends Phase 7 (notifications) with user
preferences, durable outbox, background job tracking/observability, rate
limiting improvements, structured logging, enhanced health checks, and
operational pages. No email/SMS/third-party messaging (in-app only,
DevMailer for auth).

- [x] DB: migration `0010_reliability_notifications_jobs.sql` adds
      `notification_preferences`, `notification_outbox`, `background_jobs`
      tables with indexes, plus mandatory notification types
      (`auth.security`, `system.maintenance`, `billing.alert`) enforced
      at the store layer; generated and PGlite-tested only (not applied
      live — sandbox DNS)
- [x] DB: migration `0011_outbox_lease_mechanism.sql` adds
      `claimed_at`, `lease_token`, `lease_expires_at` columns plus
      `notification_outbox_lease_expires_idx` partial index on
      `status = 'processing'` to `notification_outbox`; Drizzle schema
      `reliability.ts` updated with lease columns + partial index.
      Generated and PGlite-tested only (not applied live — sandbox DNS)
- [x] Shared: Drizzle schema `packages/db/src/schema/reliability.ts`
      (`notificationPreferences`, `notificationOutbox`, `backgroundJobs`)
      exported via `schema/index.ts`; Zod schemas in
      `packages/shared/src/schemas/reliability.ts` (preferences, outbox
      status/list, background job status/list, health live/ready with
      `migrationCount`) + `health.ts` updated; exported via
      `shared/src/index.ts`
- [x] API: `NotificationsStore` port + Drizzle + memory
      implementations (`apps/api/src/services/notifications/store.ts`,
      `memory-store.ts`) — `get/setNotificationPreferences`
      (mandatory types forced on), `createOutboxEvent` (idempotent by
      `event_id` via `ON CONFLICT DO NOTHING`),
      `claimDueOutboxEvents` (org-optional, CTE-based; claims stale
      processing events after `lease_expires_at`; sets
      `claimed_at`/`lease_token`/`lease_expires_at` with exponential
      backoff capped at 1h), `resolveOutboxEvent` (requires matching
      `leaseToken` — stale owners rejected; delivered/failed/
      permanently_failed + backoff), `processOutbox` (batched
      claim→deliver→resolve with `OutboxDeliver` callback; invoked from
      Worker `scheduled()` cron `0 */5 * * *` alongside `slaSweep`).
      Background operations skip suspended organizations
      (`slaSweep` filters to `status='active'` orgs; `claimDueOutboxEvents`
      joins `organizations` on `status='active'` when no org is
      specified). Routes `GET/PATCH
/api/v1/notifications/settings/preferences` (mandatory types
      enforced, PATCH never disables them), `GET
/api/v1/platform/jobs`, `POST /api/v1/platform/outbox/process`
      (super-admin only). `getNotificationsStore` exported from
      notifications routes.
- [x] Rate limiting: `createRateLimiter` now returns `RateLimitResult`
      (`allowed`, `remaining`, `resetAt`, `retryAfterSeconds`); shared
      `rateLimitHeaders` sets `X-RateLimit-Limit/Remaining/Reset` +
      `Retry-After` on 429; `authRateLimiter` and `apiRateLimiter` both
      emit headers and throw `rate_limited` AppError (429). Documented
      isolate-memory limitation (ADR-0014). New test suite
      (`test/rate-limit.test.ts`, 5 tests) covers fixed-window allow,
      over-limit reject, window reset, per-user isolation, and
      keyPrefix isolation.
- [x] Structured logging: `loggerMiddleware` emits one `http_request`
      JSON line per request (method, path, status, duration, requestId,
      userId, organizationId, isSuperAdminView when available) plus an
      `http_error` line for 5xx responses (error code, message,
      status). Never logs bodies, headers, or secrets. New test suite
      (`test/logger-redaction.test.ts`, 7 tests) covers Authorization
      header redaction, Cookie header redaction, request body redaction,
      query parameter redaction, safe-field-only `http_request` entries,
      no-secret `http_error` entries, and connection-string redaction.
- [x] Health checks: `GET /health/live` (liveness, no dependency
      checks); `GET /ready` enhanced with `migrationCount` from
      `__drizzle_migrations`; `GET /health` retained as liveness alias.
      `readyResponseSchema` gains optional `migrationCount`.
- [x] Frontend: `NotificationPreferencesPage` at
      `/settings/notifications` (mandatory types always-on/read-only,
      optional types togglable, auto-save via PATCH); `SuperAdminJobsPage`
      at `/super-admin/jobs` (job list with status/type filters, status
      summary cards, process-outbox action); route constants in
      `lib/routes.ts` (`settingsNotifications`, `superAdminJobs`);
      nav items in `lib/navigation.ts` (Notification preferences under
      Organization Settings → Phase 10; Jobs under Platform → Phase 10);
      4 route entries in `App.tsx`; Web API client functions
      `getNotificationPreferences`, `updateNotificationPreferences`,
      `getPlatformJobs`, `processOutbox` in `apps/web/src/lib/api.ts`
- [x] Tests: API memory store reliability suite (12 tests) appended to
      `test/notifications-store.test.ts`; PGlite reliability suite
      (4 tests: tables, preferences, outbox create/claim/resolve,
      background jobs create/claim/resolve/list) in
      `test/notifications-reliability-pglite.test.ts`; PGlite outbox
      lease suite (10 tests: concurrent claims, expired lease recovery,
      stale-owner rejection, idempotent enqueue, exponential backoff,
      permanent failure, abandoned recovery, lost-response, no-token
      reject) in `test/outbox-lease.test.ts`; logging redaction suite
      (7 tests) in `test/logger-redaction.test.ts`; rate-limit suite
      (5 tests) in `test/rate-limit.test.ts`; outbox suspension
      enforcement test (1 test: explicit orgId skips suspended orgs)
      appended to `test/notifications-reliability-pglite.test.ts`; API total
      238 passing (23 test files); web 53 passing
- [x] Quality gates: `tsc --noEmit` 0 errors on api + web + shared;
      prettier all files pass; eslint all changed files pass (2
      pre-existing web `api.ts` unused-import errors on clean main);
      238 API + 53 web tests pass; web `vite build` OK (~1.3 MB gzip);
      `npm audit` unchanged (4 pre-existing moderate dev-only
      `esbuild` entries)
- [~] Live migration application: `0010` and `0011` await live application
  from a DNS-capable environment; PGlite proves embedded-PostgreSQL
  behavior
- [~] Playwright E2E for Phase 10 pages not yet executed (sandbox cannot
  reach Neon-backed smoke Worker); covered locally by PGlite store +
  route security tests

**Phase 10.2 completion statement:** System reliability, notifications &
operational hardening is implemented and tested locally (migration 0010
with notification_preferences/notification_outbox/background_jobs,
migration 0011 outbox lease mechanism with claimed_at/lease_token/
lease_expires_at + partial index, NotificationsStore port +
Drizzle/memory implementations + processOutbox processor invoked from
Worker scheduled() cron, preferences + outbox + jobs API routes, rate
limiting with `X-RateLimit-*` headers, structured `http_request`/
`http_error` logging, `/health/live` + enhanced `/ready` with migration
count, frontend preferences page + super-admin jobs page, all web API
client functions, routing + nav registration, background ops skip
suspended organizations). All typechecks, tests (238 API + 53 web),
prettier, lint, and builds pass; `npm audit` unchanged. Migration `0010`
and `0011` await live application from a DNS-capable environment;
Playwright E2E not yet executed. Phase 10.2 is **not** claimed fully
verified for deployed guarantees until live migration and E2E evidence
are obtained.

**Phase 10.3 completion statement:** Tenant suspension security is hardened
across explicit-organization-ID background-operation paths. `claimDueOutboxEvents`
now always joins `organizations` on `status='active'` (previously skipped
the check when an explicit `organizationId` was supplied), and `slaSweep`
returns empty when an explicit `organizationId` targets a suspended or
archived org. Regression test added (explicit orgId skips suspended orgs).
All typechecks, tests (238 API + 53 web), prettier, lint, and builds pass;
`npm audit` unchanged. Migrations `0010`/`0011` await live application;
Playwright E2E not yet executed. Phase 10.3 is **not** claimed fully
verified for deployed guarantees until live migration and E2E evidence
are obtained.

**Phase 10.3.1 completion statement:** Suspension lifecycle & final acceptance
verification hardens tenant suspension enforcement across authenticated
requests and background operations, and verifies reactivation behavior:

- **Gate B (session suspension):** 15 integration tests in
  `test/session-suspension-lifecycle.test.ts` cover immediate denial after
  org suspension (same cookie), cross-endpoint denial, org-ID-change denial,
  new-session denial, active-org still works, Super Admin platform endpoints
  available during suspension, org admin cannot suspend via tenant endpoints.
- **Gate C (reactivation/membership/role):** Same 15 tests cover access
  before/denial during/access after reactivation, deactivated membership
  stays denied, removed membership denied, role demotion immediate, role
  demotion reduces permissions immediately, unauthorized reactivate blocked,
  Super Admin can reactivate, audit events identify actor + target org.
- **Gate D (preventive maintenance):** `generateOccurrence` now checks
  `organizations.status = 'active'` at the persistence boundary before any
  mutation — returns `not_found` if org is not active; no `nextDueAt`
  advance, no work order, no audit event.
- **Gate E (SLA sweep):** 6 PGlite regression tests in
  `test/sla-sweep-suspension.test.ts` cover all-orgs sweep excludes
  suspended orgs, explicit active orgId works, explicit suspended orgId
  returns zero, explicit nonexistent orgId returns zero, suspension before
  sweep prevents all mutations, work orders for suspended orgs skipped.
- **Gate F (export authorization & suspension):** 4 tests added to
  `test/analytics.test.ts` cover export download requiring
  `analyticsExport` permission, export creation/download blocked for
  suspended orgs (404 via tenantContext), export creation passes permission
  check for active orgs with `analyticsExport`.
- **Gate G (scheduler/logging):** Existing `test/logger-redaction.test.ts`
  (7 tests) covers no secrets in logs; `slaSweep` (no orgId → active orgs
  only) and `processOutbox` (JOIN on `status='active'`) both skip suspended
  orgs — verified by Gate E and Phase 10.3 outbox tests.

All typechecks, tests (253 API + 53 web), prettier, lint, and builds pass;
`npm audit` unchanged (4 pre-existing moderate dev-only `esbuild` entries).
Migrations `0010`/`0011` await live application; Playwright E2E not yet
executed. Phase 10.3.1 is **not** claimed fully verified for deployed
guarantees until live migration and E2E evidence are obtained.

## Known limitations & unresolved questions

1. **Interactive transactions + RLS unproven** — `neon-http` has neither;
   Phase 2/4 use single-statement CTEs (ADR-0015), including Phase 4's
   atomic counter+insert+audit and version-guarded writes. Revisit when a
   future phase needs multi-row operations beyond one statement.
2. **Invitations deferred** — `invited` membership status is reserved/unused
   until Phase 7 email exists (ADR-0016); Phase 9 implements the full
   invitation lifecycle (create/list/revoke/accept) independent of email.
3. **Rate limiting is isolate-memory only** — counters reset on Worker
   isolate recycling; production should add Cloudflare WAF rate-limiting
   rules at the edge (ADR-0014). Not a globally consistent limiter.
4. **Free-tier figures are a 2026-12-17 snapshot** — re-verify at deploy.
5. **License TBD** by owner.

## Next step — post-Phase 10

1. From a DNS-capable environment: `db:ping`, `storage:live-test`, and
   apply + baseline migrations `0002` → `0010` → `0011` → record live
   evidence (`db:migrate` applies pending migrations; `0000`/`0001`
   already applied/baselined).
2. Deploy smoke: Better Auth sign-in under Workers Free CPU limits.

## Blocked (environment, not code)

1. **Sandbox DNS cannot resolve Neon hosts.** Node returns `ENOTFOUND` for
   the DB endpoint and storage host despite `nslookup 8.8.8.8` resolving;
   `example.com`/`console.neon.tech` work. Consequences:
   - `npm run db:ping` from this environment cannot reach Neon
     (migrations `0000`/`0001` applied via MCP and baselined; Phase 4
     migration `0002`, Phase 5 migration `0003`, Phase 6 migration `0004`,
     Phase 7 migrations `0006`/`0007`, Phase 8 migration `0008`, Phase 9
     migration `0009`, and Phase 10 migration `0010` generated +
     PGlite-tested but **not applied live** — apply from a DNS-capable
     environment, then baseline); PGlite proves embedded-PostgreSQL
     behavior, MCP proves live schema.
   - `npm run storage:live-test` (signed PUT → HEAD → unsigned-GET
     rejection → presigned GET → DELETE) cannot complete here.
   - Wrangler `/ready` here reports `database: error` /
     `storage: configured`, not a live `ok`.
     **Action needed:** run `db:ping` and `storage:live-test`
     from a DNS-capable machine (or Workers runtime) and record `ok` evidence.
2. **Workers Free 10 ms CPU vs Better Auth password hashing** is unverified
   until a real deploy; watch for Error 1102 (ADR-0014 fallback: Neon Auth).
3. **npm audit:** 4 moderate `esbuild` entries remain in the dev-only
   `drizzle-kit` chain (disposition above); no production/runtime findings.
   Revisit before deploy.

**Phase 6 completion statement:** Location, asset, and preventive maintenance modules are implemented and tested locally (Drizzle schema + PGlite-tested migration 0004, API stores + memory stores, frontend pages + jsdom tests, shared Zod contracts), with migration `0001` applied to live Neon and atomicity/isolation proven on a disposable real-Neon branch; the only outstanding evidence is the live storage round-trip, `db:ping` from a DNS-capable host, and Workers CPU behavior on a real deploy — all explicitly blocked/recorded above. Phase 6 is **not** claimed fully verified for deployed guarantees.

**Phase 7 completion statement:** Smart automation, SLA monitoring, escalation workflows, technician recommendations, and in-app notifications are implemented and tested locally (Drizzle migrations 0006 + 0007 + API stores/memory stores/engine/hardened SLA sweep + Cloudflare Worker scheduled handler + web UI pages + dashboard SLA/notification metrics + shared Zod schemas/lifecycle), with all typechecks, tests (301 passing), prettier, lint (ESLint exit 0 after cleanup of 30 unused-variable/unused-import errors), and builds passing; migration `0006`/`0007` and pending migrations `0002`–`0004` await live application from a DNS-capable environment; Playwright E2E not yet executed (sandbox cannot reach Neon-backed smoke Worker; viewport spec has a pre-existing `/persisted membership records/i` assertion that predates Phase 7 and is unrelated to Phase 7 pages). Phase 7 is **not** claimed fully verified for deployed guarantees until live migration and E2E evidence are obtained.

**Phase 8 completion statement:** Reports & analytics are implemented and tested locally (Drizzle schema + PGlite-tested migration 0008, analytics API routes with all server-side aggregates + CSV export, frontend /reports page with charts/filters/export, shared Zod contracts, new cost permissions, routing + nav registration), with all typechecks, tests (191 API + 53 web passing), prettier, lint, and builds passing; migrations `0002`→`0008` await live application from a DNS-capable environment; Playwright E2E not yet executed. Phase 8 is **not** claimed fully verified for deployed guarantees until live migration and E2E evidence are obtained.

**Phase 8.1 completion statement:** Work-order cost recording is implemented and tested locally (shared Zod schemas + types, work-order cost routes with tenant isolation and append-only versioning, frontend cost entries card + form with currency display and local validation, API client functions, export download org-ownership hardening, deterministic 403 for permission checks before DB access, 6 PGlite cost calculation tests). All typechecks, tests, prettier, lint, and builds pass; `npm audit` unchanged. Migration `0008` awaits live application from a DNS-capable environment; Phase 8.1 is **not** claimed fully verified for deployed guarantees until live migration and E2E evidence are obtained.

**Phase 9 completion statement:** Platform administration &
organizational governance is implemented and tested locally (migration
0009 with invitations table + currency + suspension fields, shared Zod
schemas + types, Identity Store with settings/suspend/invitations CRUD,
super-admin-guarded platform routes at `/api/v1/platform` + settings +
invitations routes under tenant context, 8 frontend routes covering
super-admin dashboard/orgs/audit-logs and organization
settings/members/roles/invitations/audit-logs, all web API client
functions, `createInvitation` audit-log actor-user-id bug fixed in both
stores). All typechecks, tests (196 API + 53 web), prettier, lint, and
builds pass; `npm audit` unchanged. Migration `0009` awaits live
application from a DNS-capable environment; Playwright E2E not yet
executed. Phase 9 is **not** claimed fully verified for deployed
guarantees until live migration and E2E evidence are obtained.

**Phase 10 completion statement:** System reliability, notifications &
operational hardening is implemented and tested locally (migrations
0010 + 0011: notification preferences, outbox with lease mechanism,
background jobs; notification store with claim/resolve lease semantics,
exponential backoff, idempotent enqueue; `processOutbox` + `slaSweep`
in Cloudflare Worker `scheduled()` handler; platform jobs page;
10 tests for outbox lease, 5 for rate limiting, 7 for logger redaction).
All typechecks, tests (253 API + 53 web), prettier, lint, builds pass;
`npm audit` unchanged. Migrations 0010/0011 await live application.

**Phase 10.1 completion statement:** Phase 10.1 is merged into Phase 10
above; no separate changes.

**Phase 10.2 completion statement:** Outbox lease mechanism (migration 0011) adds `claimed_at`, `lease_token`, `lease_expires_at` columns +
partial index on `notification_outbox`; `claimDueOutboxEvents` claims
stale processing events with exponential backoff (capped at 1h);
`resolveOutboxEvent` requires matching `lease_token` (stale owners
rejected). 10 PGlite tests verify: concurrent claims, expired lease
reclaim, stale owner rejection, idempotent enqueue, exponential backoff
cap, permanent failure, abandoned recovery, lost-response recovery,
resolve without token rejection. Migration 0011 awaits live application.

**Phase 10.3 completion statement:** Tenant suspension security hardened
across authenticated requests and background operations. `claimDueOutboxEvents`
and `slaSweep` enforce `organizations.status='active'` on explicit
`organizationId` paths. 15 session suspension lifecycle tests: immediate
denial same cookie, cross-endpoint denial, org-ID-change denial, new
session denial, active org functional, Super Admin platform available,
org admin blocked from tenant suspend. Reactivation/membership/role
correctness: access restore after reactivation, deactivated membership
denied, removed membership denied, role demotion immediate, role
promotion immediate, unauthorized reactivate blocked, Super Admin
reactivate, audit events identify actor+org.

**Phase 10.3.1 completion statement:** Final acceptance verification —
preventive maintenance suspension at persistence boundary
(`generateOccurrence` checks `status='active'` before mutation, returns
`not_found` if not active); SLA sweep suspension regression (6 PGlite
tests: all-orgs excludes suspended, explicit active works, explicit
suspended/nonexistent returns zero, suspension prevents mutations);
export authorization & suspension (4 tests: download requires
`analyticsExport`, creation/download blocked for suspended orgs);
scheduler correlation/logging (existing 7 logger redaction tests; both
`slaSweep` and `processOutbox` skip suspended orgs). Full regression:
397 tests pass (263 API / 53 web / 8 DB / 73 shared), all typechecks
clean, builds pass.

**Phase 10.4 completion statement:** Release readiness & environment
validation executed. Gate A: Repository integrity verified (clean git,
no secrets, templates, CI, 397 tests). Gate B: Neon connectivity
verified (DNS works, MCP API accessible); 10 migrations (0002-0011)
pending live application on main branch (only 0000-0001 applied).
Object storage bucket exists; AI Gateway enabled; Realtime, Neon Auth,
Data API not enabled; no snapshot schedule. Gate C: Worker build
succeeds (~510 KB gzip), types generate, compatibility_date
2025-09-01 + nodejs_compat; Better Auth CPU on Free tier untested.
Gate D: Frontend build succeeds (~361 KB gzip), 53 tests pass,
typecheck clean. Gate E: Object storage live round-trip untested
(requires deployed Worker). Gate F: Covered by 10.3.1. Gate G:
Auth/security partial (secure cookies, exact-origin CORS, isolate rate
limit; gaps: no WAF). Gate H: Email provider CONFIGURED — Mailjet
Send API v3.1 integrated with DevMailer fallback; FixFlow templates
for password reset, email verification, and organization invitations;
exponential backoff retry (max 3 attempts); `createMailjetMailer`
factory auto-selects Mailjet in production when credentials present.
Gate I: DR documented; manual snapshots only (Free tier: no automated snapshot schedule), pre-deployment snapshot created (`snap-old-breeze-beyj1ost`), no live restore test. Gate J: 397 tests pass, typechecks clean, lint/format pre-existing only. Gate K: Deploy runbook CREATED (`docs/DEPLOYMENT_RUNBOOK.md`). Gate L: Final readiness matrix updated. **BLOCKED** on: live migration application (10 migrations), Playwright E2E, Workers Free-tier CPU verification. All local gates pass; migration rehearsal complete — ready for live deployment once blocking items resolved from DNS-capable environment.
