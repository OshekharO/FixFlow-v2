# Role & Permission Model

## Principles

1. **Permissions, not role names, gate endpoints.** Routes declare a
   required permission (`resource.action`); middleware checks the caller's
   effective permissions = union over roles granted to their organization
   membership (`role_permissions`). Role names are seed data and UI labels.
2. **Tenancy before permission:** tenant middleware resolves the caller's
   membership in the target organization first; permission checks happen
   inside that tenant scope. Super Admin is the only cross-tenant bypass,
   and every Super Admin action inside an org is audit-logged.
3. **Least privilege defaults:** seeded roles carry the minimum set below;
   Org Admins can create custom roles without code changes.
4. **Delegation boundaries:** an Org Admin cannot grant permissions they do
   not themselves hold (except via platform-seeded templates reviewed in
   Phase 2), and cannot modify Super Admin/system roles.

## Roles

| Role               | Scope                                          | Purpose                                                              |
| ------------------ | ---------------------------------------------- | -------------------------------------------------------------------- |
| `super_admin`      | Platform (system role, `organization_id NULL`) | Org management, platform config/analytics, oversight                 |
| `org_admin`        | Organization                                   | Org configuration, users/roles, locations/assets, oversight, reports |
| `facility_manager` | Organization                                   | Triage/approval, work orders, assignment, SLA monitoring             |
| `technician`       | Organization                                   | Assigned work execution, evidence, labor/materials                   |
| `requester`        | Organization                                   | Submit/track requests, verify completion                             |

A membership may hold multiple roles (e.g. technician + requester).
Technician operational access additionally requires an active assignment
(row-level rule in handlers, not just permission): a technician can view/
comment/update only work orders assigned to them (plus org-wide read of
their own profile/history).

## Permission catalog (v1)

Naming: `resource.action`. Wildcards are **not** used; grants are explicit.

**Platform**

- `platform.organizations.manage` — create/suspend/archive organizations
- `platform.config.manage` — platform-wide configuration
- `platform.analytics.view` — cross-org analytics
- `platform.audit.view` — platform audit log

**Organization**

- `organization.settings.manage` — org settings (incl. storage limits)
- `organization.members.manage` — invite/suspend members
- `organization.roles.manage` — create/edit custom roles, grant within boundaries
- `organization.audit.view` — org audit log

**Locations & assets**

- `locations.manage` — CRUD locations
- `assets.manage` — CRUD assets & categories
- `assets.view` — read assets/locations (broadly granted)

**Requests**

- `requests.create` — submit requests (incl. drafts)
- `requests.view` — view requests (org-wide when granted; requesters get
  own-only via row rule)
- `requests.update` — edit own draft/submitted request fields
- `requests.review` — triage: approve/reject/return, set category/priority
- `requests.cancel` — cancel (own, or any with `requests.review`)
- `requests.comment` — public/internal commenting per visibility rules
- `requests.verify` — verify completion + feedback (requester of that request)
- Phase 4 additions (`docs/MAINTENANCE_REQUESTS.md`, ADR-0017):
  `requests.approve` / `requests.reject` — lifecycle decisions;
  `requests.assign` — assign/unassign (target must be active same-org
  `technician|facility_manager|org_admin`); `requests.change_priority` —
  required to set `critical` priority; `requests.reopen` — reopen a
  rejected request; `requests.view_internal_notes` — see/create internal
  comments (author always sees own). Org Admin + Facility Manager hold
  all six; Requester holds `requests.reopen` only (plus pre-existing
  `requests.verify`); Technician holds none of the six but does hold
  `requests.update` under the assignee row rule; Super Admin org
  permissions include `requests.view` only (read-only operations).
- `attachments.upload`, `attachments.download` — file access (still
  authorized per entity + tenant in handler)

**Work orders**

- `work_orders.create` — create standalone WO; `work_orders.convert` —
  convert approved request to WO
- `work_orders.view` — view work orders (technicians: assigned only)
- `work_orders.update` — edit title/schedule/status transitions as allowed
- `work_orders.assign` — assign/reassign technicians
- `work_orders.complete` — submit completion + resolution evidence
- `work_orders.verify` — verify WO completion (requester of the source
  request may verify their own request's WO; a facility manager may verify
  as fallback when the requester is unavailable — the person who submitted
  the completion can never verify their own completion, separation of
  duties enforced in the handler)
- `work_orders.cancel` — cancel a work order (org_admin +
  facility_manager; terminal, never reopens)
- `work_orders.labor.record`, `work_orders.materials.record`

**Technicians**

- `technicians.manage` — profiles, skills, availability
- `technicians.view` — profiles/workload (managers/admins)

**Automation & SLA**

- `sla_policies.manage`
- `automation.rules.manage`
- `automation.rules.test` — dry-run a rule against a sample request

**Notifications & analytics**

- `notifications.view` — own notifications (any authenticated member)
- `analytics.view` — dashboards/reports (org-scoped aggregates)
- `analytics.export` — CSV/report exports

**Preventive maintenance**

- `schedules.manage` — maintenance schedules CRUD

## Permission matrix (seeded roles)

✓ = granted · — = not granted · (own) = row-level restriction applies in
addition to the permission.

| Permission                      | Super Admin | Org Admin | Facility Mgr | Technician                  | Requester                   |
| ------------------------------- | ----------- | --------- | ------------ | --------------------------- | --------------------------- |
| platform.organizations.manage   | ✓           | —         | —            | —                           | —                           |
| platform.config.manage          | ✓           | —         | —            | —                           | —                           |
| platform.analytics.view         | ✓           | —         | —            | —                           | —                           |
| platform.audit.view             | ✓           | —         | —            | —                           | —                           |
| organization.settings.manage    | ✓*          | ✓         | —            | —                           | —                           |
| organization.members.manage     | ✓*          | ✓         | —            | —                           | —                           |
| organization.roles.manage       | ✓*          | ✓         | —            | —                           | —                           |
| organization.audit.view         | ✓*          | ✓         | —            | —                           | —                           |
| locations.manage                | ✓*          | ✓         | —            | —                           | —                           |
| assets.manage                   | ✓*          | ✓         | ✓            | —                           | —                           |
| assets.view                     | ✓           | ✓         | ✓            | ✓                           | ✓                           |
| requests.create                 | —           | ✓         | ✓            | ✓                           | ✓                           |
| requests.view                   | ✓*          | ✓         | ✓            | (assigned)                  | (own)                       |
| requests.update                 | —           | ✓         | ✓            | (assigned)                  | (own draft/submitted)       |
| requests.review                 | —           | ✓         | ✓            | —                           | —                           |
| requests.cancel                 | —           | ✓         | ✓            | —                           | (own, pre-approval)         |
| requests.comment                | —           | ✓         | ✓            | (assigned)                  | (own)                       |
| requests.verify                 | —           | ✓         | ✓†           | —                           | (own)                       |
| requests.approve                | —           | ✓         | ✓            | —                           | —                           |
| requests.reject                 | —           | ✓         | ✓            | —                           | —                           |
| requests.assign                 | —           | ✓         | ✓            | —                           | —                           |
| requests.change_priority        | —           | ✓         | ✓            | —                           | —                           |
| requests.reopen                 | —           | ✓         | ✓            | —                           | (own)                       |
| requests.view_internal_notes    | —           | ✓         | ✓            | —                           | —                           |
| attachments.upload              | —           | ✓         | ✓            | ✓ (assigned WO)             | ✓ (own request)             |
| attachments.download            | ✓*          | ✓         | ✓            | (assigned)                  | (own)                       |
| work_orders.create              | —           | ✓         | ✓            | —                           | —                           |
| work_orders.convert             | —           | ✓         | ✓            | —                           | —                           |
| work_orders.view                | ✓*          | ✓         | ✓            | (assigned)                  | (linked request's WO, read) |
| work_orders.update              | —           | ✓         | ✓            | (assigned, progress fields) | —                           |
| work_orders.assign              | —           | ✓         | ✓            | —                           | —                           |
| work_orders.complete            | —           | ✓         | ✓            | (assigned)                  | —                           |
| work_orders.verify              | —           | ✓         | ✓            | —                           | (own request's WO)          |
| work_orders.cancel              | —           | ✓         | ✓            | —                           | —                           |
| work_orders.labor.record        | —           | ✓         | ✓            | (own records)               | —                           |
| work_orders.materials.record    | —           | ✓         | ✓            | (assigned WO)               | —                           |
| technicians.manage              | —           | ✓         | —            | (own profile read)          | —                           |
| technicians.view                | ✓*          | ✓         | ✓            | —                           | —                           |
| sla_policies.manage             | —           | ✓         | —            | —                           | —                           |
| automation.rules.manage / .test | —           | ✓         | —            | —                           | —                           |
| schedules.manage                | —           | ✓         | ✓            | —                           | —                           |
| notifications.view              | ✓           | ✓         | ✓            | ✓                           | ✓                           |
| analytics.view                  | ✓           | ✓         | ✓            | (own performance)           | —                           |
| analytics.export                | ✓           | ✓         | ✓            | —                           | —                           |

\* Super Admin acts inside an organization only by explicitly selecting it;
the action is audit-logged with `actor` = super admin. Super Admin does not
hold operational permissions (review/assign/complete) by default — platform
oversight ≠ doing the work. † Facility Manager verification is a fallback
when the requester is unavailable; the requester is the primary verifier.

## Ownership rules (enforced in handlers, tested in Phase 2/4/5)

- Requester: reads/edits/comments/uploads only own requests; verifies only
  own completed requests.
- Technician: reads/updates/comments/labor/materials/evidence only on work
  orders with an active assignment to them (or their historical assignments
  read-only after reassignment — Phase 5 decides exact read window).
- Internal comments (`visibility=internal`) are never returned to
  members lacking `requests.view_internal_notes` (Phase 4: author
  exception only); serialization filters by permission. Creating an
  internal comment requires the same permission.
- Membership suspension immediately revokes access (checked per request
  against live DB state, not cached in the session alone).

## Implementation notes

- Permission keys are constants in `packages/shared` (`PERMISSIONS`,
  `ROLE_PERMISSIONS`) resolved in code (ADR-0016). The `permissions` /
  `role_permissions` / `roles` / `user_roles` tables are deferred to Phase 3
  with custom roles; Phase 2 memberships carry exactly one org role
  (`org_admin`, `facility_manager`, `technician`, `requester`).
- Effective-permission resolution: single query per request (membership →
  roles → permissions), cached in request context only (no cross-request
  cache in v1 — correctness over micro-optimization on free tier).
- Custom roles: Org Admin creates role → grants subset of catalog →
  assigns to memberships. System roles cannot be deleted; editing them is
  allowed only for Super Admin (Phase 3 scope; Phase 2 ships the seed
  templates + admin UI for role assignment/deactivation).
- Phase 3 navigation visibility (`apps/web/src/lib/navigation.ts`) is
  derived from the same server-resolved permission set: Requests needs
  `requests.view`, Work Orders `work_orders.view`, Technicians
  `technicians.view`, Assets & Locations `assets.view`, Preventive
  Maintenance `schedules.manage`, Reports & Analytics `analytics.view`,
  Organization `organization.settings.manage` or
  `organization.members.read`. Hiding a link is UX only — ComingSoon
  pages re-check the permission and the API remains authoritative.
  Dashboard slices follow the same rule server-side (`null` when the
  member-read/audit permissions are absent).
- Technicians are **derived** from active memberships carrying exactly one
  code-seeded org role (`technician`) per membership (ADR-0016); there is
  no separate technician profile, skills, availability, location, or rating
  table in Phase 5. The `GET /technicians` directory returns these derived
  entries enriched with live active/in-progress assignment counts.
