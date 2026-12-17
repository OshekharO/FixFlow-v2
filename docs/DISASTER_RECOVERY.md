# Disaster Recovery & Backup

Phase 10 operational hardening. Recovery procedures assume a DNS-capable
environment (the dev sandbox cannot reach Neon hosts due to DNS `ENOTFOUND`).

## 1. Backup strategy

**Database:** Neon automatic snapshots (scheduled via `set_snapshot_schedule`)

- point-in-time restore (history retention window, default 7 days on Free).
  Branches are copy-on-write; each branch gets its own snapshot history.

**Object storage:** Neon Object Storage buckets are branch-scoped — each
branch has its own copy of files. No cross-region replication on Free tier.

**Migrations:** Drizzle migration files in `packages/db/drizzle/` are the
source of truth for schema. `0000`/`0001` applied to live Neon `main` and
baselined in `__drizzle_migrations`; `0002`–`0010` generated and PGlite-tested
but not yet applied live.

## 2. Recovery procedures

### Database restore from snapshot

1. Identify the target snapshot (via `list_snapshots` or Neon Console).
2. `restore_snapshot(snapshot_id, name)` — creates a new branch from the
   snapshot, waits until ready. `finalize: false` (do not replace the source
   branch).
3. Verify the restored branch with `describe_branch` / `run_sql` (`SELECT count(*) FROM __drizzle_migrations`).
4. `finalize_branch_restore(branch_id, name)` — moves computes onto the
   restored branch and takes over its name. **Only when the user explicitly
   requests cutover.**

### Point-in-time restore

1. Identify the target timestamp/LSN on the parent branch (within the
   history retention window).
2. `create_branch(name, parent_id, parent_timestamp=...)` or
   `create_branch(name, parent_id, parent_lsn=...)`.
3. Verify and cut over with `finalize_branch_restore`.

### Branch reset

1. `reset_from_parent(branch_id, preserve_under_name=...)` — discards the
   branch's own changes, resets to parent's current state. Required when the
   branch has children (they move to the preserved branch).

### Object storage recovery

Objects are soft-deleted by prefix. No versioning on Free tier — deleted
objects are not recoverable. Use bucket-level soft-delete (`delete_storage_objects_by_prefix`)
with care; there is no undo.

## 3. Migration application (live)

From a DNS-capable environment:

```
npm run db:migrate        # applies pending migrations, baselines in __drizzle_migrations
npm run db:ping           # verifies database connectivity
npm run storage:live-test # signed PUT → HEAD → presigned GET → DELETE round-trip
```

Migrations `0002`–`0010` await live application. Each is PGlite-tested.
Apply and baseline each before considering the phase verified for deployed
guarantees.

## 4. Credentials & secrets

- Branch credentials (`fixflow-api-worker`) grant `storage:read`/`storage:write`.
- Neon AI Gateway and Data API credentials are branch-scoped.
- Rotate credentials via `rotate_credential` or `revoke_credential` + `create_credential`.
- Never commit connection strings or secrets to version control.

## 5. Incident response

| Symptom                                 | First response                                                                                          |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `/ready` returns `database: error`      | Check Neon status page (`list_incidents`); verify compute is not suspended; check IP allow list         |
| `/ready` returns `migrationCount: null` | Migrations table missing — run `db:migrate` from DNS-capable env                                        |
| Rate-limit 429 on auth endpoints        | Wait for `Retry-After` seconds; production should add Cloudflare WAF rules                              |
| Outbox events stuck in `processing`     | Check `next_retry_at` — events become claimable again after retry interval; check deliver callback logs |
| Background job failing repeatedly       | Check `last_error`; after `max_attempts` (3) the job is marked `failed`                                 |

## 6. What is NOT covered

- No cross-region database replication (Free tier).
- No object storage versioning (Free tier).
- No production email provider — password resets/verification use DevMailer
  (logging only).
- No live deployment has occurred — all recovery procedures are untested
  against production Neon.
