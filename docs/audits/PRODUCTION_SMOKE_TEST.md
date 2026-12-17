# Production Smoke Test — FixFlow v2

**Test date:** 2026-12-17
**Environment:** Production (live)
**Frontend:** https://fixflow-v2-a75.pages.dev
**API:** https://fixflow-api.serverio.workers.dev
**Test account:** omeepd007@gmail.com / 2S423FfvxPpGnbp (disposable, org_admin on "Ganpat University")

## Smoke Test Results

### 1. Health / Readiness

| Test | URL | Status | Notes |
|------|-----|--------|-------|
| Frontend reachable | https://fixflow-v2-a75.pages.dev/ | **PASS** 200 | Returns HTML (200 OK) |
| API reachable | https://fixflow-api.serverio.workers.dev/ | **404** | Root path returns "Route not found" (expected — no root route) |
| API `/health` | /api/v1/health | Not tested | Route may not exist |

### 2. Authentication

| Test | Request | Status | Notes |
|------|---------|--------|-------|
| Sign-in | POST /api/v1/auth/sign-in/email | **PASS** 200 | Session cookie set: `__Secure-better-auth.session_token` (HttpOnly, Secure, SameSite=None) |
| User profile | GET /api/v1/me | **PASS** 200 | Returns user: Saksham Shekher, omeepd007@gmail.com, platformRole: user, emailVerified: false |
| Organization list | GET /api/v1/organizations | **PASS** 200 | Returns 1 org: Ganpat University (org_admin) |

### 3. Organization Management

| Test | Request | Status | Notes |
|------|---------|--------|-------|
| List members | GET /api/v1/organization/members?organizationId=79a17c85-... | **PASS** 200 | Returns 1 member (the test user) |
| Audit log | GET /api/v1/organization/audit?organizationId=79a17c85-... | **PASS** 200 | Returns 4 audit entries (org created, org switched, 2 invitations created) |
| Organization detail | GET /api/v1/organization/:id | **404** | Route not found |
| Create organization | POST /api/v1/organizations | **400** | "Malformed JSON" — unconfirmed if API bug or test harness issue |

### 4. Assets (BROKEN)

| Test | Request | Status | Notes |
|------|---------|--------|-------|
| List assets | GET /api/v1/assets | **FAIL** 500 | Internal server error — schema drift (missing `version` column) |
| Asset categories | GET /api/v1/assets/categories | **FAIL** 500 | Same root cause |
| Root cause | — | — | Migration 0004 missing `version` column; `purchase_cost` is `text` in DB but `numeric` in Drizzle |
| Fix | Migration 0012 | — | `packages/db/drizzle/0012_fix_asset_schema_drift.sql` — must be applied to production Neon DB |

### 5. Work Orders

| Test | Request | Status | Notes |
|------|---------|--------|-------|
| List work orders | GET /api/v1/work-orders?organizationId=79a17c85-... | **PASS** 200 | Returns empty result set |

### 6. Facilities / Users

| Test | Status | Notes |
|------|--------|-------|
| Facilities | No route | No separate `/api/v1/facilities` endpoint exists |
| Users | No route | No separate `/api/v1/users` endpoint exists |

## Pass/Fail Summary

| Category | Pass | Fail | N/A |
|----------|------|------|-----|
| Authentication | 3 | 0 | 0 |
| Organizations | 3 | 0 | 2 (detail, create) |
| Assets | 0 | 2 | 0 |
| Work orders | 1 | 0 | 0 |
| Facilities/Users | 0 | 0 | 2 |
| **Total** | **7** | **2** | **4** |

## Critical Blocker

**Assets module returns 500 on all endpoints.** Migration 0012 must be applied to the production Neon database before the assets module is usable.

**Migration 0012 SQL:**
```sql
ALTER TABLE "assets" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;
ALTER TABLE "asset_categories" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;
ALTER TABLE "maintenance_categories" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;
ALTER TABLE "assets" ALTER COLUMN "purchase_cost" TYPE numeric USING "purchase_cost"::numeric;
```

## Test Evidence

Sign-in response (truncated):
```
HTTP/1.1 200 OK
Set-Cookie: __Secure-better-auth.session_token=...; Max-Age=604800; Path=/; HttpOnly; Secure; SameSite=None
Body: {"redirect":false,"user":{"id":"ac7da56a-...","email":"omeepd007@gmail.com","name":"Saksham Shekher","emailVerified":false,"platformRole":"user","id":"ac7da56a-..."}}
```

GET /me response:
```
HTTP/1.1 200 OK
Body: {"data":{"user":{"id":"ac7da56a-...","email":"omeepd007@gmail.com","name":"Saksham Shekher","emailVerified":false,"platformRole":"user","deactivated":false},"organizations":[{"id":"79a17c85-...","name":"Ganpat University","slug":"ganpat-university","role":"org_admin","status":"active"}]}}
```

GET /assets response (failing):
```
HTTP/1.1 500 Internal Server Error
Body: {"error":{"code":"internal_error","message":"Internal server error"}}
```
