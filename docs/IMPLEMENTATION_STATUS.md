# Implementation Status

**Phase:** 2 — Authentication, sessions, tenancy & RBAC (+ Phase 2.1 hardening)
**Status:** Implemented locally (backend `8db1732`, frontend `09aa444`,
Phase 2.1 commits pending). Migration `0001` is applied to live Neon `main`
and baselined in `drizzle.__drizzle_migrations` (Gate B); atomicity/
isolation proven on a disposable real-Neon branch (Gate C/G). Auth runtime
verified in workerd (Gate A) and real-browser flows pass against the smoke
Worker + Vite dev proxy with no API interception (Gate J). The live storage
byte round-trip and `db:ping` remain blocked only by this sandbox's DNS
(see Blocked). Nothing is deployed. Email delivery is deliberately not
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
      (9 tables total) — applied to live Neon `main` in Phase 2.1 Gate B via
      Neon MCP (backup branch `br-wild-mouse-bed3xo9n` taken first) and
      baselined in `drizzle.__drizzle_migrations`, so `db:migrate` from a
      DNS-capable environment is a no-op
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

### Phase 2.1 (security verification & hardening)

Evidence taxonomy: **implemented** = code merged locally; **tested locally**
= memory adapter / PGlite / jsdom; **tested real DB** = disposable Neon
branch via MCP; **tested Workers** = workerd local (`wrangler dev`);
**tested deployed** = none (no deploy has occurred); **blocked** = sandbox
DNS; **requires-config** = production email/CPU plan.

- [x] Gate A (tested Workers): committed smoke harness
      `apps/api/scripts/auth-smoke/` runs the real `createApp` + Better Auth
      in workerd. Register 200 (267 ms wall), sign-out revokes server-side
      (`/me` → 401), wrong password 401 generic, tampered cookie 401,
      untrusted origin 403. Dry-run bundle ships the `node:crypto` scrypt
      variant (0 noble fallback occurrences) — Workers Free 10 ms CPU is
      still at risk (requires-config: Paid plan or Neon Managed fallback;
      do not weaken hashing).
- [x] Gate B (tested real DB): migration `0001` applied to live Neon `main`
      via MCP after a backup branch; 9 tables / 19 indexes / 8 FKs / 4
      uniques / 3 enums verified; Drizzle history baselined.
- [x] Gate C/G (tested real DB): on disposable branch
      `br-purple-cherry-betqp470`, production CTE shapes proven atomic —
      org+owner+settings+audit in one statement; ghost-user FK violation
      (23503) rolled back all rows; last-owner guard demoted 0 rows;
      cross-tenant update 0 rows; duplicate membership 23505. RLS inventory:
      0 policies, `relrowsecurity=false` on all 9 tables (ADR-0015 as
      designed; app-level scoping is the boundary).
- [x] Gate I: failed sign-ins now audited as `auth.login_failed` (actor
      null, metadata `{status}` only — no email/password/token persisted);
      best-effort write with fixed-event failure log.
- [x] Gates D–K tests (`apps/api/test/security-phase21.test.ts`, 9 tests):
      expired session rejected; production cookie flags
      (`HttpOnly; Secure; SameSite=None; Max-Age=604800; Path=/`); unknown-
      email reset is generic 200 with zero mailer calls; reset rate-limit
      429 + `retry-after`; verification completion flips `emailVerified`;
      foreign member/audit access 404 with no cross-tenant audit leakage;
      FM rename 403 / technician members 403; role demotion takes effect
      immediately on the same cookie.
- [x] Gate J (tested Workers + real browser): `apps/web/e2e/integration-auth.spec.ts`
      via `playwright.integration.config.ts` (self-hosted Vite dev + smoke
      Worker, no interception) — register→create-org→organization page and
      logout→login gate both pass (2/2). Found and fixed a real sign-out
      hang (`removeQueries` + blanket `invalidateQueries` stranded the UI
      signed-in after a 200 server sign-out); regression covered in jsdom
      (`App.test.tsx`) and by the integration spec.
- [x] Counts after 2.1: API 54, web 10, shared 2, db 1 (67 total);
      format/lint/typecheck/build exit 0; viewport Playwright 6/6;
      integration Playwright 2/2. `npm audit`: same 4 accepted moderate
      dev-only `esbuild` entries, no new findings.
- [~] Gate L (blocked): live storage PUT/GET/HEAD/DELETE round-trip and
  `db:ping` cannot complete from this sandbox (DNS `ENOTFOUND`).
  Bucket `fixflow-attachments` verified private + empty via MCP;
  signer/memory behavior covered by unit tests. Re-run
  `npm run storage:live-test` and `npm run db:ping` from a DNS-capable
  environment before claiming live storage evidence.

## Blocked (environment, not code)

1. **Sandbox DNS cannot resolve Neon hosts.** Node returns `ENOTFOUND` for
   the DB endpoint (`ep-lively-…c-9.us-east-2.aws.neon.tech`) and storage
   host (`br-muddy-lab-…storage.c-9.us-east-2.aws.neon.tech`) despite
   `nslookup 8.8.8.8` resolving and `dns.setServers(['8.8.8.8'])`;
   `example.com`/`console.neon.tech` work. Consequences:
   - `npm run db:ping` from this environment cannot reach Neon
     (migration `0000`/`0001` both applied via MCP and baselined;
     PGlite proves embedded-PostgreSQL behavior, MCP proves live schema).
   - `npm run storage:live-test` (signed PUT → HEAD → unsigned-GET
     rejection → presigned GET → DELETE) cannot complete here.
   - Wrangler `/ready` here reports `database: error` /
     `storage: configured`, not a live `ok`.
     **Action needed:** run `db:ping` and `storage:live-test`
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

1. From a DNS-capable environment: `db:ping`, `storage:live-test` → record
   live evidence (`db:migrate` is a no-op; `0001` already applied/baselined).
2. Deploy smoke: Better Auth sign-in under Workers Free CPU limits.
3. Phase 3: app frame/dashboard shell on top of the existing `AppShell`,
   session/me + org switcher (done), custom-role tables if scheduled.

**Phase 2 completion statement:** Authentication, server-side sessions,
organization onboarding/tenancy, permission-based RBAC, audit logging, and
the protected frontend flows are implemented and tested locally (memory
adapter + PGlite + jsdom + workerd smoke + real-browser integration), with
migration `0001` applied to live Neon and atomicity/isolation proven on a
disposable real-Neon branch; the only outstanding evidence is the live
storage round-trip, `db:ping` from a DNS-capable host, and Workers CPU
behavior on a real deploy — all explicitly blocked/recorded above. Phase
2.1 is therefore **not** claimed fully verified for deployed guarantees.
