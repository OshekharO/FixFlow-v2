# Decision Log (ADR-lite)

## ADR-0001 — Modular monolith, two deployables (2026-12-16)

Frontend on Cloudflare Pages + one Hono API on Workers; internal modules,
no microservices, no SSR. Rationale: transactional lifecycle integrity,
tiny team, free-tier operability. Revisit only with measured need.

## ADR-0002 — Monorepo with shared contracts (2026-12-16)

npm workspaces: `apps/web`, `apps/api`, `packages/shared` (Zod schemas +
permission constants), `packages/db` (Drizzle schema/migrations). Shared
schemas are the API contract for both sides.

## ADR-0003 — Multi-tenancy: shared DB + organization_id (2026-12-16)

Every tenant table carries `organization_id`; tenant context resolved
server-side from membership (never client-trusted); queries always
org-scoped; cross-tenant hits 404. Composite FKs on high-risk relations.
RLS (`SET LOCAL app.org_id`) evaluated as defense-in-depth in Phase 2 —
not a substitute for app-level scoping. Database-per-tenant rejected for v1.

## ADR-0004 — Authorization is permission-based (2026-12-16)

Endpoints require `resource.action` permissions; seeded roles
(super_admin, org_admin, facility_manager, technician, requester) are
data. Ownership rules (own requests, assigned WOs) enforced in handlers.
Detail: ROLE_PERMISSIONS.md.

## ADR-0005 — Auth via Better Auth, hosting decided by spike (2026-12-16)

Managed (Neon Auth) preferred if it runs correctly behind Workers Free
limits and links to our membership tables; otherwise self-hosted on
Workers with Drizzle adapter. Bespoke auth rejected. Password-hashing cost
under the 10 ms Worker CPU budget is the deciding constraint (Phase 2).

## ADR-0006 — File storage: Neon Object Storage, private, presigned (2026-12-16)

Verified 2026-12-16: 5 GB/project free, S3 subset, ≤5 GiB single /
≤10 GiB multipart, regions aws-us-east-2/‑1, eu-central-1, ap-southeast-1
only. Bytes move browser↔storage directly via short-lived presigned URLs;
Worker only authorizes + signs + verifies. `AttachmentStorage` port with
Neon + local-dev adapters; R2 is the documented future adapter (excluded
now: payment-card verification unavailable). BYTEA rejected. Phase 1
preconditions: project in a supported region; presigning spike
(@aws-sdk vs minimal SigV4 in Workers). Full analysis: STORAGE_STRATEGY.md.

## ADR-0007 — Lifecycle via transition endpoints (2026-12-16)

Status never edited directly; `POST …/transitions` validates state,
permission, and payload, then writes history + audit + notifications in
one transaction. Optimistic concurrency via expected-status → 409.

## ADR-0008 — Automation is deterministic rules (2026-12-16)

Configurable rules (category, priority, assignment suggestion, SLA
escalation) as pure functions over plain data; every automated decision
records rule id + reason in history metadata. AI: out of scope for v1,
isolated behind the automation module if ever added.

## ADR-0009 — Workers Free constraints shape the design (2026-12-16)

100k req/day and 10 ms CPU per invocation (Cloudflare docs, Dec 2026):
thin handlers, no byte proxying, no websockets in v1 (polling),
≤5 cron triggers budgeted (SLA sweep, retention, digests).

## ADR-0010 — No global serial for human numbers (2026-12-16)

Per-org `REQ-…`/`WO-…` numbers unique per organization; allocation
mechanism (counter row vs sequence) finalized in Phase 4/5. UUIDs remain
the API/DB identity.

## ADR-0011 — neon-http driver for Phase 1 (2026-12-16)

Workers use `@neondatabase/serverless` HTTP driver via Drizzle (`neon-http`):
single-statement queries over HTTPS, no WebSocket needed on the Free plan.
Trade-off: no interactive multi-statement transactions — lifecycle
transitions (ADR-0007) need atomicity, so the Phase 2 spike must prove
either `neon` websocket driver in Workers or single-statement/batch
equivalents before Phase 4. RLS `SET LOCAL` likewise deferred to that spike.

## ADR-0012 — Custom zero-dependency SigV4 signer (2026-12-16)

Presigning uses a small WebCrypto SigV4 implementation in
`apps/api/src/services/storage/sigv4.ts` instead of `@aws-sdk/client-s3`.
Rationale: Workers Free bundle/CPU budget (ADR-0009); we only need presign
PUT/GET + signed HEAD/DELETE against Neon's path-style S3 subset.
Verified by unit tests with mocked fetch and a real presigned URL generated
by the Worker; full live round-trip pending a DNS-capable run (see
IMPLEMENTATION_STATUS).

## ADR-0013 — Vendored shadcn-style UI primitives (2026-12-16)

`button`/`card`/`badge` copied into `apps/web/src/components/ui/` as
vendored shadcn-style components (cva + Radix Slot where needed) rather
than an npm UI kit. Keeps bundle and deps small; ownership allows the
design-system tokens in `DESIGN_SYSTEM.md` to govern. More primitives are
vendored only when a phase needs them.

## ADR-0014 — Self-hosted Better Auth on Workers (supersedes ADR-0005 default, 2026-12-16)

Verified against current official docs (2026-12-16): Better Auth officially
supports Cloudflare Workers with `nodejs_compat`, an HTTP-based DB driver
(ours: `neon-http` — compliant, no persistent pools), `CF-Connecting-IP` for
rate-limit keys, and secrets via `process.env` (compat date ≥ 2025-04-01;
ours is 2025-09-01, plus explicit `nodejs_compat` flag). Workers Free CPU is
still **10 ms** (Cloudflare limits docs, checked 2026-12-16); password
hashing cost under that budget is the main residual risk — auth endpoints are
low-frequency, isolates have burst flexibility, and Error 1102/`exceededCpu`
monitoring is the tripwire. Fallback if 1102s appear in production: Neon Auth
(managed Better Auth) behind the same session-validation interface.
Self-hosted chosen now because it needs no extra vendor account, keeps
identity tables in our Drizzle schema, and matches the ADR-0005 default.

Session/cookie/CSRF design: server-side sessions in Postgres (Better Auth),
`HttpOnly` cookies, `Secure` in production, 7-day absolute expiry + 24 h
sliding renewal, cookie cache **disabled** (revocation must be immediate),
deactivated users/memberships checked live per request. `SameSite=Lax` in
same-site deployments (dev proxy, custom domain); `SameSite=None; Secure`
only for cross-site Pages↔Workers production origins, compensated by strict
Origin allow-listing (Better Auth `trustedOrigins` + our origin guard on all
mutating `/api/v1` calls). No tokens in `localStorage`. Email delivery is NOT
configured in Phase 2: reset/verification mail goes to a dev-only transport
(non-production logs the link locally); production requires an email provider
(Phase 7) — endpoints never pretend mail was sent in production.

## ADR-0015 — Atomicity via single-statement writes; RLS not enabled (2026-12-16)

`neon-http` has no interactive transactions and no session to `SET LOCAL` on,
so classic `db.transaction()`/RLS context is unavailable on this driver.
Verified alternative used for all multi-table Phase 2 writes (org + owner
membership, role change + audit, last-owner guard): **one SQL statement**
with data-modifying CTEs — Postgres executes a single statement atomically,
so rollback semantics hold without an interactive transaction. Atomicity is
proven by a PGlite integration test running the real migration + CTE shape.
RLS is **not** enabled: policies without a trustworthy per-request context on
a pooled HTTP driver would be misleading. Primary boundary remains
server-side tenant-scoped queries via tenant middleware (ADR-0003). Revisit
the WebSocket driver + RLS only if a future phase proves a need that CTEs
cannot meet. Live-Neon transaction proof remains blocked by sandbox DNS.

## ADR-0016 — Phase 2 roles are code-seeded templates; single role per membership (2026-12-16)

Phase 0 designed `roles`/`permissions`/`role_permissions`/`user_roles`
tables with multi-role memberships. Phase 2 implements the same permission
matrix as typed constants in `packages/shared` (`PERMISSIONS`,
`ROLE_PERMISSIONS`) with one role column on `organization_memberships`.
`super_admin` is a platform flag on the user (`platform_role`), never an org
role and never grantable via org endpoints. Migration path to Phase 3:
add `user_roles` and backfill from `memberships.role`; custom roles and the
seed tables land with the Phase 3 identity-admin UI. Invitation tokens are
likewise deferred (needs the Phase 7 email provider); `invited` membership
status is reserved but unused in Phase 2.

## ADR-0017 — Phase 4 requests: controlled categories, audit-log timeline, atomic numbering (2026-12-16)

Phase 4 implements `maintenance_requests` as a persisted module without
reopening the Phase 0 taxonomy tables. Reconciliation choices, recorded
because DATABASE_DESIGN.md §11-16 describe a broader shape:

- Category is a controlled shared enum (`general`, `plumbing`,
  `electrical`, `hvac`, `appliance`, `building`, `cleaning`, `safety`,
  `grounds`, `other`), not a per-org `maintenance_categories` table.
  Customizable categories arrive with locations/assets work; changing the
  enum later is a migration plus a shared-schema change, no API break.
- No `request_status_history` table. The append-only `audit_logs` rows for
  the request (`entity_type='maintenance_request'`) are the single
  activity/audit source (created/updated/priority_changed/assigned/
  assignee_removed/status_changed/comment_added), written in the same
  CTE statement as each mutation (ADR-0015). Comment audit metadata
  carries only comment id + visibility, never the body. A dedicated
  history table can be derived from these rows later if Phase 7/8
  automation needs richer transition payloads.
- Numbering: per-org counter row `organization_request_counters`,
  allocated by atomic upsert `INSERT ... ON CONFLICT DO UPDATE ...
RETURNING` inside the creation CTE, formatted `REQ-` + zero-padded
  six-digit sequence, backed by `UNIQUE(organization_id, number)`.
- Enum shorthand from Phase 0 (`normal`/`urgent`/`resolved`/`closed`)
  maps onto the shipped shared enums (`medium`/`critical`/
  `completed_pending_verification`/`verified_closed`). `draft` stays
  reserved/unused and `work_order_created` stays reserved for Phase 5.
- No locations/assets FKs, attachments, SLA fields, or soft delete in
  Phase 4 (deferred per the roadmap split; see MAINTENANCE_REQUESTS.md).

## ADR-0018 — Phase 5 work orders: one per request, atomic conversion, append-only completions (2026-12-16)

Phase 5 (`docs/WORK_ORDERS.md`) extends the Phase 4 request lifecycle
with a work-order execution layer:

- One work order per approved request, enforced by
  `UNIQUE(organization_id, request_id)` (`request_id` NOT NULL in
  Phase 5; standalone/preventive work orders arrive in Phase 6).
  Conversion is a single CTE statement (ADR-0015): guarded request
  update `approved -> work_order_created`, conditional counter upsert
  (`SELECT FROM upd`, so duplicate losers consume no sequence),
  work-order insert, and both audit rows commit or roll back together.
  Retries are idempotent: `200` with the existing work order.
- Work-order statuses are the Phase 1 enum redefined to
  `open/assigned/in_progress/on_hold/completed_pending_verification/
verified_closed/cancelled` (the old `draft/scheduled/accepted`
  values were never used by code). Terminal states never reopen.
- Completion submissions are an append-only `work_order_completions`
  table (review outcome + rejection reason recorded on the submission),
  because rejection/resubmission must preserve evidence; audit metadata
  carries only ids, never summary/comment bodies (Phase 4 convention).
- Separation of duties: the assignee may not verify or reject their own
  completion even with `work_orders.verify`; source requesters keep
  their Phase 2 `work_orders.verify` grant scoped by visibility.
- Reassignment is allowed only from `open`/`assigned` (execution
  continuity); eligibility reuses the Phase 4 assignable role set.
  Technicians remain memberships with role `technician` (ADR-0016);
  the directory is derived, with counts from live assignments.
- One new permission key (`work_orders.cancel`, org_admin +
  facility_manager); internal work-order comments reuse
  `requests.view_internal_notes`. Per-org `WO-` counter is a sibling
  table (`organization_work_order_counters`) because
  `organization_request_counters` is locked by migration `0002`.
- Migrations `0002`/`0003` are generated and PGlite-tested only; live
  application remains pending (sandbox DNS limitation).

## Open decisions (owned by later phases, not blockers for Phase 0)

| Decision                                 | Phase | Default if time-box expires         |
| ---------------------------------------- | ----- | ----------------------------------- |
| Email provider                           | 7     | In-app notifications only           |
| OpenAPI generation (@hono/zod-openapi)   | 1     | Schemas only, docs by hand          |
| Cron cadence for SLA sweep               | 7     | Every 15 min (1 of 5 free triggers) |
| Roles tables / multi-role / custom roles | 3     | Code-seeded templates (ADR-0016)    |
| Invitations                              | 7     | No invitation endpoint (ADR-0016)   |
