# Maintenance requests (Phase 4)

The persisted maintenance-request module: creation, lifecycle transitions,
assignment, comments, and activity. This document is the Phase 4 contract;
the code enforces it in `packages/shared/src/request-lifecycle.ts` (pure
rules), `apps/api/src/routes/requests.ts` (authorization), and
`apps/api/src/services/requests/store.ts` (atomic persistence).

Out of scope for Phase 4 (later phases own them): work orders and
conversion (Phase 5), locations/assets CRUD and customizable categories,
request attachments (storage wiring re-verified with Phase 6 assets),
SLA policies and automation (Phase 7), notifications (Phase 7), analytics
(Phase 8), soft delete, and comment editing.

## Enum reconciliation

The Phase 0 documents used shorthand values (`normal`, `urgent`,
`resolved`, `closed`). The shared enums shipped in Phase 1 are the source
of truth and Phase 4 reuses them unchanged:

- Priority: `low | medium | high | critical` (`normal` = `medium`,
  `urgent` = `critical`).
- Status: `draft | submitted | under_review | approved | rejected |
cancelled | work_order_created | in_progress |
completed_pending_verification | verified_closed` (`resolved` =
  `completed_pending_verification`, `closed` = `verified_closed`).

`draft` is accepted by the schema but never produced by the API in Phase 4
(no draft UI). `work_order_created` is reserved for Phase 5 conversion.

Category is a controlled enum in Phase 4 (customizable per-org categories
from DATABASE_DESIGN §11 arrive with locations/assets work):
`general, plumbing, electrical, hvac, appliance, building, cleaning,
safety, grounds, other`.

## Lifecycle

Transitions are named actions, never free-form status writes. The backend
is authoritative: it loads the persisted request, checks visibility,
permission, and row rules, checks legality against the matrix below, then
applies the change atomically with optimistic concurrency
(`expectedVersion`). An authorized actor attempting an illegal transition
gets `409 conflict`; an actor lacking the permission (or row rule) gets
`403 forbidden`; an actor who cannot see the request gets the
non-disclosing `404`.

| Action                | From                                    | To                               | Permission         | Row rule                                 |
| --------------------- | --------------------------------------- | -------------------------------- | ------------------ | ---------------------------------------- |
| `start_review`        | `submitted`                             | `under_review`                   | `requests.review`  |                                          |
| `approve`             | `under_review`                          | `approved`                       | `requests.approve` |                                          |
| `reject`              | `under_review`                          | `rejected`                       | `requests.reject`  |                                          |
| `return`              | `under_review`                          | `submitted`                      | `requests.review`  |                                          |
| `begin_work`          | `approved`                              | `in_progress`                    | `requests.update`  | assignee, or holder of `requests.review` |
| `resolve`             | `in_progress`                           | `completed_pending_verification` | `requests.update`  | assignee, or holder of `requests.review` |
| `verify_close`        | `completed_pending_verification`        | `verified_closed`                | `requests.verify`  |                                          |
| `reject_verification` | `completed_pending_verification`        | `in_progress`                    | `requests.verify`  |                                          |
| `cancel`              | `submitted`, `under_review`, `approved` | `cancelled`                      | `requests.cancel`  |                                          |
| `reopen`              | `rejected`                              | `under_review`                   | `requests.reopen`  |                                          |

Terminal states (`verified_closed`, `cancelled`) accept no transitions and
no edits. `resolve` stamps `completed_at`; `reject_verification` clears it.
`verify_close` stamps `verified_at`. Every transition increments `version`
and writes one audit row (`request.status_changed`, metadata carries the
action, from/to statuses, and optional reason).

This gives Phase 4 the simple-request closure path from the roadmap
acceptance criteria without a work order: work is done against an approved
request, resolved, and verified closed by the requester.

## Permissions

Phase 4 adds six keys to the code-seeded catalog (ADR-0016 pattern):
`requests.approve`, `requests.reject`, `requests.assign`,
`requests.change_priority`, `requests.reopen`,
`requests.view_internal_notes`.

| Permission                             | org_admin | facility_manager | technician               | requester      | super_admin (in selected org) |
| -------------------------------------- | --------- | ---------------- | ------------------------ | -------------- | ----------------------------- |
| `requests.view`                        | yes       | yes              | yes                      | yes            | yes                           |
| `requests.create`                      | yes       | yes              | yes                      | yes            | no                            |
| `requests.update`                      | yes       | yes              | yes (assigned rows only) | yes (own rows) | no                            |
| `requests.review`                      | yes       | yes              | no                       | no             | no                            |
| `requests.approve` / `requests.reject` | yes       | yes              | no                       | no             | no                            |
| `requests.assign`                      | yes       | yes              | no                       | no             | no                            |
| `requests.change_priority`             | yes       | yes              | no                       | no             | no                            |
| `requests.reopen`                      | yes       | yes              | no                       | yes (own rows) | no                            |
| `requests.cancel`                      | yes       | yes              | yes                      | yes            | no                            |
| `requests.comment`                     | yes       | yes              | yes                      | yes            | no                            |
| `requests.view_internal_notes`         | yes       | yes              | no                       | no             | no                            |
| `requests.verify`                      | yes       | yes              | no                       | yes            | no                            |

Super Admin stays operationally read-only inside a selected organization:
viewing requests is allowed (audited platform access), every mutation is
`403`.

## Visibility

- Holders of `requests.review`, and Super Admin viewing an explicitly
  selected organization, see all requests in the organization.
- Everyone else sees only requests where they are the requester
  (`requester_membership_id`) or the assignee (`assignee_membership_id`)
  in the same organization.
- Invisible requests are indistinguishable from nonexistent ones: `404`
  with no tenant or request data in the body.

Priority `critical` at creation, and changing priority to `critical` by
edit, require `requests.change_priority` (`403` otherwise). Assignment is
a dedicated endpoint requiring `requests.assign`; the assignee must be an
active membership in the same organization with role `technician`,
`facility_manager`, or `org_admin`. Assignment on a terminal request is
`409`. Setting the assignee to `null` unassigns.

Internal comments (`visibility=internal`) are visible only to holders of
`requests.view_internal_notes` and to their author. Creating an internal
comment requires `requests.view_internal_notes`.

## Numbering and integrity

Each organization has a counter row (`organization_request_counters`).
Allocation is one atomic upsert:
`INSERT ... ON CONFLICT DO UPDATE SET next_sequence = next_sequence + 1
RETURNING`, formatted as `REQ-` plus a zero-padded six-digit sequence
(`REQ-000042`), backed by `UNIQUE(organization_id, number)`. The counter
increment, request insert, and `request.created` audit row commit in a
single statement (ADR-0015 CTE pattern).

Constraints: `UNIQUE(organization_id, number)`; indexes on
`(organization_id, status, created_at)`, `(organization_id,
requester_membership_id)`, and `(organization_id, assignee_membership_id)`.
Title is 1-120 trimmed characters; description 1-5000; comment body
1-2000; transition reason at most 500 characters.

## Activity and audit

There is no separate `request_status_history` table in Phase 4 (ADR-0017).
Lifecycle activity is the append-only `audit_logs` rows with
`entity_type = 'maintenance_request'` for the request, oldest first.
Actions: `request.created`, `request.updated`, `request.priority_changed`,
`request.assigned`, `request.assignee_removed`, `request.status_changed`,
`request.comment_added`. Comment audit metadata contains only the comment
id and visibility, never the body. Comments themselves live in
`maintenance_request_comments` and are listed separately on the detail
page.

## API

All routes sit behind `requireAuth -> tenantContext` (server-side tenant
resolution, `x-organization-id` is only a membership selector).

| Method & path                           | Permission                      | Notes                                                                                                                                                                                |
| --------------------------------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /api/v1/requests`                  | `requests.view`                 | Query: `status`, `priority`, `category`, `q`, `limit` (default 20, max 100), `offset`; sorted `created_at desc, id`. Returns `{ items, total, limit, offset }` scoped by visibility. |
| `POST /api/v1/requests`                 | `requests.create`               | Creates in `submitted`; `201` with the request.                                                                                                                                      |
| `GET /api/v1/requests/:id`              | `requests.view` + visibility    | `404` when invisible or missing.                                                                                                                                                     |
| `PATCH /api/v1/requests/:id`            | `requests.update` + visibility  | Strict fields (title, description, category, priority) plus required `expectedVersion`; terminal requests are `409`.                                                                 |
| `POST /api/v1/requests/:id/transitions` | per action (see matrix)         | Body `{ action, expectedVersion, reason? }`.                                                                                                                                         |
| `POST /api/v1/requests/:id/assignment`  | `requests.assign`               | Body `{ assigneeMembershipId                                                                                                                                                         | null, expectedVersion }`. |
| `GET /api/v1/requests/:id/comments`     | `requests.view` + visibility    | Internal comments filtered per viewer.                                                                                                                                               |
| `POST /api/v1/requests/:id/comments`    | `requests.comment` + visibility | Returns the created comment.                                                                                                                                                         |
| `GET /api/v1/requests/:id/activity`     | `requests.view` + visibility    | Audit timeline, oldest first.                                                                                                                                                        |

Malformed ids are `404`. Validation failures are `422` with per-field
details. Version mismatches are `409 conflict`.

## Dashboard counts

`GET /api/v1/dashboard/overview` gains `requestCounts`
(`{ open, awaitingReview, inProgress, resolved }`), computed from the
caller's visible requests only:

- `open`: `submitted`, `under_review`, `approved`, `work_order_created`
- `awaitingReview`: `under_review`
- `inProgress`: `in_progress`
- `resolved`: `completed_pending_verification`, `verified_closed`
  (resolved by the assignee; includes ones awaiting verification)

The slice is `null` when the caller lacks `requests.view` (same
never-fabricate rule as `memberCount`/`recentActivity`). Super Admin in an
explicitly selected organization sees that organization's counts, never an
aggregate.

## Frontend

Replaces the Requests placeholder: `/requests` (filterable, paginated
list), `/requests/new` (create form), `/requests/:requestId` (detail with
edit form, transition actions, assignment panel, comments, activity
timeline). Query keys include the selected organization id; switching
organizations never renders the previous tenant's rows. Transition and
assignment buttons are derived from the same shared lifecycle rules the
API enforces; the API remains authoritative when they disagree.
