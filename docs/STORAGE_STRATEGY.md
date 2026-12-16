# Storage Strategy

## Decision (summary)

Use **Neon Object Storage** (private bucket) behind a provider-independent
`AttachmentStorage` interface, accessed from the Cloudflare Worker only to
mint short-lived **presigned URLs**; browsers upload/download directly.
This was verified against current official Neon documentation on
2026-12-16 (sources below). **Precondition: the Neon project must be in
`aws-us-east-2`, `aws-us-east-1`, `aws-eu-central-1`, or
`aws-ap-southeast-1`** — the only regions where Object Storage is
available. If the project is created elsewhere, attachments cannot work;
create the project in a supported region in Phase 1.

## 1. Interface (provider-independent port)

```ts
interface AttachmentStorage {
  putUrl(key: string, opts: { contentType: string; expiresSec: number }): Promise<string>;
  getUrl(key: string, opts: { expiresSec: number; downloadName?: string }): Promise<string>;
  head(key: string): Promise<{ sizeBytes: number; contentType?: string; etag?: string } | null>;
  delete(key: string): Promise<void>;
  validate(file: {
    key: string;
    sizeBytes: number;
    contentType: string;
  }): Promise<{ ok: boolean; reason?: string }>;
}
```

- `NeonS3Storage` — S3 API adapter (`forcePathStyle: true`, SigV4,
  branch endpoint from `AWS_ENDPOINT_URL_S3`).
- `LocalDevStorage` — filesystem adapter for offline development only,
  implementing the same presign semantics poorly-but-safely (signed
  local URLs or direct API proxy in dev mode). Never deployed.
- Business logic (authorization, limits, metadata rows) depends only on
  the interface. Swapping providers = new adapter, no handler changes —
  the exit ramp if Neon storage degrades.

## 2. Verified Neon Object Storage facts (official docs, 2026-12-16)

Sources: `neon.com/docs/storage/overview`, `/docs/storage/buckets`,
`/docs/storage/s3-compatibility`, `/docs/storage/authentication`,
`/docs/introduction/plans` (all "Last updated" Nov–Dec 2026).

| Aspect              | Verified fact                                                                                                                                                                                                         |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Availability        | All plans incl. Free. Regions only: `aws-us-east-2`, `aws-us-east-1`, `aws-eu-central-1`, `aws-ap-southeast-1`                                                                                                        |
| Free allowance      | **5 GB object storage per project** (separate from 1 GB Postgres storage)                                                                                                                                             |
| Paid rate           | $0.023/GB-month; no per-request charge; invoices <$0.50 not collected                                                                                                                                                 |
| Egress              | Counts toward shared project public transfer: **5 GB/month free**, then compute suspends + HTTP 402 (paid: 500 GB incl., then $0.09/GB)                                                                               |
| Object limits       | Single-request upload ≤ 5 GiB; multipart ≤ 10 GiB; `neon buckets object put` CLI ≤ 100 MiB/file                                                                                                                       |
| API                 | S3 subset: Put/Get/Head/Delete/Copy, ListObjectsV2, multipart, presigned GET/PUT/POST, CORS mgmt. Path-style addressing only, SigV4 only                                                                              |
| Not supported (501) | ACL/policy writes, bucket notifications, logging, encryption config, replication, website hosting, transfer acceleration, S3 Select, Glacier restore                                                                  |
| Stored-not-enforced | Lifecycle rules, versioning config (objects return `x-amz-version-id: null`), object-lock enforcement limited                                                                                                         |
| Auth                | Branch-scoped credentials with `storage:read` / `storage:write` scopes mapping to standard `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` / `AWS_ENDPOINT_URL_S3` / `AWS_REGION`. Valid on anchor branch + descendants |
| Access levels       | `private` (credential required) or `public_read` (immutable after creation; requires Project Admin in per-permission orgs). FixFlow uses `private` only                                                               |
| Branching           | Buckets/objects branch copy-on-write with the DB branch; child writes invisible to parent; branch reset also resets storage; PITR restore does NOT roll back storage                                                  |
| Network controls    | IP Allow / Private Networking do **not** protect storage requests — credentials are the control                                                                                                                       |
| CDN                 | None built in; single-region serving. Public assets would need own CDN — FixFlow files are private, served via presigned URLs                                                                                         |
| Rate behavior       | May throttle with `503 SlowDown` — retry with backoff                                                                                                                                                                 |

## 3. Suitability for FixFlow

**Suitable, with constraints managed by design:**

- 5 GB free is ample for v1 attachments at default 10 MB/file (≈500 files)
  for the pilot scale; the org setting caps growth and the UI surfaces
  usage. Postgres `BYTEA` is rejected (eats the separate 1 GB DB quota —
  exactly the trap the brief warns about).
- Presigned direct transfers keep bytes off the Worker (100k req/day,
  10 ms CPU Free limits) and off the DB compute (storage doesn't wake
  suspended Postgres compute). Worker work = one SigV4 sign per transfer.
- Branching aligns storage test data with DB test branches (Phase 1/2
  integration tests use a throwaway Neon branch).

**Constraints / risks:**

1. **Region lock-in** (see decision precondition) — Phase 1 must create
   the Neon project in a supported region and record it in DECISIONS.md.
2. **Egress is the real budget:** 5 GB/month shared across Postgres +
   storage downloads. Photo-heavy tenants can exhaust it; behavior then
   is suspension until reset/upgrade (no data loss). Mitigations: image
   downscaling client-side in Phase 4 (e.g. max 2560px), presigned URL
   expiry, no public_read bucket, thumbnails deferred. Documented in UI
   admin guidance (Phase 9 runbook: upgrade to Launch is pay-per-use with
   no minimum; <$0.50 invoices waived).
3. **No lifecycle enforcement:** retention/deletion is application-side
   (cron deletes objects for purged rows) — cannot rely on bucket rules.
4. **No event notifications:** completion verification is poll-based
   (`complete` endpoint + `HeadObject`), not trigger-based. Fine for v1.
5. **Workers SDK compatibility unverified:** `@aws-sdk/client-s3` bundle
   size/startup/CPU in Workers Free is a Phase 1 spike; fallback is a
   minimal SigV4 signer (`aws4fetch`-style) since we only need presign +
   Head + Delete. The interface keeps this swap local.
6. **Branch-restore drift:** PITR rollback leaves storage at present —
   runbook (Phase 9) notes attachments may reference objects created
   after the restore point; `head()` checks surface `failed` states.

## 4. Alternatives considered

| Provider                | Free tier                          | Payment card                                                | Verdict                                                                     |
| ----------------------- | ---------------------------------- | ----------------------------------------------------------- | --------------------------------------------------------------------------- |
| **Neon Object Storage** | 5 GB/project, no card (Free plan)  | No                                                          | **Chosen** — verified above; branches with DB; same account                 |
| Cloudflare R2           | 10 GB-month free tier generally    | **Yes — excluded by brief** (card verification unavailable) | Rejected for v1; natural future adapter (same S3 interface)                 |
| AWS S3                  | 12-month intro free tier typically | Yes                                                         | Rejected: card + account complexity                                         |
| Supabase Storage        | Free tier exists (org quotas)      | No (generally)                                              | Rejected: second platform/account for marginal benefit; Neon already chosen |
| PostgreSQL BYTEA        | Uses 1 GB DB quota                 | —                                                           | Rejected per brief                                                          |
| Local filesystem        | Dev only                           | —                                                           | `LocalDevStorage` adapter for offline dev only                              |

## 5. Free-tier infrastructure summary (all services)

| Service              | Free allowance (verified Dec 2026)                                       | On exhaustion                                                           |
| -------------------- | ------------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| Neon Postgres        | 1 GB/project (20 GB account total), 100 CU-hours/project/mo, 10 branches | Writes fail (storage) or compute suspends (CU-hours) — no data deletion |
| Neon Object Storage  | 5 GB/project                                                             | Uploads fail; downloads count to egress budget                          |
| Neon egress (shared) | 5 GB/project/mo                                                          | Compute suspends, HTTP 402 until reset/upgrade                          |
| Cloudflare Workers   | 100,000 req/day, 10 ms CPU/invocation, 128 MB memory                     | Error 1027 (fail-closed routes)                                         |
| Cloudflare Pages     | 500 builds/mo/account, unlimited static requests                         | Builds queue/fail; deployed site unaffected                             |

Sources: Neon plans/pricing docs and Cloudflare Workers/Pages limits docs,
accessed 2026-12-16. Re-verify at Phase 1 provisioning and Phase 9
hardening — free tiers change.

## 6. Graceful degradation plan

- Nearing egress/storage caps: admin banner (Phase 8/9) + ops runbook.
- Worker CPU: keep handlers thin (ARCHITECTURE §6); presigning is the only
  crypto on the hot path (WebCrypto HMAC — cheap).
- Storage `503 SlowDown`: exponential backoff in adapter (max 3 retries),
  surfaced as `storage_unavailable` if persistent.
