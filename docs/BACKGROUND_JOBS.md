# Background Jobs

Phase 10: durable background job tracking and observability. Jobs are
enqueued, claimed for processing, and resolved as completed or failed. The
super-admin jobs page (`/super-admin/jobs`) provides visibility across all
organizations.

## 1. Job lifecycle

- **pending** — enqueued, not yet claimed
- **processing** — claimed by a worker, in progress
- **completed** — finished successfully
- **failed** — exhausted retries (`attempt_count >= max_attempts`)

Each job has `job_type`, optional `organization_id` (null = platform-wide),
`payload` (jsonb), `attempt_count`, `max_attempts` (default 3), `next_run_at`,
`last_error`, `started_at`, `completed_at`, `created_at`, `updated_at`.

## 2. Store operations

| Method                   | Description                                                                                                    |
| ------------------------ | -------------------------------------------------------------------------------------------------------------- |
| `createBackgroundJob`    | Enqueues a `pending` job with `next_run_at = now()`                                                            |
| `claimDueBackgroundJobs` | Atomically claims due pending jobs (CTE), sets `processing`, increments attempts, schedules next retry 30s out |
| `resolveBackgroundJob`   | Resolves as `completed` / `failed` / re-queued as `pending` (retry)                                            |
| `listBackgroundJobs`     | Lists with optional org / jobType / status filters and cursor pagination (created_at cursor)                   |

Claim uses a CTE (`WITH to_claim AS (...) UPDATE ... WHERE id IN (...) RETURNING`)
for atomic single-statement semantics on `neon-http` (ADR-0015).

## 3. API route

| Method | Path                    | Auth             | Description                                           |
| ------ | ----------------------- | ---------------- | ----------------------------------------------------- |
| GET    | `/api/v1/platform/jobs` | super-admin only | List background jobs with filters + cursor pagination |

Query params: `jobType`, `status` (`pending\|processing\|completed\|failed`),
`limit` (1–100, default 50), `cursor` (job id for created_at-based pagination).

## 4. Frontend

`/super-admin/jobs` (`SuperAdminJobsPage`):

- Job list with status/type filters and status summary cards
- Process-outbox action (triggers `POST /api/v1/platform/outbox/process`)
- Super-admin only; invisible to non-super-admin users in the nav

## 5. Concurrency

Claim-and-resolve is single-statement (CTE `UPDATE ... RETURNING`), so
concurrent workers claiming the same job will not double-process — only one
worker's claim succeeds per cycle. Retries use exponential backoff via
`next_run_at = now() + ((attempt_count + 1) * interval '30 seconds')`.
