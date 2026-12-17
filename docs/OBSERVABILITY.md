# Observability

Phase 10: structured request logging, enhanced health checks, and rate
limiting with standard HTTP headers. No sensitive data (bodies, headers,
secrets) is ever logged.

## 1. Structured request logging

`loggerMiddleware` emits one JSON line per request:

**`http_request`** (every request):

```json
{
  "ts": "2026-12-17T07:30:00.000Z",
  "event": "http_request",
  "requestId": "<uuid>",
  "method": "GET",
  "path": "/api/v1/platform/jobs",
  "status": 200,
  "durationMs": 17,
  "userId": "<uuid>",
  "organizationId": "<uuid>",
  "isSuperAdminView": true
}
```

Auth/tenant fields (`userId`, `organizationId`, `isSuperAdminView`) are
enriched from request context when available; omitted on unauthenticated
routes. `console.log` for status < 500, `console.error` for >= 500.

**`http_error`** (5xx responses only):

```json
{
  "ts": "2026-12-17T07:30:00.000Z",
  "event": "http_error",
  "requestId": "<uuid>",
  "status": 500,
  "errorCode": "internal_error",
  "errorMessage": "...",
  "userId": "<uuid>",
  "organizationId": "<uuid>",
  "isSuperAdminView": true
}
```

Emitted in addition to the `http_request` line for 5xx responses. Never logs
request bodies, headers, or secrets.

## 2. Health checks

| Endpoint                  | Description                               | Dependencies                                     |
| ------------------------- | ----------------------------------------- | ------------------------------------------------ |
| `GET /api/v1/health/live` | Liveness probe — process is up            | None                                             |
| `GET /api/v1/ready`       | Readiness probe — DB, migrations, storage | Database, `__drizzle_migrations`, storage config |
| `GET /api/v1/health`      | Liveness alias (backwards compatible)     | None                                             |

`/ready` returns `not_ready` (503) unless the database is reachable. It
reports `migrationCount` from `__drizzle_migrations` (number of applied
migrations) and `storage` (`configured`/`not_configured`). The migrations
table may not exist yet — that case is treated as unknown, not fatal.

Response shape:

```json
{
  "data": {
    "status": "ready",
    "service": "FixFlow API",
    "version": "0.1.0",
    "timestamp": "2026-12-17T07:30:00.000Z",
    "checks": { "database": "ok", "migrationCount": 10, "storage": "not_configured" }
  }
}
```

## 3. Rate limiting

In-isolate fixed-window limiter (per-worker-isolate memory, resets on isolate
recycling — documented limitation per ADR-0014; production should add
Cloudflare WAF rate-limiting at the edge).

| Limiter           | Scope                                     | Default limit | Window |
| ----------------- | ----------------------------------------- | ------------- | ------ |
| `authRateLimiter` | IP + path (sensitive auth endpoints only) | 10 / minute   | 60s    |
| `apiRateLimiter`  | IP (all `/api/v1/*`)                      | 600 / minute  | 60s    |

Sensitive auth endpoints: `/sign-in/email`, `/sign-up/email`,
`/request-password-reset`, `/send-verification-email`, `/reset-password`.

**Response headers** on every rate-limited route:

```
X-RateLimit-Limit: <limit - consumed>
X-RateLimit-Remaining: <remaining>
X-RateLimit-Reset: <epoch seconds>
Retry-After: <seconds>   (only on 429)
```

When the limit is exceeded, the middleware throws `rate_limited` AppError
(429) with `Retry-After` set.

## 4. Log safety

- Request bodies, headers, and secrets are never logged.
- Audit writes are best-effort; failures log `audit_write_failed` without
  masking the response.
- `console.error` for errors is structured JSON, suitable for Loki/LogQL
  ingestion.
