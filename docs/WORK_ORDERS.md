# Work orders & technicians (Phase 5)

The work-order execution layer: approved maintenance requests convert
into work orders exactly once, a technician executes the work, submits
completion, and a manager (or the source requester) verifies it. This
document is the Phase 5 contract; the code enforces it in
`packages/shared/src/work-order-lifecycle.ts` (pure rules),
`apps/api/src/routes/work-orders.ts` + the conversion route in
`apps/api/src/routes/requests.ts` (authorization), and
`apps/api/src/services/work-orders/store.ts` (atomic persistence).
Decision record: ADR-0018 in `docs/DECISIONS.md`.

Out of scope for Phase 5 (later phases own them): standalone or
preventive work orders (Phase 6 generates them), locations/assets FKs
(Phase 6), labor/materials recording, scheduling or automatic dispatch,
SLA automation and notifications (Phase 7), workload analytics
(Phase 8), soft delete, technician profiles/skills/certifications (no
such data exists; nothing is invented), and assignment rejection by
technicians (assignment is manager-controlled; a technician who cannot
take a job contacts the manager, who reassigns).

## Relationship to maintenance requests

One work order per approved request (1—0..1, enforced in the database).
The source request is preserved forever: conversion moves it to
`work_order_created` (the Phase 4 reserved status), stamps nothing
destructive, and the request's own lifecycle stops there. All execution
then happens on the work order. The request response gains
`workOrderId` (nullable, from a left join) so clients can link both
ways. Request activity keeps its Phase 4 history and gains one
`request.converted` audit row at conversion; work-order activity is a
separate audit stream keyed by `entity_type='work_order'`. Neither
stream overwrites the other.

## Conversion

`POST /api/v1/requests/:requestId/work-order`
(body: `{ expectedVersion, instructions?, dueDate? }`, all optional
except `expectedVersion`; `instructions` defaults to the request
description).

Eligibility, in check order: authenticated tenant membership →
request visible to caller (invisible = non-disclosing `404`) →
caller holds `work_orders.convert` (`403`) → request status is
`approved` (`409` otherwise). A request already in
`work_order_created` is the idempotent case (below).

Atomicity (ADR-0015 single statement): a guarded
`UPDATE maintenance_requests ... SET status='work_order_created',
version=version+1 WHERE status='approved' AND version=$expected`
drives a conditional counter upsert (`SELECT ... FROM upd` so a losing
attempt consumes no sequence), the work-order insert (`WO-` +
zero-padded six digits from `organization_work_order_counters`,
title/priority/category copied from the request, requester denormalized
for visibility), and two audit rows (`request.converted` on the
request, `work_order.created` on the work order). Any failure rolls
the whole statement back: no orphan work order, no half-converted
request, no missing audit, no consumed counter on duplicates.

Idempotency: a retry against an already-converted request returns
`200` with the existing work order (when visible to the caller); the
concurrent loser of a conversion race receives the same `200` with the
winner's work order. A stale `expectedVersion` against a still-approved
request is `409`. Database backstops: `UNIQUE(organization_id,
request_id)` and `UNIQUE(organization_id, number)` on `work_orders`.

## Work-order lifecycle

Statuses (shared enum redefined for Phase 5; the Phase 1 values
`draft/scheduled/accepted` were never used by any code and are
dropped): `open`, `assigned`, `in_progress`, `on_hold`,
`completed_pending_verification`, `verified_closed`, `cancelled`.

| Action                | From                                         | To                | Permission           | Row rule                                        |
| --------------------- | -------------------------------------------- | ----------------- | -------------------- | ----------------------------------------------- |
| `start_work`          | `assigned`                                   | `in_progress`     | `work_orders.update` | assignee, or holder of `work_orders.assign`     |
| `hold`                | `in_progress`                                | `on_hold`         | `work_orders.update` | assignee, or holder of `work_orders.assign`     |
| `resume`              | `on_hold`                                    | `in_progress`     | `work_orders.update` | assignee, or holder of `work_orders.assign`     |
| `verify_close`        | `completed_pending_verification`             | `verified_closed` | `work_orders.verify` | must not be the assignee (separation of duties) |
| `reject_verification` | `completed_pending_verification`             | `in_progress`     | `work_orders.verify` | must not be the assignee; `reason` required     |
| `cancel`              | `open`, `assigned`, `in_progress`, `on_hold` | `cancelled`       | `work_orders.cancel` |                                                 |

Terminal states (`verified_closed`, `cancelled`) accept no transitions,
no reassignment, and no completion; there is no reopen (corrections
start a new request). Completion submission is its own endpoint (next
section), moving `in_progress → completed_pending_verification`.
`start_work` stamps `started_at` once (resume does not overwrite it);
`verify_close` stamps `verified_at` and `closed_at`. Every mutation
increments `version`, requires `expectedVersion`, and writes one audit
row in the same statement. Classification mirrors Phase 4: invisible
`404`, insufficient permission/row rule `403`, illegal from current
status or stale version `409`.

## Assignment

`POST /api/v1/work-orders/:id/assignment`
(body `{ assigneeMembershipId | null, expectedVersion }`, permission
`work_orders.assign`). Allowed only from `open` or `assigned`;
assigning sets status `assigned`, unassigning (`null`) returns to
`open`. The target must be an active membership in the same
organization with role `technician`, `facility_manager`, or
`org_admin` (the Phase 4 assignable set, reused); anyone else is a
`422`. Cross-tenant targets cannot resolve (`422`, never `404` detail
leak beyond the field message). Reassignment while work is in progress
or on hold is `409`: execution continuity wins, and the in-flight
technician's context is not silently swapped. Audit metadata records
previous and new assignee membership ids; no reason field (Phase 4
convention).

## Completion and verification

`POST /api/v1/work-orders/:id/completion` (body `{ summary,
expectedVersion }`, permission `work_orders.complete`, row rule
assignee-or-`work_orders.assign` holder) appends a
`work_order_completions` row and moves the work order to
`completed_pending_verification`. Submissions are append-only history:
a rejection marks the latest submission with `review_outcome=
'rejected'`, reviewer, and the rejection reason, and returns the work
order to `in_progress`; a resubmission creates a new row rather than
overwriting evidence. Verification (`verify_close`) marks the latest
pending submission `verified`. Audit metadata for submissions carries
only the completion id, never the summary text (the summary lives in
the completions table, visible on the detail page).

Separation of duties: the assignee can never verify or reject their own
completion, even when they hold `work_orders.verify` (e.g. an org admin
assigned as technician). Requesters hold `work_orders.verify` from the
Phase 2 grant matrix and may verify work orders whose source request is
theirs (visibility already scopes them to those).

## Technicians

No technician identity table: technicians are organization memberships
with role `technician` (ADR-0016). `GET /api/v1/technicians`
(permission `technicians.view`) returns same-org technician memberships
with name, email, membership status, assignment eligibility (active),
and accurately derived active-assignment counts
(`status in (assigned, in_progress, on_hold)`), split into total active
and in-progress/on-hold. Suspended technicians keep their historical
assignments (rows retain the membership id) but fail assignment
validation. Role changes remain the Phase 2 organization-admin module;
technicians cannot change roles, assign anyone, or see other
organizations' directories (tenant context + `technicians.view` gate).

## Visibility

- Holders of `work_orders.assign`, and Super Admin in an explicitly
  selected organization, see all work orders in the organization.
- Otherwise a caller sees a work order when they are its assignee or
  the requester of its source request.
- Invisible work orders, foreign ids, and malformed ids all answer the
  same non-disclosing `404`.

## Permissions

Phase 5 adds one key to the code-seeded catalog (ADR-0016 pattern):
`work_orders.cancel`, granted to `org_admin` + `facility_manager`.
All other Phase 5 gates reuse the Phase 2 catalog
(`work_orders.convert/view/update/assign/complete/verify`,
`technicians.view`). Internal work-order comments reuse
`requests.view_internal_notes` for read/create filtering (managers hold
both). Super Admin inside a selected organization holds
`work_orders.view` + `technicians.view` only: read-only operations,
every mutation `403`, exactly as with requests.

## Activity and audit

One audit stream per entity (`audit_logs`): work-order actions are
`work_order.created`, `work_order.assigned`, `work_order.assignee_removed`,
`work_order.status_changed` (metadata: action, from/to, optional
reason), `work_order.completion_submitted` (metadata: completion id),
`work_order.completion_rejected` (metadata: completion id, reason),
`work_order.completion_verified` (metadata: completion id),
`work_order.comment_added` (metadata: comment id + visibility only).
Conversion additionally writes `request.converted` (metadata: work
order id + number) on the source request. Comments live in
`work_order_comments` and follow the Phase 4 visibility rules.

## API

All routes behind `requireAuth -> tenantContext`.

| Method & path                               | Permission                               | Notes                                                                                    |
| ------------------------------------------- | ---------------------------------------- | ---------------------------------------------------------------------------------------- |
| `GET /api/v1/work-orders`                   | `work_orders.view`                       | Filters: status, priority, category, assignee, requester, `mine=true`, `scope=unassigned | pending_verification`, `q`(title/number/request number); paginated,`created_at desc`. |
| `GET /api/v1/work-orders/:id`               | `work_orders.view` + visibility          | `404` when invisible/missing.                                                            |
| `POST /api/v1/requests/:id/work-order`      | `work_orders.convert` + visibility       | `201` new work order; `200` idempotent existing.                                         |
| `POST /api/v1/work-orders/:id/assignment`   | `work_orders.assign`                     | See Assignment.                                                                          |
| `POST /api/v1/work-orders/:id/transitions`  | per action                               | `start_work`, `hold`, `resume`, `verify_close`, `reject_verification`, `cancel`.         |
| `POST /api/v1/work-orders/:id/completion`   | `work_orders.complete` + row rule        | Appends submission; `in_progress → completed_pending_verification`.                      |
| `GET /api/v1/work-orders/:id/completion`    | `work_orders.view` + visibility          | Submission history, most recent first.                                                   |
| `GET/POST /api/v1/work-orders/:id/comments` | `work_orders.view` + visibility/row rule | Internal filtering per `requests.view_internal_notes` + author.                          |
| `GET /api/v1/work-orders/:id/activity`      | `work_orders.view` + visibility          | Audit timeline, oldest first.                                                            |
| `GET /api/v1/technicians`                   | `technicians.view`                       | Derived directory (see Technicians).                                                     |

Comment creation: caller must be visible on the work order and be the
assignee, the source requester, or a holder of `work_orders.assign`
(there is no separate comment permission in the catalog; requesters
hold `work_orders.view` + `work_orders.verify` only). Internal
creation additionally requires `requests.view_internal_notes`.

## Dashboard counts

`GET /api/v1/dashboard/overview` gains `workOrderCounts`
(`{ open, inProgress, onHold, pendingVerification, unassigned, mine }`),
computed over caller-visible work orders, `null` without
`work_orders.view`:

- `open`: statuses `open` + `assigned` (not yet started)
- `inProgress`: `in_progress`; `onHold`: `on_hold`
- `pendingVerification`: `completed_pending_verification`
- `unassigned`: no assignee and status in `open/assigned/in_progress/on_hold`
- `mine`: assignee is the caller and status in
  `assigned/in_progress/on_hold`

## Frontend

Phase 3 shell, new routes: `/work-orders` (queue with scope chips:
all authorized / unassigned / mine / pending verification, filters,
pagination), `/work-orders/:workOrderId` (detail: source-request link,
assignment panel, lifecycle actions, completion form + submission
history, verification review, comments, activity), `/technicians`
(directory with workload counts and per-technician queue links).
Conversion UI lives on the request detail page (confirm panel with
optional due date + instructions) and links to the created work order;
already-converted requests link instead of offering the action again.
All query keys include the organization id.

## Database (migration `0003`)

- `work_orders`: as §Conversion/Visibility; `request_id` NOT NULL with
  `UNIQUE(organization_id, request_id)`; `UNIQUE(organization_id,
number)`; indexes on `(org, status, created_at)`, `(org, assignee)`,
  `(org, requester)`. Category/priority reuse the Phase 4 PG enums.
- `work_order_completions`: append-only submissions + review outcome.
- `work_order_comments`: mirrors `maintenance_request_comments`.
- `organization_work_order_counters`: per-org `WO-` sequence (Phase 4's
  counter table is locked by migration `0002`; a sibling table follows
  the same pattern instead of altering it).
- Live application status: `0002` and `0003` are generated and
  PGlite-tested only; neither is applied to live Neon yet (sandbox DNS
  blocks Neon hosts). Apply `0002` then `0003` from a DNS-capable
  environment and baseline both.
