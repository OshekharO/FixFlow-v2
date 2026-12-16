# Architecture

## 1. Architectural style

**Modular monolith, two deployables.** One frontend (Cloudflare Pages) and
one backend (Cloudflare Workers + Hono) with internal modules matching the
logical components below. Modules communicate through typed service
functions inside the API — no network hops between modules. Microservices
are explicitly rejected for now: with a small team and free-tier limits,
operational simplicity and transactional consistency (request → work order
conversion must be atomic) matter more than independent scaling.

```
┌────────────────────────────── Cloudflare Pages ──────────────────────────────┐
│ apps/web  React + Vite SPA                                                   │
│  pages · components (shadcn/ui) · TanStack Query cache · RHF forms           │
└───────────────┬──────────────────────────────────────────────────────────────┘
                │  HTTPS  /api/v1  (HttpOnly session cookie + CSRF token)
┌───────────────▼──────────────── Cloudflare Workers ──────────────────────────┐
│ apps/api  Hono application                                                   │
│  middleware: logging · CORS · auth · tenant context · permission · errors    │
│  modules:                                                            ┌───────┴───┐
│   auth · organizations · users · requests · work-orders              │ packages/ │
│   technicians · assets · locations · automation · notifications      │ shared    │
│   analytics · admin · audit · attachments                            │ (Zod)     │
└───┬───────────────────┬──────────────────────┬───────────────────────┴────────┘
    │ Drizzle (pooled)  │ S3 API (presigned)   │
┌───▼──────────────┐ ┌──▼───────────────────┐
│ Neon PostgreSQL  │ │ Neon Object Storage  │
│ (Free: 1 GB)     │ │ private bucket (5 GB)│
└──────────────────┘ └──────────────────────┘
```

Shared code: `packages/shared` holds Zod request/response schemas and
permission constants used by both the API (validation) and the web app
(form schemas + types). `packages/db` holds the Drizzle schema and
migrations; only the API imports it at runtime.

## 2. Logical components → module mapping

| #   | Component                | Location                                           | Notes                                                                                                                                |
| --- | ------------------------ | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Frontend app             | `apps/web`                                         | SPA; no SSR in v1 (authenticated internal tool)                                                                                      |
| 2   | REST API                 | `apps/api`                                         | Hono on Workers; `/api/v1`                                                                                                           |
| 3   | AuthN/AuthZ service      | `apps/api/src/modules/auth` + Better Auth (see §7) | Session cookies; RBAC middleware                                                                                                     |
| 4   | Organization/tenant mgmt | `modules/organizations`                            | CRUD, memberships, settings                                                                                                          |
| 5   | Maintenance requests     | `modules/requests`                                 | Lifecycle + comments + timeline                                                                                                      |
| 6   | Work orders              | `modules/work-orders`                              | Conversion, assignment, labor/materials                                                                                              |
| 7   | Technician mgmt          | `modules/technicians`                              | Profiles, skills, workload                                                                                                           |
| 8   | Assets & locations       | `modules/assets`, `modules/locations`              | Registry + hierarchy                                                                                                                 |
| 9   | Automation engine        | `modules/automation`                               | Pure rule functions over plain data (unit-testable), invoked synchronously on transitions; cron-triggered SLA sweep via Workers Cron |
| 10  | Notifications            | `modules/notifications`                            | In-app table; email behind `EmailProvider` interface (Phase 7)                                                                       |
| 11  | Analytics                | `modules/analytics`                                | SQL aggregations scoped by org; Recharts on client                                                                                   |
| 12  | File storage abstraction | `modules/attachments` + `storage/` port            | `AttachmentStorage` interface; Neon S3 adapter + local-dev adapter                                                                   |
| 13  | Audit logging            | `modules/audit`                                    | `audit()` service called by mutating handlers; append-only table                                                                     |

## 3. Request data flow (typical authenticated mutation)

1. Browser → `POST /api/v1/requests` with session cookie, CSRF token, JSON.
2. Hono middleware chain: request-id + structured log → CORS → body limit →
   **auth** (resolve session → user) → **tenant context** (resolve active
   organization from membership; reject if none/not a member) → **permission**
   (route declares required permission; checked against membership roles) →
   **Zod validation** (`packages/shared` schema) → handler.
3. Handler runs in one database transaction: scoped queries
   (`where organization_id = ?`), state-machine check, insert/update,
   history + audit + notification rows.
4. Automation hooks run inside the same transaction where deterministic
   (e.g. priority score), or are queued as notification rows.
5. Response: `{ data, meta }` envelope; errors as `{ error: { code, message,
details } }` with proper HTTP status.

File upload flow (avoids proxying bytes through the Worker — important for
Worker CPU/body limits and Neon egress accounting):

1. `POST /api/v1/attachments/initiate { requestId, fileName, contentType, size }`
   → permission + tenant checks, type/size validation, insert
   `request_attachments` row `status=pending`, generate object key
   `org/{orgId}/{entity}/{entityId}/{uuid}`, return **presigned PUT URL**
   (short expiry, e.g. 10 min) + attachment id.
2. Browser uploads directly to Neon Object Storage with the presigned URL.
3. `POST /api/v1/attachments/{id}/complete` → server `HeadObject` verifies
   existence/size/content-type, marks `status=ready`, writes audit row.
4. Downloads: `GET /api/v1/attachments/{id}/download` → authorize (tenant +
   permission + entity access), return presigned GET URL (5 min expiry).
   Bytes never pass through the Worker.

## 4. Multi-tenancy

**Model: shared database, shared schema, `organization_id` on every
tenant-owned table** (database-per-tenant and schema-per-tenant are
rejected: Neon Free allows 100 projects but per-org projects would explode
operational complexity for v1; revisit only with demonstrated need).

Tenant context — established server-side only:

1. Session identifies the user. The client sends an `X-Organization-Id`
   header (or the membership chosen at login is stored server-side in the
   session record) — this is a _selection_, never trusted blindly.
2. Tenant middleware loads the user's membership for that organization;
   missing membership → `403`. Super Admins may select any organization
   (audited) or a platform scope with no organization.
3. The resolved `organization_id` + membership id are attached to the
   request context (`c.get('tenant')`). Handlers receive org-scoped
   repositories; **every query includes `organization_id = tenant.orgId`**.
   Drizzle queries are built through an `orgScope(table)` helper to make
   unscoped queries a deliberate, reviewable exception.
4. Cross-tenant IDs in URLs (e.g. another org's request id) resolve to
   `404`, not `403`, to avoid existence leaks. Membership/permission
   failures on the caller's own org return `403`.

Database-level enforcement (defense in depth):

- `organization_id uuid NOT NULL REFERENCES organizations(id)` on every
  tenant table; composite indexes starting with `organization_id`.
- Composite foreign keys where a child references a sibling tenant row
  (e.g. `UNIQUE(organization_id, id)` on parents + FK
  `(organization_id, parent_id)`) so cross-tenant references are impossible
  even if application code errs. Applied to the highest-risk relations
  (requests→locations/assets, work orders→requests/technicians).
- **PostgreSQL Row-Level Security** was evaluated in Phase 2 and **deferred**
  (ADR-0015): the pooled `neon-http` driver has no session for `SET LOCAL`.
  Multi-table writes use single-statement data-modifying CTEs for atomicity;
  application-level `organization_id` scoping remains the primary boundary
  and is mandatory regardless of any future RLS layer.

## 5. Data flows

- **Lifecycle:** Request submitted → automation assigns category/priority
  defaults → Facility Manager reviews → approve → convert creates WorkOrder
  (+ assignment suggestion from skills/availability/workload) → Technician
  accepts, progresses, records labor/materials, attaches evidence →
  completes → Requester verifies (or rejects with comment → rework) →
  analytics aggregations read the same tables; audit table records actors.
- **Notifications:** transition handlers insert `notifications` rows in the
  same transaction; UI polls/subscribes via TanStack Query invalidation.
  Email (Phase 7) reads pending rows through the `EmailProvider` port.
- **SLA/escalation:** Workers Cron (e.g. every 15 min) runs the automation
  SLA sweep: finds breaches/impending breaches per org policy, writes
  notifications + audit rows. Idempotency key per (entity, policy, breach
  window) prevents duplicates.
- **Analytics:** read-only aggregation queries with `organization_id` scope
  and indexed date ranges; CSV export streams from the API (no client-side
  full-dataset exports).

## 6. Background work on free tier

Cloudflare Workers Free allows 100,000 requests/day and 10 ms CPU per
invocation (verified via Cloudflare docs, Dec 2026). Consequences baked
into this design:

- Handlers stay thin: validation in Zod (cheap), SQL via Drizzle (network
  wait does not consume CPU). Avoid CPU-heavy work (image processing,
  password hashing with expensive JS implementations — see §7).
- Presigned uploads/downloads keep file bytes off the Worker.
- Cron triggers: 5 per account on Free — budget them (SLA sweep, digest).
- No WebSocket server in v1; use polling with TanStack Query refetch
  intervals (notifications, dashboards). Realtime is a paid/complexity
  trade-off deferred until justified.

## 7. Authentication decision (resolved in Phase 2 — ADR-0014)

**Decision (implemented):** **Self-hosted Better Auth on Workers** with the
Drizzle adapter against our Postgres (`basePath: /api/v1/auth`), superseding
ADR-0005's spike framing. Server-side Postgres sessions; HttpOnly cookies;
7-day absolute + 24h sliding expiry; cookie cache disabled; live
deactivation checks per request; strict Origin allow-list via Better Auth
`trustedOrigins` plus our origin guard. Production email delivery is **not**
configured in Phase 2 (ADR-0014): a Phase 7 provider is required before
production, and `requireEmailVerification` stays `false` until then so
sign-in cannot brick. Residual risk: Better Auth password hashing under the
Workers Free 10 ms CPU budget — monitor for Error 1102 after deploy; the
fallback is Neon Managed Better Auth behind the same routes/middleware
(middleware depends only on a `SessionUser` shape, never on auth internals).

Criteria the spike verified (records in DECISIONS ADR-0014):

1. Runs correctly on Cloudflare Workers Free (10 ms CPU): password hashing
   cost. Argon2/bcrypt in pure JS may blow the CPU budget → prefer
   WebCrypto-based hashing or managed auth where hashing is offloaded.
2. HttpOnly, Secure, SameSite session cookies + CSRF token pattern works
   with our separate Pages/Workers origins.
3. User id can be linked to our `users`/`organization_memberships` tables;
   role/permission data stays in our DB (this architecture's tables), the
   auth provider owns credentials/sessions only.
4. Email verification + password reset flows; admin can disable users.
5. No payment card required on the chosen free tier.

Hard rules regardless of outcome: sessions are server-side revocable;
cookies `HttpOnly; Secure` with `SameSite=Lax` same-site or
`SameSite=None; Secure` for the cross-site Pages↔Workers production split;
mutations require CSRF-safe origin checks; all authorization (tenant +
permission) is enforced in our API middleware, never by the auth library.

## 8. Error handling & observability

- Central Hono `onError`: known `AppError` → coded JSON; unknown → logged
  with request id, generic 500 (no stack/SQL leakage). Zod failures → `422`
  with field issues.
- Structured logs (JSON lines) with `requestId`, `orgId`, `userId`, route,
  status, latency. No secrets/PII in logs (emails hashed/masked if needed).
- Health endpoints: `GET /health` (process), `GET /ready` (DB ping).
- Client: TanStack Query error boundaries + toast mapping from error codes.

## 9. Versioning & evolution

- API versioned by path (`/api/v1`); additive changes only within v1.
- DB changes via Drizzle migrations only; expand/contract for destructive
  changes; migrations run in CI against a Neon branch first.
- Shared Zod schemas version with the API; web and api deploy together.

## 10. Open spikes carried into Phase 1/2 (recorded, not blocking Phase 0)

1. S3 presigning from Workers: `@aws-sdk/client-s3` bundle/CPU vs a minimal
   SigV4 signer (e.g. `aws4fetch`). Gate: upload+download round-trip on a
   Neon dev branch within Workers Free CPU limits. (Phase 1)
2. Better Auth managed-vs-self-hosted on Workers (see §7). (Phase 2 —
   resolved: self-hosted, ADR-0014; live CPU evidence pending deploy)
3. RLS with `SET LOCAL` over Neon pooled endpoint + Drizzle transactions.
   (Phase 2 — resolved: deferred, ADR-0015; CTE atomicity instead)
4. Neon Object Storage region of the created project (must be one of the
   four supported regions). (Phase 1, before first bucket)
