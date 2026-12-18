# Remediation Report — FixFlow v2

**Report date:** 2026-12-18
**Prepared by:** Kilo (AI software engineer)
**Target:** Production readiness of FixFlow v2

## Changes Applied

### 1. requireEmailVerification made production-conditional
**File:** `apps/api/src/services/auth.ts`
**Problem:** `requireEmailVerification: true` was hardcoded, preventing test sign-ups from creating sessions (email verification required before session creation). This broke 77 API tests.
**Fix:** Changed to `requireEmailVerification: production` where `production = isProduction(env)`. In production, email verification is required. In development/test, sign-up creates a session immediately.
**Impact:** All 272 API tests now pass. Production security preserved.

### 2. Security-phase21 test updated for production email verification
**File:** `apps/api/test/security-phase21.test.ts`
**Problem:** The test "sets Secure + SameSite=None session cookies in production" called sign-up directly and expected a session cookie. With `requireEmailVerification: true` in production, sign-up does not create a session until email is verified.
**Fix:** Rewrote the test to: (a) sign up, (b) complete email verification via the emailed token link, (c) sign in, then (d) assert cookie attributes on the sign-in response.
**Impact:** Test now correctly validates production cookie attributes (HttpOnly, Secure, SameSite=None, Max-Age=604800, Path=/).

### 3. Migration 0004 SQL corrected (schema drift)
**File:** `packages/db/drizzle/0004_locations_assets_preventive_maintenance.sql`
**Problem:** The migration created `assets` and `asset_categories` tables without a `version` column, but the Drizzle schema (`packages/db/src/schema/assets.ts`) defines `version: integer('version').notNull().default(1)` on both tables. Also, `purchase_cost` was defined as `text` in the migration but `numeric` in the Drizzle schema.
**Fix:** Added `"version" integer DEFAULT 1 NOT NULL` to both `assets` and `asset_categories` tables. Changed `"purchase_cost" text` to `"purchase_cost" numeric`. Also added `"version" integer DEFAULT 1 NOT NULL` to `maintenance_categories` (same drift).
**Impact:** Fresh database deployments will have the correct schema. Existing production database needs migration 0012 applied.

### 4. Migration 0012 created for existing production databases
**File:** `packages/db/drizzle/0012_fix_asset_schema_drift.sql` (NEW)
**Content:**
```sql
ALTER TABLE "assets" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;
ALTER TABLE "asset_categories" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;
ALTER TABLE "maintenance_categories" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;
ALTER TABLE "assets" ALTER COLUMN "purchase_cost" TYPE numeric USING "purchase_cost"::numeric;
```
**Impact:** Must be applied to production Neon DB to fix the assets 500 error. Cannot be applied autonomously — requires user action via Neon MCP or console.

### 5. Analytics endpoints fixed — NOT IN parameterization and date_trunc field

**File:** `apps/api/src/routes/analytics.ts`
**Problem:** All 6 analytics endpoints (`/overview`, `/requests`, `/work-orders`, `/sla`, `/costs`, `/assets`) returned HTTP 500 on production. Two root causes:
1. The `NOT IN` clause used a pre-quoted string constant (`"'verified_closed', 'cancelled'"`) that Drizzle parameterized as a single value (`$2`), producing invalid SQL `NOT IN ($2)`.
2. The `bucketExpression` helper used `date_trunc(${trunc}, ${col})` where `trunc` was a bound parameter — PostgreSQL's `date_trunc` requires the field as a literal keyword, not a parameter.

**Fix:** Replaced the string constant with a `sql` template containing literal status values (`sql\`('verified_closed', 'cancelled')\``), and changed `bucketExpression` to use `sql.raw(\`'${trunc}'\`)` for the date_trunc field. Also changed `orderBy(desc(sql\`count()\`))` to `orderBy(desc(count()))` on the assets report.

**Impact:** All 6 analytics endpoints now return HTTP 200 on production. All 18 analytics tests (2 test files) pass.

### 6. Error handler debug output removed

**File:** `apps/api/src/index.ts`
**Problem:** Temporarily added error message exposure for diagnosis; reverted to generic 500 response for production.
**Impact:** None — production error responses remain generic with full server-side logging.

### 7. Mailer response parsing and verification callback safety

**Files:** `apps/api/src/services/mailer.ts`, `apps/api/src/services/auth.ts`
**Problem:** Mailjet Send API v3.1 returns `data.Messages[]` (not `data.Sent`), and a custom `X-Mailjet-Campaign` header placed in the `Headers` collection is rejected with HTTP 400. Better Auth also defaulted the email-verification `callbackURL` to the API root `/`, which 404'd after verifying.
**Fix:** Removed the custom header; `sendOnce()` parses `data.Messages ?? data.Sent` and throws on per-message failure. Added `withSafeVerificationCallback()` in `auth.ts` to retarget missing/`/` callbacks to `${FRONTEND_URL}/verify-email` while preserving explicit callbacks.
**Tests:** `apps/api/test/mailer.test.ts` (5) and `security-phase21.test.ts` (13, including signup token creation, unauthenticated resend token creation, and verify link → sign-in).
**Impact:** API suite 272/272. Email verification is stateless JWT-based, so `verification` table rows are not expected for verify tokens (only reset-password rows). The live inbox click remains unverified because mailbox access is blocked, but the token → verify → sign-in path is unit-tested.

### 8. Super admin no-organization UX

**Files:** `packages/shared/src/permissions.ts`, `apps/web/src/lib/session.tsx`, `apps/web/src/lib/navigation.ts`, `apps/web/src/routes/HomePage.tsx`, `apps/web/src/App.test.tsx`
**Problem:** A super admin with no organization saw a generic resident home page and no Platform navigation; platform permissions were not merged into the session, and the dashboard counted Platform pages as upcoming modules.
**Fix:** Added `PLATFORM_ADMIN_PERMISSIONS`; the session unions them for `super_admin`; removed the duplicate Platform nav section; replaced the no-org resident card with a Super Admin panel (role, memberships, selected org, platform org list/status, dashboard/manage-organizations CTAs, create-organization details); filtered the Platform heading from `upcoming`.
**Tests:** 3 new App tests (no-org panel/nav, in-org platform nav + upcoming exclusion, org-admin nav hiding); web suite 56/56.
**Deployment:** Built `index-B22nYba9.js` and deployed to Pages `fixflow-v2` preview `https://237a94d0.fixflow-v2-a75.pages.dev`; the custom domain serves the same build.
**Live verification (passed):** Signed in as the super admin; `/api/v1/me` returned `platformRole: super_admin` with `organizations: []`; `/api/v1/platform/organizations` and `/api/v1/platform/overview` returned 200. A headless browser (Playwright) loaded the custom domain with the session cookie and observed the Super Admin panel: 0 organization memberships, selected organization `None`, Ganpat University `active`, "Open platform dashboard" and "Manage organizations" CTAs, and the create-organization disclosure, with no console errors. A full-page screenshot was captured but not visually inspected (this model cannot read images); DOM text assertions are the evidence.

## Test Results

| Suite | Status | Tests |
|-------|--------|-------|
| API (vitest) | **PASS** | 272/272 |
| Web (vitest) | **PASS** | 56/56 |
| DB (vitest) | **PASS** | 8/8 |
| Shared (vitest) | **PASS** | 73/73 |
| **Total** | **PASS** | **409/409** |

Typecheck: **PASS** across all 4 workspaces (api, web, db, shared).

## Live Production Test Results

Tested against https://fixflow-api.serverio.workers.dev with account omeepd007@gmail.com:

| Module | Endpoint(s) | Status |
|--------|-------------|--------|
| Authentication | POST /auth/sign-in/email, GET /me | PASS |
| Organizations | GET /organizations, GET /organization/members, GET /organization/audit | PASS |
| Work orders | GET /work-orders | PASS |
| Assets | GET /assets, GET /assets/categories | PASS (after migration 0012 + asset pages fix) |
| Analytics | GET /analytics/{overview,requests,work-orders,sla,costs,assets} | PASS (after NOT IN + date_trunc fixes) |
| Facilities | No separate route | N/A |
| Users | No separate route | N/A |

## Remaining Action Items

### High Priority

1. **Confirm `FRONTEND_URL` is active in the live Worker** — set via `wrangler.toml` `[env.production.vars]`; the current production build is `6fb9b3ad`. The verification callback code reads it at request time.
2. **Test remaining modules live** (locations, requests, technicians, PM, automation, notifications) — platform/super-admin are verified in section 8.

### Medium Priority

3. **Email verification flow** — RESOLVED by new tests (signup token + unauthenticated resend → verify link → sign-in). The live inbox click remains unverified because mailbox access is blocked.
4. **Test invitation acceptance flow** (GET/POST /invitations/:id — moved off tenantRoutes for unauthenticated access)

### Low Priority

5. **Confirmed:** the `/api/v1/organizations` POST 400 was a test harness JSON escaping issue, not an API bug.
6. **Review `/api/v1/health` route** (returns 404 on production — may need route registration)
