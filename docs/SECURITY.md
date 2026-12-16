# Security Architecture

Security is designed now, implemented from Phase 2 onward, and hardened in
Phase 9. Every rule below is a requirement, not an aspiration; the
acceptance gate for later phases references section numbers here.

## 1. Authentication

- Auth framework per ARCHITECTURE §7 (resolved Phase 2, ADR-0014):
  self-hosted Better Auth on Workers with the Drizzle adapter; Neon Managed
  Better Auth is the recorded fallback if Workers Free CPU (Error 1102)
  proves unworkable. No hand-rolled credential handling.
- Passwords: Better Auth hashing (WebCrypto-backed); policy enforced
  server-side: min 10, max 128 chars.
- Sessions: server-side Postgres sessions, revocable; cookie `HttpOnly`
  with `Secure` in production, `SameSite=Lax` (same-site/dev) or
  `SameSite=None; Secure` (cross-site Pages↔Workers production); 7-day
  absolute expiry + 24h sliding renewal; cookie cache disabled so
  deactivation is always live-checked.
- Account recovery: emailed single-use, expiring (1h) reset tokens
  (implemented); password reset revokes all sessions. Email verification is
  **not required in Phase 2** (`requireEmailVerification: false`) because no
  production mailer is configured yet — Phase 7 must wire a provider and
  flip this on before production (invited accounts will verify on
  activation).
- Admin account management: Org Admins invite/suspend members; suspension
  revokes sessions immediately (live DB check per request, ARCHITECTURE §6
  / ROLE_PERMISSIONS). Super Admin can disable any user platform-wide.
- MFA: evaluated in Phase 9 (TOTP via auth library if free); not in v1
  baseline, design must not preclude it.

## 2. Authorization (backend-enforced, always)

- Tenant context + permission middleware on every `/api/v1` route
  (ARCHITECTURE §5 chain). No route is implicitly public except health
  and auth endpoints.
- Ownership row-rules (requester-own, technician-assigned) enforced in
  handlers and covered by integration tests (Phase 2/4/5).
- Cross-tenant resource access → `404` (no existence oracle).
- Permission changes and role grants are audit-logged with actor + target.

## 3. CSRF, CORS, headers

- SameSite cookies as first line + synchronizer CSRF tokens on all
  mutating requests (`X-CSRF-Token` from a `GET /auth/csrf`-style token
  endpoint or cookie double-submit — Phase 2 picks per Better Auth
  support; token required for POST/PUT/PATCH/DELETE).
- CORS: explicit allow-list (Pages production + preview `*.fixflow.pages.dev`
  patterns reviewed in Phase 9 + localhost in dev). `credentials: true`,
  no wildcard-with-credentials. Storage bucket CORS must be narrowed from
  Neon default `*` via `PutBucketCors` to the same allow-list (Phase 1).
- Security headers (Workers middleware + Pages `_headers`): CSP
  (`default-src 'self'` baseline; script/style allowances for Vite build
  outputs, no `unsafe-inline` scripts), `X-Content-Type-Options: nosniff`,
  `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options:
DENY`/`frame-ancestors 'none'`, HSTS on custom domains when configured.

## 4. Input validation & injection defense

- Every endpoint validates with Zod schemas from `packages/shared`
  (unknown keys stripped/rejected per schema strictness). IDs are UUIDs;
  pagination params bounded.
- SQL: Drizzle parameterized queries only — no string interpolation, no
  raw SQL with user input (raw fragments require review + tests).
- XSS: React escaping by default; no `dangerouslySetInnerHTML` in v1.
  Comments render as text. Exported CSVs escape `=,+,-,@` prefixes
  (formula injection) — Phase 8.
- File uploads: MIME allow-list + magic-byte verification on complete,
  size limits (§6), generated storage keys (never client filenames),
  `Content-Disposition: attachment` on download presigns for non-images,
  `nosniff` so browsers honor declared types.

## 5. Rate limiting & abuse

- Edge rate limits per IP and per user (API design §9): auth endpoints
  strictest; brute-force lockout/backoff on sign-in (provider + our
  counts); `429` + `Retry-After`.
- Workers Free budget protection: expensive endpoints (exports, analytics)
  additionally permission-gated and cached lightly (Phase 8).
- Bot/abuse basics on Cloudflare (WAF managed rules if available on the
  account's plan — verified Phase 9; Turnstile only if sign-up is public).

## 6. File security

- Private bucket only; presigned URLs ≤ 10 min upload / 5 min download,
  minted only after tenant + permission + ownership checks.
- Org-scoped keys; download authorization re-checked per request and
  audit-logged (`attachment.downloaded`).
- App limits: default 10 MB/file (org setting, hard cap 100 MB v1),
  allow-listed types (Phase 4 finalizes): JPEG/PNG/WebP, PDF, and common
  text/doc formats; executables/scripts/archives rejected in v1.
- Malware scanning: integration point in the storage port
  (`validate()` step after upload) — no scanner in v1 baseline; enabling
  one requires a DECISIONS.md entry with free-tier analysis. Until then:
  `status=pending` files are not downloadable (only `ready` after
  server-side verification), which bounds exposure.
- Retention/deletion: deleting an attachment row deletes the object
  (best-effort + audit on failure); org archival retains data per policy
  in DATABASE_DESIGN.

## 7. Secrets management

- Secrets live only in: Cloudflare Workers secrets / Pages env (non-secret
  config), Neon credentials per branch, local `.env` (git-ignored).
  `.env.example` contains placeholder names only.
- Neon DB: pooled connection string for the API role (least privilege);
  migrations may use a stronger role locally but the Worker never holds
  an owner/superuser credential. RLS evaluation keeps the same API role
  (ARCHITECTURE §4).
- Storage credential: branch-scoped, `storage:read+write` only on the
  Worker; rotate on suspicion and at Phase 9. Never exposed to the browser
  (browsers receive presigned URLs only).
- CI secrets via GitHub Actions secrets; no secret echoed in logs;
  pre-commit/example scanning (`gitleaks`-style) evaluated Phase 1.
- Never expose: DB credentials, session signing secrets, storage secrets,
  Neon API keys in client bundles, error responses, or logs.

## 8. Audit logging & monitoring

- `audit_logs` for: auth events (sign-in/out, reset), permission/role
  changes, membership changes, lifecycle transitions, assignments,
  settings/automation changes, attachment downloads, exports, Super Admin
  cross-tenant actions, failed authorization on sensitive endpoints.
- Append-only enforced by grants (no UPDATE/DELETE for API role in prod).
- Alerting (Phase 9): Neon usage nearing free-tier caps, Workers error
  rate, failed-auth spikes — via scheduled checks + email/manual review
  if no paid alerting exists.

## 9. Dependency & supply-chain hygiene

- Lockfiles committed; `npm audit` in CI (Phase 1); Dependabot/Renovate
  evaluated Phase 1 (free GitHub features first).
- Prefer stable releases; pin majors thoughtfully (DECISIONS.md records
  choices). shadcn/ui components are vendored source — review diffs when
  updating.

## 10. Data protection basics

- TLS everywhere (Cloudflare/Neon defaults); DB connections TLS-required.
- PII minimization: emails only where functionally needed; logs mask
  emails. Backups: Neon branch snapshots/PITR per free-tier (1 manual
  snapshot, 6h history — Phase 9 runbook documents export via `pg_dump`).
- GDPR-style erasure path: user anonymization (DATABASE_DESIGN) keeps
  audit integrity while removing identity.

## Threats explicitly accepted in v1

Insider abuse by Org Admins inside their own tenant (mitigated by audit,
not prevented); compromised endpoint devices (session theft limited by
HttpOnly/Secure/short idle); free-tier suspension DoS (availability risk
accepted, documented in STORAGE_STRATEGY/roadmap).
