# Database Design

PostgreSQL (Neon Free) via Drizzle ORM. UUID primary keys
(`gen_random_uuid()` / `crypto.randomUUID()` app-side), `timestamptz`
UTC timestamps (`created_at`, `updated_at` maintained by trigger/ORM),
soft-delete (`deleted_at`) only where record recovery matters (requests,
work orders, assets, users); hard delete elsewhere with FK `ON DELETE`
rules below. Every tenant-owned table has `organization_id` — see
ARCHITECTURE.md §4. This document is the Phase 0 design; exact Drizzle
schema lands in Phase 1/2 migrations.

## Conventions

- PK: `id uuid PRIMARY KEY`.
- Tenant FK: `organization_id uuid NOT NULL REFERENCES organizations(id)`
  on all tenant tables; listed as "Org" per entity.
- Unique constraints are per-organization where names/slugs could collide
  across tenants (e.g. `UNIQUE(organization_id, slug)`).
- Indexes: `(organization_id, …)` leading for tenant queries; status/date
  indexes for queues and SLA sweeps.
- Money: `numeric(12,2)` + `currency` is not stored per-row (org settings
  currency in Phase 5+ analytics; v1 costs are informational).
- Enums: Postgres enums for statuses/priorities (checked by DB), mirroring
  Zod enums in `packages/shared` (single source of truth, generated pair).

## Entities

### 1. organizations

Platform tenants. Columns: `id`, `name text NOT NULL`, `slug text UNIQUE
NOT NULL` (globally unique, URL-safe), `status enum(active, suspended,
archived) NOT NULL DEFAULT 'active'`, `created_at`, `updated_at`.
No `organization_id` (is the tenant). Deletion: archived only, never hard
deleted while children exist (FK RESTRICT).

### 2. users

Global identities (a person may belong to several organizations).
Columns: `id`, `email citext UNIQUE NOT NULL`, `name text NOT NULL`,
`avatar_key text NULL` (storage object key), `email_verified_at timestamptz
NULL`, `status enum(active, disabled) DEFAULT 'active'`, `last_login_at`,
timestamps. Credentials/sessions are owned by Better Auth (Phase 2 outcome,
ADR-0014): provider tables (`user`, `session`, `account`, `verification`)
live in this same DB via migration `0001`, with FixFlow extensions
`platform_role` (`user`/`super_admin`) and `deactivated_at` on the provider
`user` row — there is no separate FixFlow `users` table. Deletion:
anonymize (name/email scrambled, status disabled) to preserve audit history.

### 3. roles

Permission bundles. Columns: `id`, `organization_id NULL` (NULL = built-in
platform/system roles), `key text NOT NULL` (e.g. `super_admin`,
`org_admin`, `facility_manager`, `technician`, `requester`, or custom),
`name`, `description`, `is_system boolean DEFAULT false`, timestamps.
UNIQUE: `(organization_id, key)` with partial index for system roles
(`UNIQUE(key) WHERE organization_id IS NULL`).

### 4. permissions

Atomic capabilities. Columns: `id`, `key text UNIQUE NOT NULL`
(`resource.action`, e.g. `requests.create`, `work_orders.assign`),
`resource`, `action`, `description`. Seeded by migration; platform-owned
(no org). See ROLE_PERMISSIONS.md for the catalog.

### 5. role_permissions

M:N join. Columns: `id`, `role_id FK→roles ON DELETE CASCADE`,
`permission_id FK→permissions ON DELETE CASCADE`, UNIQUE(role_id,
permission_id). No org column (role carries it).

### 6. organization_memberships

User↔org link; the unit roles attach to. Columns: `id`, `organization_id
FK→organizations`, `user_id FK→users`, `status enum(active, invited,
suspended)`, `invited_at`, `joined_at`, timestamps. UNIQUE(organization_id,
user_id). Tenant middleware resolves this row per request.

### 7. user_roles

Columns: `id`, `membership_id FK→organization_memberships CASCADE`,
`role_id FK→roles`, UNIQUE(membership_id, role_id). Constraint (app +
trigger-checked): a membership's roles must belong to its org or be system
roles. Super-admin role is system-level (organization_id NULL) and may be
granted to any membership; it bypasses org scoping (audited).

### 8. locations

Self-referencing hierarchy. Columns: `id`, `organization_id`, `parent_id
FK→locations NULL`, `type enum(organization, building, floor, department,
room, area)`, `name`, `code text NULL` (org-unique where set), `description`,
`is_active boolean DEFAULT true`, timestamps. UNIQUE(organization_id, code)
partial where code IS NOT NULL. Delete: RESTRICT if children/requests
reference; deactivate instead.

### 9. asset_categories

Columns: `id`, `organization_id`, `name`, `description`, `is_active`.
UNIQUE(organization_id, lower(name)) via expression index.

### 10. assets

Columns: `id`, `organization_id`, `category_id FK→asset_categories`,
`location_id FK→locations NULL`, `name`, `asset_tag text NOT NULL`
(physical label; UNIQUE(organization_id, asset_tag)), `serial_number NULL`,
`manufacturer`, `model`, `purchase_date`, `purchase_cost numeric NULL`,
`warranty_expires_at`, `status enum(active, out_of_service, retired)`,
`notes`, timestamps.

### 11. maintenance_categories

Triage taxonomy (per org, customizable). Columns: `id`, `organization_id`,
`name`, `description`, `default_priority enum(low, medium, high, critical)
NULL`, `sla_policy_id FK→sla_policies NULL`, `is_active`, `sort_order int`.
UNIQUE(organization_id, lower(name)).

### 12. sla_policies

Columns: `id`, `organization_id`, `name`, `priority enum(...) NULL`,
`category_id FK NULL` (policy applies to priority and/or category;
most-specific wins — documented in automation), `response_hours numeric`,
`resolution_hours numeric`, `escalation_hours numeric NULL` (hours after
breach → escalate), `is_active`, timestamps.

### 13. maintenance_requests

Core entity. Columns: `id`, `organization_id`, `number text NOT NULL`
(human-readable per-org sequence, e.g. `REQ-1042`; UNIQUE(organization_id,
number) via org counter row or generated from sequence table — Phase 4
picks; never global serial alone), `requester_membership_id
FK→memberships RESTRICT`, `category_id FK NULL` (nullable until triage),
`location_id FK NULL`, `asset_id FK NULL`, `title`, `description`,
`priority enum(low, medium, high, critical)`, `priority_source
enum(manual, automated)`, `status enum(draft, submitted, under_review,
approved, rejected, cancelled, work_order_created, in_progress,
completed_pending_verification, verified_closed)`, `source enum(web, api,
preventive)`, `sla_policy_id NULL`, `sla_due_at timestamptz NULL`,
`requested_due_at date NULL`, `completed_at`, `verified_at`,
`verification_rating int NULL CHECK 1..5`, `verification_feedback text NULL`,
timestamps, `deleted_at NULL`.
Indexes: (org, status, created_at), (org, requester), (org, sla_due_at)
where status open. Composite FKs to locations/assets/categories via
(organization_id, …) where noted in ARCHITECTURE §4.

### 14. request_attachments

Columns: `id`, `organization_id`, `request_id FK→maintenance_requests
CASCADE`, `uploaded_by_membership_id`, `storage_key text NOT NULL`
(`org/{org}/{entity}/{id}/{uuid}`), `original_name`, `content_type`,
`size_bytes bigint CHECK > 0 AND <= app limit`, `status enum(pending,
ready, failed)`, `checksum_sha256 NULL` (verified on complete),
timestamps. UNIQUE(organization_id, storage_key). Bytes live in object
storage only — never BYTEA.

### 15. request_comments

Columns: `id`, `organization_id`, `request_id CASCADE`,
`author_membership_id`, `visibility enum(public, internal) DEFAULT
'public'` (internal = staff-only notes; requesters never see them),
`body text NOT NULL`, timestamps. Edit window app-enforced; audit logged.

### 16. request_status_history

Append-only lifecycle. Columns: `id`, `organization_id`, `request_id
CASCADE`, `from_status NULL`, `to_status NOT NULL`, `actor_membership_id
NULL` (NULL = system/automation), `reason text NULL`, `metadata jsonb NOT
NULL DEFAULT '{}'` (e.g. automation rule id + inputs), `created_at`.
No updates/deletes.

### 17. technicians

Profile extending a membership. Columns: `id`, `organization_id`,
`membership_id FK UNIQUE` (one profile per membership),
`employee_code NULL` UNIQUE(organization_id, employee_code) partial,
`phone NULL`, `specializations text[]` (v1; normalized skills table
preferred — see #18; keep array only if Phase 5 justifies), `availability
jsonb` (weekly windows; v1 informational), `is_active boolean`, timestamps.
Workload/performance are computed views/queries, not stored columns.

### 18. technician_skills

Normalized skills taxonomy + proficiency. `skills` lookup: `id`,
`organization_id`, `name` UNIQUE per org. `technician_skills` join:
`technician_id CASCADE`, `skill_id`, `proficiency enum(junior, proficient,
expert) NULL`, UNIQUE(technician_id, skill_id). (technician_skills in the
brief maps to these two tables; `skills` per-org table added.)

### 19. work_orders

Columns: `id`, `organization_id`, `number` (per-org `WO-…`, UNIQUE with
org), `request_id FK NULL UNIQUE` (one WO per request in v1; NULL for
standalone/preventive WOs), `asset_id NULL`, `location_id NULL`,
`title`, `description`, `status enum(draft, scheduled, assigned, accepted,
in_progress, on_hold, completed_pending_verification, verified_closed,
cancelled)`, `priority` (copied from request at conversion, then editable),
`sla_due_at NULL`, `scheduled_start`, `scheduled_end`, `completed_at`,
`resolution_notes text NULL`, `created_by_membership_id`, timestamps,
`deleted_at NULL`. Indexes: (org, status, scheduled_start), (org, asset).

### 20. work_order_assignments

Assignment ledger (supports reassignment history). Columns: `id`,
`organization_id`, `work_order_id CASCADE`, `technician_id FK→technicians`,
`assigned_by_membership_id`, `assigned_at`, `accepted_at NULL`, `unassigned_at
NULL`, `unassign_reason NULL`. Partial unique index: one active assignment
per work order (`WHERE unassigned_at IS NULL`). Current assignee derived
from active row.

### 21. work_order_comments

Mirrors request_comments: `id`, `organization_id`, `work_order_id CASCADE`,
`author_membership_id`, `visibility enum(public, internal)`, `body`,
timestamps.

### 22. labor_records

Columns: `id`, `organization_id`, `work_order_id CASCADE`,
`technician_id FK`, `started_at`, `ended_at NULL CHECK ended>=started`,
`minutes int NULL` (derived when ended), `notes`, `created_by` (self or
supervisor), timestamps.

### 23. material_usage

Columns: `id`, `organization_id`, `work_order_id CASCADE`,
`recorded_by_membership_id`, `item_name text NOT NULL`, `quantity numeric
CHECK > 0`, `unit text NULL` (e.g. pcs, m), `unit_cost numeric NULL`,
`total_cost numeric GENERATED ALWAYS AS (quantity*unit_cost) STORED NULL`,
`notes`, timestamps. No inventory decrement in v1 (recording only).

### 24. maintenance_schedules (preventive)

Columns: `id`, `organization_id`, `asset_id FK CASCADE`, `name`,
`cadence enum(weekly, monthly, quarterly, yearly, custom_days)`,
`interval_days int NULL` (for custom), `next_due_at timestamptz NOT NULL`,
`last_generated_at NULL`, `category_id NULL`, `sla_policy_id NULL`,
`is_active`, timestamps. Phase 6 cron generates requests (`source=
preventive`) or work orders per config flag `creates_work_order` added
then. Idempotency: generation checks last_generated_at/next_due_at window.

### 25. automation_rules

Configurable deterministic rules. Columns: `id`, `organization_id`,
`name`, `trigger enum(request_submitted, request_created, sla_breach,
schedule_due, manual_test)`, `condition jsonb NOT NULL` (typed DSL per
trigger — schema in packages/shared, Phase 7), `actions jsonb NOT NULL`
(e.g. set_priority, suggest_technician, notify), `priority int` (eval
order), `is_active boolean`, `created_by`, timestamps. Rule changes are
audit-logged with before/after JSON.

### 26. notifications

Columns: `id`, `organization_id`, `recipient_membership_id FK CASCADE`,
`type text NOT NULL` (e.g. `request.status_changed`, `work_order.assigned`,
`sla.breached`), `title`, `body NULL`, `entity_type NULL`, `entity_id NULL`
(no FK — polymorphic pointer, validated app-side), `read_at NULL`,
`created_at`. Index (org, recipient, read_at, created_at). Retention:
read notifications purged after 90 days by cron (configurable).

### 27. audit_logs

Append-only. Columns: `id`, `organization_id NULL` (NULL = platform-level
events by Super Admin), `actor_user_id NULL`, `actor_membership_id NULL`,
`action text NOT NULL` (dot-keyed, e.g. `request.transition`,
`user.role_granted`, `attachment.downloaded`), `entity_type`, `entity_id`,
`metadata jsonb NOT NULL DEFAULT '{}'`, `ip_address inet NULL` (only if
proxy headers trustworthy — Phase 2), `created_at`. No UPDATE/DELETE grants
for the API role in production. Retention: ≥ 1 year hot; export before
purge (Phase 9 policy).

### 28. organization_settings

Key-value + typed columns hybrid (avoids EAV sprawl): `id`,
`organization_id UNIQUE FK CASCADE`, `timezone text DEFAULT 'UTC'`,
`currency char(3) DEFAULT 'USD'`, `date_format NULL`, `attachment_max_mb
int DEFAULT 10` (≤ storage limits), `auto_assign_enabled boolean DEFAULT
false`, `require_verification boolean DEFAULT true`, `default_sla_policy_id
FK NULL`, `settings jsonb NOT NULL DEFAULT '{}'` (namespaced extras,
Zod-validated per namespace), timestamps. One row per org, created with
the organization in the same transaction.

## Relationships summary

organizations 1—n memberships, locations, assets, categories, requests,
work_orders, technicians, notifications, audit_logs (nullable org for
platform events). users n—n organizations via memberships. requests 1—n
attachments/comments/history; requests 1—0..1 work_orders (v1).
work_orders 1—n assignments/comments/labor/materials. assets 1—n requests,
work_orders, maintenance_schedules. locations 1—n locations (tree).

## Deletion & retention policy

- **Soft delete:** requests, work orders, assets, locations (deactivate),
  users (anonymize), organizations (archive `status=archived`).
- **Hard delete:** join rows, comments (with request), notifications
  (retention job), attachments: DB row hard-deleted + object deleted from
  storage in the same handler (object delete best-effort with retry queue
  table deferred; failures audit-logged).
- Storage keys are never reused; deleted objects are unrecoverable
  (Neon soft-deletes per branch — parent branch restore semantics are a
  documented operational fact, not an application feature).

## Free-tier sizing guardrails

Postgres Free = 1 GB/project. Audit/history/notification tables are the
growth risk: retention jobs (notifications 90 d, audit export yearly),
`jsonb` kept small, no BYTEA/files in DB, indexes reviewed in Phase 1.

---

## Phase 5 implementation note (work orders)

The Phase 5 implementation ships a lean subset of the future work-order
design above (entities 19–22 are aspirational for Phase 6+: no separate
technician profile table, no skills/availability/labor/materials tables,
no assignment ledger, no `draft`/`scheduled`/`accepted` statuses):

- `work_orders` — one per converted approved request
  (`UNIQUE(organization_id, request_id)`); human `WO-`+6-digit number via
  `organization_work_order_counters`; status enum redefined to
  `open, assigned, in_progress, on_hold, completed_pending_verification,
verified_closed, cancelled` (dropped unused `draft`/`scheduled`/
  `accepted`); `maintenance_requests` gains nullable `work_order_id` and
  keeps its full history after conversion.
- `work_order_completions` — append-only evidence (`summary` +
  optional `rejection_reason`); `summary` never enters audit metadata.
- `work_order_comments` — public/internal per request-comment rules.
- `organization_work_order_counters` — per-org WO sequence.
- Technicians are **derived** from active `organization_memberships` with
  role `technician` (ADR-0016 single-role-per-membership; code-seeded,
  no custom roles yet), enriched with live active/in-progress assignment
  counts. No separate identity, skills, certifications, availability,
  location, or rating is recorded.

All Phase 5 writes use single-statement data-modifying CTEs on `neon-http`
(ADR-0015: no interactive transactions, RLS deferred — application-level
tenant scoping is the boundary). Migration `0003` is generated and
PGlite-tested but not yet applied to live Neon (sandbox DNS).
