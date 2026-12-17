# Development Roadmap

Phases are sequential gates: a phase is complete only when its acceptance
criteria pass. Durations are effort-relative (S/M/L), not calendar promises.

## Phase 0 — Product foundation & architecture ✅ (this phase)

**Objectives:** Inspect repo; decide stack; document product, architecture,
DB, RBAC, API, security, storage, design system, roadmap.
**Scope:** Documentation only + minimal scaffolding (`.gitignore`,
`.env.example`). No application code.
**Acceptance:** All 14 required docs exist and cross-reference consistently;
storage provider verified against official docs; Phase 1 prerequisites
explicit. **Status: complete** (see IMPLEMENTATION_STATUS.md).

## Phase 1 — Project setup & infrastructure (next)

**Objectives:** Runnable skeleton: monorepo, web, API, DB tooling, CI.
**Scope:** npm workspaces (`apps/web`, `apps/api`, `packages/shared`,
`packages/db`); Vite+React+TS (strict); Tailwind + shadcn/ui base
components themed with DESIGN_SYSTEM tokens; Hono Worker hello-world +
`/health`; Drizzle config + empty migration chain; ESLint/Prettier;
Vitest smoke tests; Wrangler Pages/Workers configs; GitHub Actions
(typecheck/lint/test/build); Neon project **in a supported storage
region** + dev branch; private bucket `fixflow-attachments` created (or
documented deferred-to-Phase-4 with local adapter); presigning spike
(ARCHITECTURE §10.1) result recorded in DECISIONS.md.
**Dependencies:** Phase 0. **DB changes:** tooling only (no product tables).
**Security:** secrets via env/Wrangler secrets; `.env.example` complete;
CORS allow-list stub; security headers stub.
**Testing:** typecheck+lint+unit smoke in CI; worker boots locally via
Wrangler; web builds.
**Acceptance:** Fresh clone → `npm install` → `npm run dev` serves web +
API locally; CI green; Neon project region recorded; presign spike passes
or fallback signer chosen. Exit gate for Phase 2.

## Phase 2 — Authentication & authorization

**Status:** Implemented locally (2026-12-16; backend `8db1732` + frontend
Gate F). Decisions ADR-0014/0015/0016. Outstanding evidence: live migration
`0001` application + Workers CPU smoke (sandbox DNS) — see
IMPLEMENTATION_STATUS.
**Objectives:** Real identities, sessions, tenancy, RBAC enforcement.
**Scope:** Better Auth spike → managed/self-hosted decision (ARCH §7);
users/memberships/roles/permissions/user_roles/role_permissions/orgs/
settings tables + seeds; auth endpoints; tenant + permission middleware;
CSRF; rate limiting on auth; audit service skeleton; RLS spike decision;
admin seed (first Super Admin + demo org with all five roles).
**Dependencies:** Phase 1. **DB:** entities 1–7, 27–28 (+ audit 26).
**Testing:** auth flows, permission matrix tests, tenant-isolation tests
(cross-tenant 404s), session revocation on suspension.
**Acceptance:** Demo org users can sign in per role; unauthorized/cross-
tenant requests proven rejected by tests; spike decision recorded.

## Phase 3 — Main application UI & dashboard shell

**Objectives:** App frame + role-aware navigation; dashboard v1.
**Scope:** Layout (sidebar/topbar/drawer), theme system (light/dark/system),
routing, TanStack Query client, error/toast system; pages: dashboard
(stats widgets backed by real counts), request list (read-only shell),
profile/org switcher; empty/loading/error states; responsive pass 320px+.
**Dependencies:** Phase 2. **API:** session/me, organizations mine,
dashboard aggregate endpoint(s), notifications count stub.
**Testing:** component tests, navigation tests, responsive smoke
(Playwright mobile+desktop), a11y checks (axe) on shell.
**Acceptance:** Each role lands on a coherent dashboard; no horizontal
overflow at 320px; dark theme verified.

## Phase 4 — Maintenance request management

**Objectives:** Full request lifecycle (requester ↔ facility manager).
**Scope:** Categories, locations CRUD; request create (RHF+Zod shared
schemas), attachments via storage port (Neon adapter), comments +
visibility, timeline/history, transitions (submit/review/approve/reject/
return/cancel/verify), numbering, SLA policy assignment (fields only;
engine in Phase 7), notifications on transitions.
**Dependencies:** Phase 3. **DB:** locations, maintenance_categories,
sla_policies, requests, attachments, comments, history.
**Testing:** lifecycle integration tests, upload validation tests
(type/size/magic bytes), ownership tests.
**Acceptance:** Requester submits with photos → manager approves →
requester verifies a completed request (verification allowed pre-WO for
simple requests closed without work order — Phase 4 defines the exact
short-circuit states); timeline complete.

## Phase 5 — Work orders & technician management

**Objectives:** Execution arm: conversion, assignment, field work records.
**Scope:** Technicians + skills; work orders (create/convert), assignments
ledger + accept/reassign, transitions (schedule→…→verify), labor +
materials, WO comments/attachments, technician queue ("my work"),
workload views.
**Dependencies:** Phase 4. **DB:** technicians, skills, technician_skills,
work_orders, assignments, comments, labor, materials.
**Testing:** conversion idempotency, assignment rules, technician
row-level access tests, labor/material validation.
**Acceptance:** Approved request → WO → technician completes with evidence
→ verification closes both; workload per technician visible to managers.

## Phase 6 — Assets & preventive maintenance

**Objectives:** Asset registry depth + scheduled recurring work.
**Scope:** Asset categories + assets CRUD/history; maintenance_schedules;
cron generation of requests/WOs (idempotent); asset detail maintenance
timeline.
**Dependencies:** Phase 5. **DB:** asset_categories, assets,
maintenance_schedules.
**Testing:** schedule generation idempotency, asset history aggregation.
**Acceptance:** Overdue PM generates work on schedule; asset history shows
full story.

## Phase 7 — Automation engine & notifications

**Objectives:** Deterministic rules + complete notification system.
**Scope:** automation_rules CRUD + test endpoint; rule evaluation on
submit (category/priority defaults, assignment suggestion); SLA sweep
cron (breach warnings, escalations, overdue alerts); email port
(`EmailProvider` interface + one optional provider adapter only if a
no-card free option verifies — otherwise in-app only, documented);
notification preferences minimal (on/off per type per org).
**Dependencies:** Phases 4–6. **DB:** automation_rules, notifications
(retention job).
**Testing:** rule unit tests (pure functions), SLA sweep integration,
duplicate-escalation prevention.
**Acceptance:** Configured rules demonstrably change triage outcomes;
SLA breach produces exactly one escalation; rules auditable with reasons.

## Phase 8 — Analytics & reporting

**Objectives:** Insight layer on trustworthy lifecycle data.
**Scope:** Dashboard analytics endpoints (volume, resolution time, cost,
SLA compliance, technician performance, asset trends); Recharts views;
CSV exports (permission-gated, formula-injection-safe); admin usage
banner (storage/egress nearing caps).
**Dependencies:** Phase 7. **DB:** indexes for aggregations; no new tables
expected.
**Testing:** aggregation correctness fixtures, export permission tests.
**Acceptance:** Numbers reconcile against raw tables in tests; exports
respect tenant+permission.

## Phase 9 — Production hardening & deployment

**Objectives:** Launchable, operable v1 on free tiers.
**Scope:** Custom domain(s) + HSTS; WAF/rate-limit tuning; full E2E suite
(registration→verification golden path, Playwright); restore drill
(pg_dump + PITR + storage caveats runbook); free-tier exhaustion runbook;
audit retention/export job; dependency audit clean; accessibility pass;
performance pass (budgets); DECISIONS/CHANGELOG finalization; release v1.0.
**Dependencies:** Phase 8. **Testing:** E2E green in CI, staging deploy on
preview branches, load smoke within free budgets.
**Acceptance:** Fresh org onboards end-to-end in staging via runbook with
no code changes; known-limitations list published in IMPLEMENTATION_STATUS.

## Phase 10 — System reliability, notifications & operational hardening

**Objectives:** Observable, resilient operations platform with user-controlled
notification preferences, durable outbox, background job tracking, improved
rate limiting, structured logging, and enhanced health checks.
**Scope:** Migration `0010` (`notification_preferences`, `notification_outbox`,
`background_jobs`); `NotificationsStore` port + Drizzle/memory
implementations + `processOutbox` processor; preferences + outbox + jobs
API routes (`/notifications/settings/preferences`, `/platform/jobs`,
`/platform/outbox/process`); rate limiting with `X-RateLimit-*` headers
and `Retry-After`; structured `http_request`/`http_error` JSON logging;
`GET /health/live` + enhanced `GET /ready` with migration count;
frontend `/settings/notifications` preferences page + `/super-admin/jobs`
page; web API client functions; routing + nav registration.
**Dependencies:** Phase 9. **Testing:** PGlite store tests + memory store
tests + API route tests + frontend jsdom tests; E2E blocked by sandbox DNS.
**Acceptance:** All typechecks, prettier, eslint, vitest pass; web
`vite build` OK; migrations PGlite-tested; docs updated
(IMPLEMENTATION_STATUS Phase 10 section).

## Cross-phase rules

- No phase starts before its predecessor's acceptance gate (spikes inside
  a phase are time-boxed and recorded, not silent scope creep).
- Every phase: migrations reviewed, tenant-isolation tests for new tables,
  audit rows for new mutations, docs updated (CHANGELOG + STATUS).
- AI automation remains out of scope through Phase 10; the automation
  module's interface is the isolation boundary if revisited later.
