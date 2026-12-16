# Implementation Status

**Phase:** 2 — Authentication, sessions, tenancy & RBAC
**Status:** Implemented locally (backend `8db1732`, frontend Gate F commit).
Live Neon evidence for migration `0001` and the storage round-trip remains
blocked only by this sandbox's DNS (see Blocked below); auth/tenancy behavior
is verified with real Better Auth against the memory adapter plus PGlite
embedded-PostgreSQL atomicity tests. Email delivery is deliberately not
configured in Phase 2 (ADR-0014).
**Date:** 2026-12-16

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
      (9 tables total) — **not yet applied to live Neon** (sandbox DNS)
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

## Blocked (environment, not code)

1. **Sandbox DNS cannot resolve Neon hosts.** Node returns `ENOTFOUND` for
   the DB endpoint (`ep-lively-…c-9.us-east-2.aws.neon.tech`) and storage
   host (`br-muddy-lab-…storage.c-9.us-east-2.aws.neon.tech`) despite
   `nslookup 8.8.8.8` resolving and `dns.setServers(['8.8.8.8'])`;
   `example.com`/`console.neon.tech` work. Consequences:
   - `npm run db:ping` and `drizzle-kit migrate` from this environment
     cannot reach Neon (migration `0000` applied via MCP; **`0001` generated
     but not yet applied/tested against live Neon** — PGlite proves embedded
     PostgreSQL behavior, not Neon connectivity/auth).
   - `npm run storage:live-test` (signed PUT → HEAD → unsigned-GET
     rejection → presigned GET → DELETE) cannot complete here.
   - Wrangler `/ready` here reports `database: error` /
     `storage: configured`, not a live `ok`.
     **Action needed:** run `db:ping`, `db:migrate`, and `storage:live-test`
     from a DNS-capable machine (or Workers runtime) and record `ok` evidence.
2. **Workers Free 10 ms CPU vs Better Auth password hashing** is unverified
   until a real deploy; watch for Error 1102 (ADR-0014 fallback: Neon Auth).
3. **npm audit:** 4 moderate `esbuild` entries remain in the dev-only
   `drizzle-kit` chain (disposition above); no production/runtime findings.
   Revisit before deploy.

## Not started (by design — later phases)

Main app UI/dashboard (Phase 3), custom roles/multi-role memberships
(Phase 3, ADR-0016), requests/work orders/assets/locations (Phases 4–6),
email provider + invitations + email-verification enforcement (Phase 7),
RLS (deferred, ADR-0015), MFA (Phase 9). No fake operational data ships
anywhere; future nav items are disabled.

## Known limitations & unresolved questions

1. **Email delivery unconfigured** — reset/verification mail uses a dev-only
   logging transport; production requires the Phase 7 provider and flipping
   `requireEmailVerification` on (ADR-0014).
2. **Interactive transactions + RLS unproven** — `neon-http` has neither;
   Phase 2 uses single-statement CTEs (ADR-0015). Revisit when Phase 4
   transitions need multi-caller atomicity beyond one statement.
3. **Invitations deferred** — `invited` membership status is reserved/unused
   until Phase 7 email exists (ADR-0016).
4. **Free-tier figures are a 2026-12-16 snapshot** — re-verify at deploy.
5. **License TBD** by owner.

## Next step — Phase 3 prerequisites

1. From a DNS-capable environment: `db:ping`, `db:migrate` (applies `0001`),
   `storage:live-test` → record live evidence above.
2. Deploy smoke: Better Auth sign-in under Workers Free CPU limits.
3. Phase 3: app frame/dashboard shell on top of the existing `AppShell`,
   session/me + org switcher (done), custom-role tables if scheduled.

**Phase 2 completion statement:** Authentication, server-side sessions,
organization onboarding/tenancy, permission-based RBAC, audit logging, and
the protected frontend flows are implemented and tested locally (memory
adapter + PGlite + mocked-fetch UI tests); the only outstanding evidence is
live Neon application of migration `0001`, live storage round-trip, and
Workers CPU behavior — all explicitly blocked/recorded above.
