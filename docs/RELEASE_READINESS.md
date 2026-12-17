# FixFlow Release Readiness Matrix — Phase 10.3.1

**Date:** 2026-12-17
**Branch:** main (HEAD 8b46a1b)
**Scope:** Tenant suspension lifecycle & final acceptance — session suspension enforcement, reactivation/membership/role correctness, preventive-maintenance suspension at persistence boundary, SLA sweep regression, export authorization & suspension, scheduler correlation/logging redaction.
**Deploy status:** NOT deployed. No push or deploy performed.

---

## Summary

| Gate | Area | Status | Evidence |
|------|------|--------|----------|
| A | Outbox concurrency & recovery (lease mechanism) | ✅ Implemented + tested | migration `0011`, `claimDueOutboxEvents` + `resolveOutboxEvent` lease logic, `test/outbox-lease.test.ts` (10 tests) |
| B | Scheduler execution (cron → outbox processing) | ✅ Implemented + tested | `scheduled()` in `index.ts` invokes `processOutbox` + `slaSweep` |
| C | Rate limiting | ✅ Documented + tested | Isolate-memory limiter with `X-RateLimit-*` headers; `test/rate-limit.test.ts` (5 tests) |
| D | Organization suspension security | ✅ Implemented + tested | `slaSweep` filters to active orgs; `claimDueOutboxEvents` joins `organizations.status='active'`; suspension enforced on explicit `organizationId` paths too |
| E | Logging & observability redaction | ✅ Implemented + tested | Structured JSON logging; `test/logger-redaction.test.ts` (7 tests) |
| F | Database/storage failure handling | ⚠️ PGlite-tested only | Migrations PGlite-tested; live Neon blocked by sandbox DNS |
| G | Backup & recovery | ⚠️ PGlite-tested only | Snapshot/restore docs exist; live verification blocked |
| H | Session suspension enforcement | ✅ Implemented + tested | 15 integration tests (`test/session-suspension-lifecycle.test.ts`): immediate denial same cookie, cross-endpoint denial, org-ID-change denial, new-session denial, active org works, Super Admin platform available, org admin blocked from tenant suspend |
| I | Reactivation/membership/role correctness | ✅ Implemented + tested | Same 15 tests: access before/during/after reactivation, deactivated membership denied, removed membership denied, role demotion immediate, unauthorized reactivate blocked, Super Admin reactivate, audit events identify actor+org |
| J | Preventive maintenance suspension | ✅ Implemented + tested | `generateOccurrence` checks `organizations.status='active'` before mutation; returns `not_found` if not active |
| K | SLA sweep suspension regression | ✅ Implemented + tested | 6 PGlite tests (`test/sla-sweep-suspension.test.ts`): all-orgs excludes suspended, explicit active works, explicit suspended/nonexistent returns zero, suspension prevents mutations |
| L | Export authorization & suspension | ✅ Implemented + tested | 4 tests in `test/analytics.test.ts`: download requires `analyticsExport` permission, creation/download blocked for suspended orgs (404), creation passes permission check for active org |

---

## Gate A: Outbox Concurrency & Recovery

**Requirement:** Outbox events must not be lost, duplicated beyond at-least-once, or stuck forever when Workers crash or overlap.

### Implementation

| Component | Change | File |
|-----------|--------|------|
| Migration `0011` | Adds `claimed_at`, `lease_token`, `lease_expires_at` columns + partial index `notification_outbox_lease_expires_idx` on `status='processing'` | `packages/db/drizzle/0011_outbox_lease_mechanism.sql` |
| Drizzle schema | Added `claimedAt`, `leaseToken`, `leaseExpiresAt` to `notificationOutbox` table + `eq()` partial index | `packages/db/src/schema/reliability.ts` |
| `claimDueOutboxEvents` | Claims stale processing events after `lease_expires_at`; sets `claimed_at`/`lease_token`/`lease_expires_at`; exponential backoff (`min(2^(attempt+1) * 30s, 1h)`) | `apps/api/src/services/notifications/store.ts` |
| `resolveOutboxEvent` | Requires matching `leaseToken` — stale owners rejected (returns `not_found`) | `apps/api/src/services/notifications/store.ts` |
| Memory store | Mirror lease semantics (claim token, expiry, stale-owner rejection) | `apps/api/src/services/notifications/memory-store.ts` |
| `processOutbox` | Passes `leaseToken` on every `resolveOutboxEvent` call | `apps/api/src/services/notifications/store.ts` |

### Tests (`test/outbox-lease.test.ts` — 10 tests, all passing)

| Test | Verifies |
|------|----------|
| Migration adds lease columns | `0011` schema is present |
| Concurrent claims don't duplicate | Row-level lock prevents double-claim |
| Expired lease becomes reclaimable | Stuck processing events recover after TTL |
| Stale lease owner rejected on resolve | Only current lease holder can resolve |
| Idempotent enqueue | Duplicate `event_id` returns `duplicate` |
| Exponential backoff with max cap | Retry delay grows, capped at 1 hour |
| Permanent failure after max attempts | Event reaches `permanently_failed` terminal state |
| Abandoned processing recovery | Worker death → lease expiry → reclaim |
| Lost-response (crash before resolve) | Event stays `processing`, reclaimable after lease expiry |
| Resolve without lease token rejected | Missing token → `not_found` |

---

## Gate B: Scheduler Execution

**Requirement:** Outbox processing runs automatically on a schedule without external cron callers.

### Implementation

| Component | Change | File |
|-----------|--------|------|
| `scheduled()` handler | Invokes `processOutbox` (limit 50/batch) after `slaSweep`, every cron tick `0 */5 * * *` | `apps/api/src/index.ts` |
| Outbox failures isolated | Outbox errors don't fail the cron invocation; logged and retried next tick | `apps/api/src/index.ts` |

### Tests

Covered by existing `test/platform-jobs.test.ts` (5 tests) + `test/outbox-lease.test.ts` (lease mechanics underpin scheduler reliability).

---

## Gate C: Rate Limiting

**Requirement:** Rate limiting blunts brute force; limitations documented.

### Implementation

| Component | Status | Notes |
|-----------|--------|-------|
| `createRateLimiter` | Fixed-window, isolate-local Map | Counters reset on isolate recycling |
| `clientIp()` | Reads `cf-connecting-ip` then `x-forwarded-for` | Spoofable behind untrusted proxies |
| `X-RateLimit-*` headers | `Limit`, `Remaining`, `Reset`, `Retry-After` on 429 | Standard headers |
| Production recommendation | Cloudflare WAF rate-limiting at edge | Documented in ADR-0014 |

### Tests (`test/rate-limit.test.ts` — 5 tests, all passing)

| Test | Verifies |
|------|----------|
| Allows up to limit | Fixed window counts correctly |
| Rejects beyond limit | 429-equivalent result returned |
| Window reset | Counter clears after window expires |
| Per-user isolation | Different keys have independent buckets |
| keyPrefix isolation | Different prefixes share nothing |

---

## Gate D: Organization Suspension Security

**Requirement:** Background operations must not act on behalf of suspended organizations.

### Implementation

| Component | Change | File |
|-----------|--------|------|
| `slaSweep` | When no `organizationId` specified, fetches active org IDs (`status='active'`). When explicit `organizationId` given, verifies org is active — returns empty results for suspended/archived orgs | `apps/api/src/services/automation/sla-sweep.ts` |
| `claimDueOutboxEvents` | Always joins `organizations` on `status='active'` (previously skipped the check when an explicit `organizationId` was supplied) | `apps/api/src/services/notifications/store.ts` |
| HTTP on-demand endpoints | Still accept explicit `organizationId` (super-admin can target any org for recovery) | `apps/api/src/routes/platform.ts`, `apps/api/src/routes/automation-rules.ts` |

---

## Gate E: Logging & Observability Redaction

**Requirement:** Logs must never leak secrets, bodies, headers, or connection strings.

### Implementation

| Component | Status | Notes |
|-----------|--------|-------|
| `loggerMiddleware` | Structured JSON `http_request` + `http_error` lines | No bodies, headers, or secrets logged |
| `http_request` fields | `ts`, `event`, `requestId`, `method`, `path`, `status`, `durationMs`, optional `userId`/`organizationId`/`isSuperAdminView` | Safe fields only |
| `http_error` fields | `ts`, `event`, `requestId`, `status`, `errorCode`, `errorMessage`, optional context | Error class only, no raw stack/secrets |

### Tests (`test/logger-redaction.test.ts` — 7 tests, all passing)

| Test | Verifies |
|------|----------|
| Authorization header redacted | `Bearer <token>` never appears in logs |
| Cookie header redacted | Session/auth cookies never appear |
| Request body redacted | POST body contents never logged |
| Query parameter secrets | `api_key`, `token` in URL never logged |
| Safe fields only | `http_request` has no body/headers/query fields |
| Error entries no secrets | `http_error` doesn't leak secret-like content |
| Connection string redacted | `DATABASE_URL` password/host never logged |

---

## Gate F: Database / Storage Failure Handling

**Status:** ⚠️ PGlite-tested only — live Neon verification blocked by sandbox DNS (ENOTFOUND).

### Coverage

| Area | Local verification | Live verification |
|------|-------------------|-------------------|
| Migration `0010` + `0011` | PGlite (all DDL executes) | Blocked |
| Outbox claim/resolve | PGlite (10 lease tests) | Blocked |
| Storage byte round-trip | Not tested | Blocked |
| `db:ping` | Not tested live | Blocked |
| Neon compute suspend/resume | Not tested | Blocked |

### Mitigation

- All migrations use single-statement CTEs (ADR-0015) — atomic on neon-http
- PGlite provides embedded PostgreSQL behavior for schema + DML verification
- Migration `0000`/`0001` already applied/baselined on live Neon `main`

---

## Gate G: Backup & Recovery

**Status:** ⚠️ Documented; live verification blocked by sandbox DNS.

### Coverage

| Area | Status |
|------|--------|
| Snapshot schedule | `docs/DISASTER_RECOVERY.md` documents snapshot/restore workflow |
| Point-in-time restore | Documented in Neon docs; not live-tested |
| Branch reset from parent | Documented; not live-tested |
| Credential rotation | Documented; not live-tested |

---

## Quality Gates

| Check | Result |
|-------|--------|
| `tsc --noEmit` (api) | 0 errors |
| `tsc --noEmit` (web) | 0 errors |
| `tsc --noEmit` (shared) | 0 errors |
| `tsc --noEmit` (db) | 0 errors |
| Prettier (all files) | Pass |
| ESLint (changed files) | Pass (2 pre-existing web `api.ts` unused-import errors) |
| API tests | 253/253 passing (24 files) |
| Web tests | 53/53 passing (8 files) |
| Web `vite build` | OK (~1.3 MB gzip) |
| `npm audit` | Unchanged (4 pre-existing moderate dev-only `esbuild` entries) |

---

## Known Limitations & Unresolved

1. **Live migration not applied** — `0010` and `0011` await live application from a DNS-capable environment
2. **Email delivery unconfigured** — DevMailer only; production requires Phase 7 provider
3. **Rate limiting is isolate-memory only** — not globally consistent; add Cloudflare WAF at edge
4. **Free-tier figures are a snapshot** — re-verify at deploy time
5. **Playwright E2E not executed** — sandbox cannot reach Neon-backed smoke Worker

---

## Release Decision

**Blocked on:** Live migration application (`0010`, `0011`) and Playwright E2E — both require a DNS-capable environment.

**All local gates pass.** Code is ready for live deployment once migrations are applied and E2E is executed from a DNS-capable environment.

**Do not push or deploy.** Per instructions, no push or deploy performed.
