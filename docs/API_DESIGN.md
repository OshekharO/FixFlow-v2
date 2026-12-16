# API Design

REST over Hono on Cloudflare Workers. Base prefix: **`/api/v1`**.
All request/response bodies are JSON except file bytes (never proxied —
presigned URLs, see §7). Schemas live in `packages/shared` (Zod) and are
the contract: the API validates with them; the web app types forms with
the same schemas.

## 1. Conventions

- **URL style:** plural nouns, kebab-case: `/maintenance-requests` is
  shortened to `/requests` in routes (domain term retained in DB/UI).
- **Tenant selection:** `X-Organization-Id: <uuid>` header (or session-bound
  active org). Never trusted without membership check (ARCHITECTURE §4).
  Platform endpoints (Super Admin org management) omit it.
- **IDs:** UUIDs in paths. Human numbers (`REQ-1042`) are filterable query
  params, not path keys.
- **Timestamps:** ISO 8601 UTC strings. Dates: `YYYY-MM-DD`.
- **Case:** JSON camelCase at the API boundary; snake_case in DB
  (Drizzle mapping owns the translation).

## 2. Response envelope

Success:

```json
{
  "data": {/* resource or array */},
  "meta": {
    "requestId": "req_…",
    "pagination": { "page": 1, "pageSize": 25, "totalItems": 132, "totalPages": 6 }
  }
}
```

`meta.pagination` present only on list endpoints.

Error:

```json
{
  "error": {
    "code": "validation_error",
    "message": "Human-readable summary",
    "details": [{ "path": "title", "message": "Required" }]
  },
  "meta": { "requestId": "req_…" }
}
```

No stack traces, SQL, or internal IDs beyond requestId in errors.

## 3. Status codes & error codes

| HTTP    | code                                           | Meaning                                                                                 |
| ------- | ---------------------------------------------- | --------------------------------------------------------------------------------------- |
| 200/201 | —                                              | OK / created (201 with `Location` header)                                               |
| 204     | —                                              | No content (rare; deletes return 200 with `{deleted:true}` in v1 for client simplicity) |
| 400     | `bad_request`                                  | Malformed JSON / unparseable                                                            |
| 401     | `unauthenticated`                              | No/invalid/expired session                                                              |
| 403     | `forbidden` / `tenant_forbidden`               | Authenticated but not permitted / not a member of selected org                          |
| 404     | `not_found`                                    | Missing **or** in another tenant (no existence leak)                                    |
| 409     | `conflict`                                     | Invalid state transition, duplicate unique value, version mismatch                      |
| 413     | `payload_too_large`                            | Body/file metadata over limit                                                           |
| 422     | `validation_error`                             | Zod validation failed (`details[]` present)                                             |
| 429     | `rate_limited`                                 | Rate limit (with `Retry-After`)                                                         |
| 500     | `internal_error`                               | Unhandled (logged with requestId)                                                       |
| 503     | `storage_unavailable` / `database_unavailable` | Dependency degraded (e.g. Neon quota suspend)                                           |

Error code catalog finalized in Phase 2 alongside auth (incl.
`auth_not_configured`); codes evolve additively only.

## 4. Pagination, filtering, sorting

- Lists: `?page=1&pageSize=25` (max 100, default 25), optional
  `?cursor=` reserved for feeds (notifications/activity) if Phase 3 needs it.
- Filters: namespaced query params (`status=`, `priority=`,
  `categoryId=`, `assigneeId=`, `assetId=`, `locationId=`, `dateFrom=`,
  `dateTo=`, `search=`). Unknown params ignored; invalid values → 422.
- Sorting: `?sort=createdAt:desc` (allow-listed per endpoint; default
  per endpoint documented in handler + shared schema).
- Every list is tenant-scoped server-side; client filters never widen scope.

## 5. Middleware chain (order matters)

requestId/logging → CORS (allow-listed Pages origins + credentials) →
body size limit → auth (session → user, rejects disabled users) →
tenant context (membership resolution) → permission (per-route) →
Zod validation → handler → audit (inside handler transaction) →
error normalization.

## 6. Planned endpoints by module

Auth/session (**implemented Phase 2**, Better Auth-shaped, ADR-0014):
`POST /api/v1/auth/sign-up/email`, `POST /api/v1/auth/sign-in/email`,
`POST /api/v1/auth/sign-out`, `POST /api/v1/auth/request-password-reset`,
`POST /api/v1/auth/reset-password`, `POST /api/v1/auth/send-verification-email`,
`GET /api/v1/auth/verify-email`; plus our enveloped `GET /api/v1/me`
(current user + memberships). Self-registration is enabled (Phase 0's
admin-provisioned default superseded): anyone may register, then create an
organization (becoming its `org_admin`) or be expected to join via a future
invitation flow (Phase 7 email).

Organizations & memberships (**implemented Phase 2 subset**; tenant taken
from the `x-organization-id` header, never a client-trusted path id):
`POST/GET /organizations`, `POST /organizations/switch`,
`GET/PATCH /organization`, `GET /organization/members`,
`GET /organization/members/:membershipId`,
`PATCH /organization/members/:membershipId/role`,
`POST …/deactivate`, `POST …/reactivate`, `GET /organization/audit`.
Planned for later phases: `GET/PATCH /organizations/:id` platform surface,
invitations, `GET/POST /roles`, `PATCH /roles/:id` (custom roles, ADR-0016).

Dashboard (**implemented Phase 3**): `GET /dashboard/overview` behind the
shared `requireAuth -> tenantContext` chain (tenant from the
`x-organization-id` header; foreign/suspended orgs → non-disclosing 404).
Returns enveloped `{ organization, membership|null, superAdminView,
memberCount|null, requestCounts|null, recentActivity|null }` where `memberCount` requires
`organization.members.read` and `recentActivity` (latest 5 audit rows)
requires `organization.audit.view` — unauthorized slices are `null`,
never zeroed or fabricated. `requestCounts` (Phase 4) requires
`requests.view` and counts only caller-visible rows:
`{open, awaitingReview, inProgress, resolved}` mapped from request
statuses. `workOrderCounts` (Phase 5) requires `work_orders.view` and
counts only caller-visible work-order rows:
`{open, inProgress, onHold, pendingVerification, unassigned, mine}`.
Super Admin without membership gets
`superAdminView: true` with `membership: null` and must select an
organization explicitly; tenant rows are never aggregated cross-org.
No other operational metrics exist until Phases 6–8 ship their tables.

Locations: `GET /locations` (tree or flat list w/ `parentId`), `POST`,
`PATCH /locations/:id`, `DELETE /locations/:id` (guarded).

Assets: `GET /assets` (filters: category, location, status, search),
`POST`, `GET/PATCH/DELETE /assets/:id`, `GET /assets/:id/history`
(requests + work orders), `GET/POST /asset-categories`.

Maintenance requests (**implemented Phase 4**; see
`docs/MAINTENANCE_REQUESTS.md` + ADR-0017):
`GET /requests` (filters: status, priority, category, `q` search;
`limit` default 20/max 100 + `offset`; returns `{items, total, limit,
offset}` sorted `created_at desc`), `POST`, `GET /requests/:id`
(detail), `PATCH /requests/:id` (editable fields + required
`expectedVersion`), `POST /requests/:id/transitions`
`{action, expectedVersion, reason?}` — actions: `start_review`,
`approve`, `reject`, `return`, `begin_work`, `resolve`, `verify_close`,
`reject_verification`, `cancel`, `reopen` (pure shared lifecycle matrix;
insufficient permission → 403, illegal for current status → 409,
stale version → 409, invisible → non-disclosing 404),
`POST /requests/:id/assignment` `{assigneeMembershipId|null,
expectedVersion}`, `GET/POST /requests/:id/comments`,
`GET /requests/:id/activity` (audit-backed timeline).
Row visibility: `requests.review` holders (and explicit Super Admin org
view) see org-wide; others only requests where they are requester or
assignee. Internal comments require `requests.view_internal_notes`;
critical priority requires `requests.change_priority`.
Phase 5: `POST /requests/:id/convert` (→ work order).

Work orders (**implemented Phase 5**; conversion-only — there is no
standalone create; see `docs/WORK_ORDERS.md` + ADR-0018):
`POST /requests/:id/convert` → work order (idempotent: second call
returns the existing WO, `200`; `WO-`+6-digit number via per-org counter;
atomic conversion + dual audit rows `request.converted` +
`work_order.created`); `GET /work-orders` (filters: status, priority,
assignee, requester, category, `q` search; queue views `mine`/
`unassigned`/`pending_verification`; `limit` default 20/max 100 +
`offset`; returns `{items, total, limit, offset}` sorted `created_at
desc`), `GET /work-orders/:id`, `POST /work-orders/:id/assignment`
`{assigneeMembershipId|null, expectedVersion}` — target must be active
same-org membership with role `technician|facility_manager|org_admin`
(`422` bad target; `409` if WO locked in a non-assignable status),
`POST /work-orders/:id/transitions`
`{action, expectedVersion, reason?}` — actions: `start_work|hold|resume`
(anyone with `work_orders.update` on a visible WO), `verify_close` and
`reject_verification` (`work_orders.verify`, but the person who submitted
the completion cannot verify/reject their own — separation of duties,
403), `cancel` (`work_orders.cancel`, org_admin + facility_manager);
`GET/POST /work-orders/:id/completion` (submit append-only completion
evidence `{summary, expectedVersion}` — `work_orders.complete`, assignee
or assign-holder, only from `in_progress`; list is read-only audit
evidence; `summary` never enters audit metadata), `GET/POST
/work-orders/:id/comments` (internal-note filtering), `GET
/work-orders/:id/activity` (audit-backed timeline). Row visibility:
`work_orders.view` holders (and explicit Super Admin org view) see
org-wide; others only WOs where they are assignee or source-requester.
Stale version → 409; illegal-for-status → 409; insufficient permission →
403; invisible → non-disclosing 404. Terminal statuses never reopen.

Technicians (**derived, Phase 5**): `GET /technicians` — directory of
active `organization_memberships` with role `technician` (no separate
profile/skills/availability table; none recorded), enriched with live
active/in-progress assignment counts; `technicians.view` required
(`403` otherwise). No `POST/PATCH/skills/assignments/performance`
surface — those are Phase 6+.

Attachments: `POST /attachments/initiate`, `POST /attachments/:id/complete`,
`GET /attachments/:id/download` (→ presigned URL JSON), `DELETE /attachments/:id`.
Attach targets `requestId` or `workOrderId` (exactly one, Zod-refined).

Categories/SLA/automation: `GET/POST/PATCH /maintenance-categories`,
`GET/POST/PATCH /sla-policies`, `GET/POST/PATCH /automation-rules`,
`POST /automation-rules/:id/test`.

Schedules (Phase 6): `GET/POST/PATCH /maintenance-schedules`.

Notifications: `GET /notifications` (+unread count), `POST /notifications/read-all`,
`PATCH /notifications/:id/read`.

Analytics: `GET /analytics/overview`, `GET /analytics/requests-trend`,
`GET /analytics/sla-compliance`, `GET /analytics/technician-performance`,
`GET /analytics/costs`, `GET /analytics/export` (CSV; permission-gated).

Admin/audit: `GET /audit-logs` (org or platform scope), `GET /health`,
`GET /ready`.

## 7. File transfers

JSON metadata only through the API. Uploads/downloads use short-lived
presigned URLs issued after authorization (ARCHITECTURE §3). Limits
(enforced in `initiate` + verified on `complete`): max size from
`organization_settings.attachment_max_mb` (default 10 MB, hard cap 100 MB
in v1 — well under Neon single-request 5 GiB), allow-listed MIME types
(images, PDF, common docs — finalized Phase 4 with magic-byte sniffing).

## 8. Idempotency & concurrency

- Mutations accepting transitions include the expected current status;
  mismatch → `409 conflict` (optimistic concurrency, no silent overwrite).
- `POST /requests/:id/convert` is idempotent: second call returns the
  existing work order (200) rather than creating a duplicate.
- Client-generated `Idempotency-Key` header support for create endpoints
  is a Phase 4/5 enhancement if retry storms appear; not in v1 baseline.

## 9. Rate limiting

Per-IP + per-user token buckets at the edge (Phase 2): auth endpoints
strict (implemented defaults: 10/min credential endpoints, 600/min general
API, `429 rate_limited` + `Retry-After`), general API generous (free-tier
100k req/day budget). Limits exist from day one on auth; numbers tuned in
Phase 9.

## 10. OpenAPI

Hono `@hono/zod-openapi` (or equivalent) evaluation in Phase 1; if adopted,
`/api/v1/openapi.json` is generated from the shared schemas — the schemas
remain the source of truth either way. Not a Phase 0 commitment.
