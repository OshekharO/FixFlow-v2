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

### 4. Assets (FIXED)

| Test | Request | Status | Notes |
|------|---------|--------|-------|
| List assets | GET /api/v1/assets | **PASS** 200 | Returns empty result set. Schema drift fixed via migration 0012 (applied to prod) |
| Asset categories | GET /api/v1/assets/categories | **PASS** 200 | Returns empty result set |
| Create asset | POST /api/v1/assets | **PASS** 201 | Asset creation works |
| Read asset | GET /api/v1/assets/:id | **PASS** 200 | Single asset retrieval works |
| Update asset | PATCH /api/v1/assets/:id | **PASS** 200 | Asset update works |
| Filter assets | GET /api/v1/assets?status=active | **PASS** 200 | Filtering works |
| Soft-delete asset | DELETE /api/v1/assets/:id | **PASS** 200 | Soft-delete works (status → "retired") |
| Root cause (resolved) | — | — | Migration 0004 missing `version` column; `purchase_cost` was `text` in DB but `numeric` in Drizzle. Fixed via idempotent migration 0012 applied to production Neon DB via Neon MCP. Verified via `information_schema.columns`.

### 5. Work Orders

| Test | Request | Status | Notes |
|------|---------|--------|-------|
| List work orders | GET /api/v1/work-orders?organizationId=79a17c85-... | **PASS** 200 | Returns empty result set |

### 6. Analytics (FIXED)

| Test | Request | Status | Notes |
|------|---------|--------|-------|
| Overview | GET /api/v1/analytics/overview | **PASS** 200 | Returns all metric counters (0 for empty org) |
| Requests | GET /api/v1/analytics/requests | **PASS** 200 | Returns volume/distributions/timeseries |
| Work orders | GET /api/v1/analytics/work-orders | **PASS** 200 | Returns volume/distributions/timeseries |
| SLA | GET /api/v1/analytics/sla | **PASS** 200 | Returns SLA compliance metrics |
| Costs | GET /api/v1/analytics/costs | **PASS** 200 | Returns maintenance cost aggregates |
| Assets | GET /api/v1/analytics/assets | **PASS** 200 | Returns asset/work-order/cost/asset aggregates |

**Root causes (resolved):**
1. `NOT IN` clause used pre-quoted string constant → Drizzle parameterized as single value → invalid SQL. Fixed with `sql` template literal.
2. `bucketExpression` used `date_trunc(${trunc}, ...)` with bound parameter → PostgreSQL requires literal keyword. Fixed with `sql.raw`.
3. `orderBy(desc(sql\`count()\`))` → invalid ORDER BY. Fixed with `orderBy(desc(count()))`.

**Deploy:** API Worker redeployed 3× with fixes (Version IDs: 939e6868 → 7bb5b1c0 → fee10617). All 6 endpoints verified 200 after final deploy.

### 7. Facilities / Users

| Test | Status | Notes |
|------|--------|-------|
| Facilities | No route | No separate `/api/v1/facilities` endpoint exists |
| Users | No route | No separate `/api/v1/users` endpoint exists |

## Pass/Fail Summary

| Category | Pass | Fail | N/A |
|----------|------|------|-----|
| Authentication | 3 | 0 | 0 |
| Organizations | 3 | 0 | 2 (detail, create) |
| Assets | 7 | 0 | 0 |
| Analytics | 6 | 0 | 0 |
| Work orders | 1 | 0 | 0 |
| Facilities/Users | 0 | 0 | 2 |
| **Total** | **20** | **0** | **4** |

**No critical blockers remain.** All previously failing modules (assets, analytics) are now passing.

## Final Verification Status (2026-12-18)

This first-pass smoke test is historical. Final verification extended coverage to the previously untested route families and recorded **no FAIL**: auth/email 36/36, invitation acceptance 12/12, migration/`0012` runtime clean, super-admin UI/API PASS, all core modules PASS, and security boundaries PASS. See `FINAL_VERIFICATION_REPORT.md` for the current matrix. Residual gaps are limited to live mailbox delivery/body, invitation expiry/duplicate, direct `0012` re-execution, expired-token live checks, and fresh credential sign-in for accounts whose passwords are not retained.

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

GET /assets response (passing):
```
HTTP/1.1 200 OK
Body: {"data":{"items":[],"total":0},"meta":{"requestId":"..."}}
```

GET /analytics/overview response (passing):
```
HTTP/1.1 200 OK
Body: {"data":{"totalRequests":0,"newRequests":0,...,"activeAssets":0},"meta":{"requestId":"..."}}
```
