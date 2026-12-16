# Project Overview

## 1. Purpose

FixFlow replaces scattered maintenance intake (phone calls, email threads,
spreadsheets, paper work orders) with one auditable workflow: anyone in an
organization can submit a maintenance request; facility staff review,
prioritize and approve it; a work order is created and assigned to the right
technician; the technician executes the work and submits evidence; the
requester verifies completion. Every step is timestamped, attributed and
reportable.

## 2. Product objectives

1. **Single intake channel** — structured requests with category, priority,
   location, asset and attachments instead of free-form messages.
2. **Visible pipeline** — requesters track status; managers see queues,
   SLA risk and workload at a glance.
3. **Consistent triage** — configurable rules (auto-categorization, priority
   scoring, assignment suggestions, SLA escalation) applied deterministically
   and transparently; every automated decision is explainable and overridable.
4. **Accountable execution** — work orders carry labor/material records,
   comments and photo evidence; completion requires verification.
5. **Operational insight** — volume, resolution time, cost, SLA compliance and
   technician performance trends per organization.
6. **Safe multi-tenancy** — many organizations on one platform with strict
   data isolation (see ARCHITECTURE.md §4).

## 3. Target users

| Persona                | Primary job                                                                   |
| ---------------------- | ----------------------------------------------------------------------------- |
| Super Admin (platform) | Organizations, platform configuration, platform analytics                     |
| Organization Admin     | Org setup, users/roles, locations/assets, categories, SLA & automation config |
| Facility Manager       | Triage, approval, work-order creation, assignment, SLA monitoring             |
| Technician             | Execute assigned work orders, record labor/materials, submit evidence         |
| Requester              | Submit and track requests, verify completion, give feedback                   |

## 4. Functional scope (modules)

1. **Dashboard** — request statistics, open/pending/in-progress counts,
   overdue tasks, resolution trends, technician workload, SLA compliance,
   recent activity. Role-scoped widgets.
2. **Maintenance Requests** — creation, categories, description, location,
   asset association, priority, attachments, status lifecycle, comments,
   activity timeline, full history.
3. **Work Orders** — creation, request-to-work-order conversion, assignment,
   scheduling/due dates, status tracking, labor records, material usage,
   resolution notes, completion evidence, verification.
4. **Technician Management** — profiles, skills/specializations, availability,
   workload, assignment history, performance metrics.
5. **Asset Management** — registry, identifiers, categories, locations,
   purchase/warranty info, maintenance history, preventive-maintenance
   schedules.
6. **Location Management** — organization → building → floor → department →
   room hierarchy (one self-referencing `locations` table).
7. **Automation Engine** — deterministic, configurable rules: categorization,
   priority calculation, assignment recommendations, SLA monitoring,
   escalation, status notifications, overdue alerts. Future AI features are
   optional, isolated, and never in the critical path.
8. **Notifications** — in-app notifications; email via an optional provider
   port (no provider is committed in Phase 0; Phase 7 defines the interface).
9. **Analytics** — request volume, resolution time, maintenance cost,
   technician performance, SLA compliance, asset trends, exportable reports.
10. **Administration** — users, org settings, categories, priorities, SLA
    policies, automation rules, audit logs, system configuration.

## 5. Request & work-order lifecycles (planned state machines)

**Maintenance request:** `draft → submitted → under_review → approved →
work_order_created → in_progress → completed_pending_verification →
verified_closed` with side states `rejected`, `cancelled`, and
`verification_rejected → in_progress` (rework loop). Exact transitions and
actor permissions are fixed in API_DESIGN.md §6 and implemented in Phase 4.

**Work order:** `draft → scheduled → assigned → accepted → in_progress →
completed_pending_verification → verified_closed`, with `on_hold`,
`cancelled` side states.

Status changes are never free-form edits: they go through transition
endpoints that validate the current state, the actor's permission, and
required payloads (e.g. resolution notes), and write history + audit rows.

## 6. Non-functional requirements

- **Responsive:** fully usable from 320 px phones to large desktops;
  responsive means reflowed layouts (cards, drawers), not shrunk desktops.
- **Accessible:** keyboard navigation, visible focus, sufficient contrast,
  ARIA where native semantics are insufficient (target WCAG 2.1 AA for
  core flows).
- **Theming:** light, dark, and system preference.
- **Performance:** API p95 < 500 ms for typical reads under free-tier
  constraints; frontend initial JS budget enforced in Phase 1/3.
- **Cost:** runs entirely on free tiers initially (Cloudflare Pages/Workers,
  Neon Free). Every paid dependency requires a documented decision
  (DECISIONS.md). See STORAGE_STRATEGY.md for verified limits.
- **Auditability:** security-relevant and lifecycle events are written to
  `audit_logs` with actor, organization, action and metadata.
- **i18n readiness:** UI strings centralized; only English in v1, no
  hardcoded date/number formats (Intl APIs).

## 7. Out of scope (explicitly deferred)

- Native mobile apps (responsive web only).
- Payments/billing for tenants (SaaS billing is a platform concern deferred
  until product-market fit; organizations are provisioned manually/by admin).
- Inventory/stock management beyond recording materials used on a work order.
- IoT/sensor integrations and predictive-failure ML (automation stays
  rule-based; AI is an isolated future phase).
- Microservices (modular monolith first — see ARCHITECTURE.md).

## 8. Success criteria for v1 (Phase 9 gate)

An organization admin can onboard an organization with locations, assets,
technicians and categories; a requester submits a request with photos; a
facility manager approves and converts it to a work order; a technician
completes it with evidence; the requester verifies; dashboards and audit
logs reflect the full story — with tenant isolation proven by automated
tests, on free-tier infrastructure.
