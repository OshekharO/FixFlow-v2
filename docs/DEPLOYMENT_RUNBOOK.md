# FixFlow Deployment Runbook

**Version:** 1.0  
**Last Updated:** 2026-12-17  
**Status:** Draft — Pending live migration rehearsal validation

---

## Table of Contents

1. [Pre-Deployment Checklist](#1-pre-deployment-checklist)
2. [Neon Backup & Recovery Strategy](#2-neon-backup--recovery-strategy)
3. [Migration Execution & Verification](#3-migration-execution--verification)
4. [Worker & Pages Deployment](#4-worker--pages-deployment)
5. [Environment Variables & Secrets](#5-environment-variables--secrets)
6. [Post-Deployment Smoke Tests](#6-post-deployment-smoke-tests)
7. [Rollback Procedures](#7-rollback-procedures)
8. [Incident Response](#8-incident-response)
9. [Contacts & Escalation](#9-contacts--escalation)

---

## 1. Pre-Deployment Checklist

### 1.1 Code Quality Gates (Must Pass)

- [ ] All tests pass: `npm test` (397 tests: 263 API / 53 Web / 8 DB / 73 Shared)
- [ ] TypeScript typecheck clean: `npm run typecheck` (all 4 packages)
- [ ] Prettier formatting: `npm run format:check`
- [ ] ESLint: `npm run lint` (exit 0)
- [ ] Builds succeed:
  - Web: `npm run build --workspace=@fixflow/web` (~361 KB gzip)
  - API: `npm run build --workspace=@fixflow/api` (~513 KB gzip)
- [ ] `npm audit` baseline unchanged (4 moderate dev-only `esbuild` entries)

### 1.2 Infrastructure Prerequisites

- [ ] Neon project `fixflow` (or designated production project) accessible
- [ ] Neon branch `main` has read-write compute running
- [ ] DNS resolution to Neon hosts verified from deployment machine
- [ ] Cloudflare account with Workers/Pages access
- [ ] Wrangler authenticated: `wrangler whoami`
- [ ] Cloudflare DNS zone configured for production domains

### 1.3 Database State Verification

```bash
# From DNS-capable environment
cd apps/api
npm run db:ping              # Should return "ok"
npm run db:migrate status    # Shows applied/pending migrations
```

Expected output before deployment:

```
Applied: 0000_initial, 0001_auth
Pending:  0002_phase2_requests, 0003_phase5_work_orders,
          0004_phase6_assets_pm, 0006_phase7_automation,
          0007_phase7_sla_notifications, 0008_phase8_analytics,
          0009_phase9_invitations, 0010_phase10_notifications,
          0011_phase10_outbox_lease
```

### 1.4 Secrets Prepared

All secrets must be available in secure vault/manager before deployment:

| Secret                      | Source                                    | Required For       |
| --------------------------- | ----------------------------------------- | ------------------ |
| `BETTER_AUTH_SECRET`        | Generate: `openssl rand -base64 32`       | Auth sessions      |
| `NEON_DATABASE_URL`         | Neon Console → Connection String          | DB connectivity    |
| `MAILJET_API_KEY`           | Mailjet Account → API Keys                | Production email   |
| `MAILJET_API_SECRET`        | Mailjet Account → API Keys                | Production email   |
| `MAILJET_FROM_EMAIL`        | Verified sender domain                    | Email from address |
| `MAILJET_FROM_NAME`         | Brand name                                | Email display name |
| `STORAGE_ACCESS_KEY_ID`     | Neon Object Storage → Credentials         | File uploads       |
| `STORAGE_SECRET_ACCESS_KEY` | Neon Object Storage → Credentials         | File uploads       |
| `AWS_REGION`                | Neon Object Storage region                | S3 signing         |
| `STORAGE_BUCKET`            | Bucket name (e.g., `fixflow-attachments`) | File uploads       |

---

## 2. Neon Backup & Recovery Strategy

### 2.1 Automated Snapshot Schedule (To Be Configured)

**Target Configuration for `main` branch:**

```json
{
  "schedule": [
    { "frequency": "daily", "hour": 2, "retention_seconds": 604800 },
    { "frequency": "weekly", "day": 0, "hour": 3, "retention_seconds": 2592000 },
    { "frequency": "monthly", "day": 1, "hour": 4, "retention_seconds": 31536000 }
  ]
}
```

**Apply via Neon MCP:**

```bash
# Using Neon MCP tool
Neon_set_snapshot_schedule branch_id=<main-branch-id> schedule='[...]'
```

### 2.2 Manual Pre-Deployment Snapshot

**Before any migration:**

```bash
# Create named snapshot
Neon_create_snapshot branch_id=<main-branch-id> name="pre-deploy-$(date +%Y%m%d-%H%M%S)"
```

Record snapshot ID for potential rollback.

### 2.3 Recovery Procedures

| Scenario          | Procedure                                           | RTO     | RPO           |
| ----------------- | --------------------------------------------------- | ------- | ------------- |
| Migration failure | `Neon_restore_snapshot` with `finalize=true`        | ~5 min  | < 24h (daily) |
| Data corruption   | Point-in-time restore via Neon Console              | ~10 min | < 1h (WAL)    |
| Branch deletion   | `Neon_recover_project` (within 7 days)              | ~15 min | Full          |
| Schema drift      | `Neon_reset_from_parent` with `preserve_under_name` | ~5 min  | Current       |

### 2.4 Verification Steps Post-Recovery

1. `npm run db:ping` → `ok`
2. `npm run db:migrate status` → all migrations applied
3. Run smoke test suite against restored branch
4. Verify application routes respond correctly

---

## 3. Migration Execution & Verification

### 3.1 Migration Order (Critical — Do Not Reorder)

```bash
# Apply in sequence, verify each
0002_phase2_requests.sql
0003_phase5_work_orders.sql
0004_phase6_assets_pm.sql
0006_phase7_automation.sql
0007_phase7_sla_notifications.sql
0008_phase8_analytics.sql
0009_phase9_invitations.sql
0010_phase10_notifications.sql
0011_phase10_outbox_lease.sql
```

### 3.2 Execution Methods

#### Option A: Drizzle Migrate (Recommended)

```bash
cd apps/api
npm run db:migrate        # Applies all pending migrations
npm run db:migrate status # Verify all applied
```

#### Option B: Neon MCP (Branch-Based, Safer)

```bash
# 1. Create disposable branch from main
Neon_create_branch parent_id=<main-branch-id> name="migration-rehearsal-$(date +%s)"

# 2. Apply migrations on disposable branch
# (Use Neon_prepare_database_migration + Neon_complete_database_migration)

# 3. Verify schema on disposable branch
Neon_describe_branch branch_id=<disposable-branch-id>

# 4. Run test suite against disposable branch
DATABASE_URL=<disposable-branch-connection-string> npm test

# 5. If all pass, apply to main
Neon_complete_database_migration apply_changes=true ...

# 6. Delete disposable branch
Neon_delete_branch branch_id=<disposable-branch-id>
```

### 3.3 Per-Migration Verification

After each migration:

```bash
# Check table creation
Neon_get_database_tables branch_id=<branch-id> database_name=neondb

# Verify specific tables exist
Neon_describe_table_schema table_name=<table> branch_id=<branch-id>

# Run related tests
npm test -- --filter="<migration-area>"
```

### 3.4 Baseline Recording

After all migrations applied on `main`:

```bash
cd apps/api
npm run db:migrate status  # Should show all 12 migrations applied
# Record output as evidence
```

---

## 4. Worker & Pages Deployment

### 4.1 Worker Deployment (API)

```bash
cd apps/api

# Dry-run first
wrangler deploy --dry-run --env production

# Actual deployment
wrangler deploy --env production
```

**Expected bindings in production:**

```
env.APP_ENV = "production"
env.LOG_LEVEL = "info"
env.CORS_ORIGINS = "https://app.fixflow.example.com"
env.STORAGE_BUCKET = "fixflow-attachments"
env.AWS_REGION = "us-east-2"
env.DATABASE_URL = "<neon-pooled-connection-string>"
env.BETTER_AUTH_SECRET = "<secret>"
env.MAILJET_API_KEY = "<secret>"
env.MAILJET_API_SECRET = "<secret>"
env.MAILJET_FROM_EMAIL = "noreply@fixflow.example.com"
env.MAILJET_FROM_NAME = "FixFlow"
env.STORAGE_ACCESS_KEY_ID = "<secret>"
env.STORAGE_SECRET_ACCESS_KEY = "<secret>"
```

### 4.2 Pages Deployment (Web)

```bash
cd apps/web
npm run build
wrangler pages deploy dist --project-name=fixflow-web --branch=main
```

**Custom domain:** Configure `app.fixflow.example.com` → Pages project

### 4.3 Post-Deploy Worker Verification

```bash
# Health check
curl https://api.fixflow.example.com/api/v1/health

# Readiness (includes DB + Storage)
curl https://api.fixflow.example.com/ready

# Version
curl https://api.fixflow.example.com/api/v1/version
```

Expected `/ready` response:

```json
{
  "status": "ok",
  "checks": {
    "database": "ok",
    "storage": "ok"
  }
}
```

---

## 5. Environment Variables & Secrets

### 5.1 Worker Secrets (Set via Wrangler)

```bash
cd apps/api

# Auth
wrangler secret put BETTER_AUTH_SECRET --env production

# Database (use pooled connection string for Workers)
wrangler secret put DATABASE_URL --env production

# Mailjet
wrangler secret put MAILJET_API_KEY --env production
wrangler secret put MAILJET_API_SECRET --env production

# Storage (Neon Object Storage credentials)
wrangler secret put STORAGE_ACCESS_KEY_ID --env production
wrangler secret put STORAGE_SECRET_ACCESS_KEY --env production
```

### 5.2 Worker Vars (Non-secret, set in wrangler.toml or via CLI)

```bash
wrangler secret put APP_ENV --env production      # "production"
wrangler secret put LOG_LEVEL --env production    # "info"
wrangler secret put CORS_ORIGINS --env production # "https://app.fixflow.example.com"
wrangler secret put STORAGE_BUCKET --env production # "fixflow-attachments"
wrangler secret put AWS_REGION --env production   # "us-east-2"
wrangler secret put MAILJET_FROM_EMAIL --env production
wrangler secret put MAILJET_FROM_NAME --env production
```

### 5.3 Pages Environment Variables

Set in Cloudflare Dashboard → Pages → Project → Settings → Environment variables:

| Variable            | Value                                    |
| ------------------- | ---------------------------------------- |
| `VITE_API_BASE_URL` | `https://api.fixflow.example.com/api/v1` |
| `VITE_APP_ENV`      | `production`                             |

---

## 6. Post-Deployment Smoke Tests

### 6.1 Automated Smoke Test Suite

Create and run `scripts/smoke-tests.sh`:

```bash
#!/usr/bin/env bash
set -euo pipefail

API="https://api.fixflow.example.com/api/v1"
WEB="https://app.fixflow.example.com"

echo "=== Health & Readiness ==="
curl -sf "$API/../health" | jq -e '.status=="ok"'
curl -sf "$API/../ready" | jq -e '.status=="ok" and .checks.database=="ok" and .checks.storage=="ok"'

echo "=== Auth Flow ==="
# Register
REG=$(curl -sf -X POST "$API/auth/register" \
  -H "Content-Type: application/json" \
  -d '{"email":"smoke-test-'$(date +%s)'@example.com","password":"TestPass123!","name":"Smoke Test"}')
echo "$REG" | jq -e '.user.id'

# Login
LOGIN=$(curl -sf -X POST "$API/auth/login" \
  -H "Content-Type: application/json" \
  -d '{"email":"smoke-test-'$(date +%s)'@example.com","password":"TestPass123!"}')
TOKEN=$(echo "$LOGIN" | jq -r '.token')
echo "$LOGIN" | jq -e '.user.id'

echo "=== Organization ==="
# Create org
ORG=$(curl -sf -X POST "$API/organizations" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"Smoke Test Org","slug":"smoke-test-'$(date +%s)'"}')
ORG_ID=$(echo "$ORG" | jq -r '.id')
echo "$ORG" | jq -e '.id'

echo "=== Requests ==="
# Create request
REQ=$(curl -sf -X POST "$API/requests" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"title":"Smoke Test Request","description":"Auto-generated","organizationId":"'$ORG_ID'"}')
echo "$REQ" | jq -e '.id'

echo "=== Work Orders ==="
# Create work order
WO=$(curl -sf -X POST "$API/work-orders" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"title":"Smoke Test WO","requestId":"'$REQ_ID'","organizationId":"'$ORG_ID'"}')
echo "$WO" | jq -e '.id'

echo "=== Notifications ==="
# List notifications
curl -sf -H "Authorization: Bearer $TOKEN" "$API/notifications" | jq -e '.items | length >= 0'

echo "=== All Smoke Tests Passed ==="
```

### 6.2 Manual Verification Checklist

- [ ] Web app loads at `https://app.fixflow.example.com`
- [ ] Login page renders, accepts credentials
- [ ] Email verification flow works (check Mailjet logs)
- [ ] Password reset email delivers
- [ ] Organization creation works
- [ ] Member invitation sends email
- [ ] Request → Work Order flow completes
- [ ] Notifications appear in UI
- [ ] Reports/Analytics page loads data
- [ ] File upload to storage works
- [ ] Super Admin dashboard accessible (if applicable)

### 6.3 Performance Baselines

| Endpoint                     | Target p95 | Alert Threshold |
| ---------------------------- | ---------- | --------------- |
| `/health`                    | < 50ms     | > 200ms         |
| `/ready`                     | < 100ms    | > 500ms         |
| `/api/v1/auth/login`         | < 300ms    | > 1s            |
| `/api/v1/requests` (list)    | < 200ms    | > 1s            |
| `/api/v1/work-orders` (list) | < 200ms    | > 1s            |

---

## 7. Rollback Procedures

### 7.1 Worker Rollback (Code Only)

```bash
# List recent deployments
wrangler deployments list --env production

# Rollback to previous version
wrangler rollback --env production <deployment-id>
```

### 7.2 Pages Rollback (Code Only)

Cloudflare Dashboard → Pages → Project → Deployments → "Rollback" on previous deployment

### 7.3 Database Rollback (Schema + Data)

**Option A: Snapshot Restore (Recommended)**

```bash
# 1. Identify pre-deployment snapshot
Neon_list_snapshots project_id=<project-id>

# 2. Restore to new branch
Neon_restore_snapshot snapshot_id=<snapshot-id> name="rollback-$(date +%s)" finalize=false

# 3. Verify restored branch
DATABASE_URL=<restored-branch-url> npm run db:ping
DATABASE_URL=<restored-branch-url> npm test -- --filter="critical"

# 4. Finalize (swaps main compute to restored branch)
Neon_finalize_branch_restore branch_id=<restored-branch-id> name="main"
```

**Option B: Migration Revert (If migrations are reversible)**

```bash
# Check if down migrations exist
ls packages/db/drizzle/*.sql | grep -E "001[01]_.*\.sql"

# If available, create revert migration and apply
# Note: Most FixFlow migrations are NOT reversible (data loss risk)
```

### 7.4 Rollback Decision Matrix

| Trigger                       | Rollback Type                     | Authority        |
| ----------------------------- | --------------------------------- | ---------------- |
| Worker crashes > 5%           | Code rollback                     | On-call engineer |
| `/ready` fails database check | DB rollback                       | On-call + DBA    |
| Email delivery broken         | Config rollback (Mailjet secrets) | On-call          |
| Data corruption detected      | Full snapshot restore             | DBA + On-call    |
| Performance regression > 2x   | Code rollback                     | On-call          |

---

## 8. Incident Response

### 8.1 Severity Levels

| Level | Definition                                 | Response Time | Escalation             |
| ----- | ------------------------------------------ | ------------- | ---------------------- |
| SEV-1 | Service down, data loss, security breach   | 15 min        | Page on-call + manager |
| SEV-2 | Major feature broken, degraded performance | 1 hour        | On-call                |
| SEV-3 | Minor bug, non-critical feature            | 4 hours       | Next business day      |
| SEV-4 | Cosmetic, documentation                    | Next sprint   | N/A                    |

### 8.2 Common Incident Playbooks

#### Database Connection Failures

1. Check Neon Console: compute status, connections
2. Verify `DATABASE_URL` secret in Worker
3. Check Cloudflare Workers logs: `wrangler tail --env production`
4. If compute suspended: `Neon_start_postgres_endpoint`
5. If connection pool exhausted: scale compute or reduce pool size

#### Email Delivery Failures

1. Check Mailjet dashboard: sending stats, bounces, blocks
2. Verify Mailjet secrets in Worker
3. Check Worker logs for `mailer_unavailable` errors
4. Fallback: DevMailer logs email content (check Worker logs)

#### Authentication Issues

1. Verify `BETTER_AUTH_SECRET` not rotated unexpectedly
2. Check cookie settings: `Secure`, `SameSite`, domain
3. Verify CORS origins match deployed frontend
4. Check Better Auth schema version in DB

#### Storage Upload Failures

1. Verify Neon Object Storage bucket exists
2. Check S3 credentials in Worker secrets
3. Verify bucket region matches `AWS_REGION`
4. Check presigned URL generation logs

### 8.3 Logging & Observability

- **Worker logs:** `wrangler tail --env production --format=json`
- **Neon logs:** Neon Console → Logs (Postgres, Auth, Functions)
- **Mailjet logs:** Mailjet Dashboard → Statistics
- **Cloudflare Analytics:** Dashboard → Workers/Pages → Analytics

---

## 9. Contacts & Escalation

| Role                | Name | Contact | Backup |
| ------------------- | ---- | ------- | ------ |
| Primary On-Call     |      |         |        |
| Secondary On-Call   |      |         |        |
| DBA / Neon Admin    |      |         |        |
| Cloudflare Admin    |      |         |        |
| Mailjet Admin       |      |         |        |
| Engineering Manager |      |         |        |

### Escalation Path

1. **On-call engineer** investigates (15 min for SEV-1)
2. **Escalate to secondary** if no progress in 30 min
3. **Engage DBA** for database incidents
4. **Engage Cloudflare support** for Worker/Network issues
5. **Engage Mailjet support** for email delivery issues
6. **Engineering Manager** notified for SEV-1 lasting > 1 hour

---

## Appendix A: Migration Rehearsal Evidence Template

Record for each migration rehearsal:

```
Date: 2026-12-XX
Branch: migration-rehearsal-XXXXXX
Migrations Applied: 0002-0011
Test Results: 397/397 pass
Schema Verification: PASS
Performance: <baseline>
Snapshot ID: <pre-rehearsal-snapshot>
Notes:
```

---

## Appendix B: Deployment Evidence Template

```
Deployment Date: 2026-12-XX
Deployed By:
Worker Version:
Pages Version:
Git Commit:
Pre-deploy Snapshot:
Migrations Applied: 0002-0011
Smoke Tests: PASS/FAIL
Manual Verification: PASS/FAIL
Rollback Plan Confirmed: YES/NO
Go/No-Go Decision: GO/NO-GO
Notes:
```

---

_End of Deployment Runbook_
