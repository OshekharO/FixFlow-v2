# Implementation Status

**Phase:** 1 — Application infrastructure
**Status:** Implemented locally. Live Neon DB/storage round-trips are blocked
only by this sandbox's DNS (see Blocked below); code paths are verified via
Wrangler smoke tests, mocked-fetch unit tests, and Neon MCP.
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
- [x] Builds: web `vite build` OK; API Wrangler dry-run OK
      (~1290 KiB / ~239 KiB gzip); `typecheck` + `lint` exit 0

## Blocked (environment, not code)

1. **Sandbox DNS cannot resolve Neon hosts.** Node returns `ENOTFOUND` for
   the DB endpoint (`ep-lively-…c-9.us-east-2.aws.neon.tech`) and storage
   host (`br-muddy-lab-…storage.c-9.us-east-2.aws.neon.tech`) despite
   `nslookup 8.8.8.8` resolving and `dns.setServers(['8.8.8.8'])`;
   `example.com`/`console.neon.tech` work. Consequences:
   - `npm run db:ping` and `drizzle-kit migrate` from this environment
     cannot reach Neon (migration was applied via MCP instead).
   - `npm run storage:live-test` (signed PUT → HEAD → unsigned-GET
     rejection → presigned GET → DELETE) cannot complete here.
   - Wrangler `/ready` here reports `database: error` /
     `storage: configured`, not a live `ok`.
     **Action needed:** run `db:ping`, `db:migrate`, and `storage:live-test`
     from a DNS-capable machine (or Workers runtime) and record `ok` evidence.
2. **npm audit:** root install reports 8 vulnerabilities
   (5 moderate, 1 high, 2 critical) — unresolved; revisit before deploy.

## Not started (by design — later phases)

Auth/RBAC/tenancy (Phase 2), all business modules/tables (Phases 2–8).
No fake operational data ships anywhere; future nav items are disabled.

## Known limitations & unresolved questions

1. **Auth hosting undecided** — managed vs self-hosted Better Auth pending
   the Phase 2 spike (Workers Free 10 ms CPU vs password hashing).
2. **Interactive transactions + RLS unproven** — `neon-http` has neither;
   Phase 2 spike must prove the WebSocket driver or single-statement
   equivalents before Phase 4 transitions (ADR-0011).
3. **Email provider undecided** — Phase 7; default in-app only.
4. **Free-tier figures are a 2026-12-16 snapshot** — re-verify at deploy.
5. **License TBD** by owner.

## Next step — Phase 2 prerequisites

1. From a DNS-capable environment: `db:ping`, `db:migrate`,
   `storage:live-test` → record live evidence above.
2. Better Auth managed-vs-self-hosted spike.
3. Transaction/RLS spike; business tables, `organization_memberships`,
   RBAC seeds.

**Phase 1 completion statement:** Monorepo, Worker, SPA, shared contracts,
DB layer, and the Neon storage adapter are implemented and verified to the
extent this environment allows; the only outstanding evidence is live
Neon connectivity, blocked by sandbox DNS and explicitly recorded above.
