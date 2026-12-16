# Changelog

Format: newest first. Phase-level entries; commit-level detail lives in git history.

## Phase 1 — Application infrastructure (2026-12-16)

- Scaffolded npm-workspaces monorepo (`apps/web`, `apps/api`,
  `packages/shared`, `packages/db`), strict TypeScript, ESLint/Prettier,
  GitHub Actions CI.
- Shared Zod contracts: API envelopes/error codes, lifecycle status enums,
  health/storage schemas.
- Drizzle DB layer: Phase 1 `app_meta` schema, `neon-http` client,
  generated migration; Neon project/branch/bucket/credential provisioned
  (Free, `aws-us-east-2` / PostgreSQL 17.12) and migration applied via MCP.
- Hono Worker: request-id/logger/CORS/secure-headers, health + ready
  endpoints, envelope errors, dev-only storage spike routes.
- `AttachmentStorage` port: Neon S3 adapter with custom WebCrypto SigV4
  (ADR-0012), memory dev/test adapter. Live round-trip blocked by sandbox
  DNS — see `IMPLEMENTATION_STATUS.md`.
- React SPA shell: Tailwind v4 semantic tokens, dark-mode class theme,
  vendored shadcn-style primitives (ADR-0013), live system-status cards,
  no fake operational data. ADR-0011 records the neon-http trade-off.
- Tests: 28 unit/integration passing (shared/db/api/web) + Playwright
  viewports 6/6. npm audit: 8 vulnerabilities unresolved (pre-deploy item).

## Phase 0 — Product foundation & architecture (2026-12-16)

- Inspected repository: near-empty (`README.md` title only, single initial
  commit `a76052b`, clean `main`). Nothing to preserve beyond the repo itself.
- Verified Neon Object Storage + plan limits and Cloudflare Workers/Pages
  free-tier limits against official documentation (2026-12-16).
- Created documentation set: `docs/PROJECT_OVERVIEW.md`,
  `docs/ARCHITECTURE.md`, `docs/DATABASE_DESIGN.md`,
  `docs/ROLE_PERMISSIONS.md`, `docs/API_DESIGN.md`, `docs/DESIGN_SYSTEM.md`,
  `docs/SECURITY.md`, `docs/STORAGE_STRATEGY.md`,
  `docs/DEVELOPMENT_ROADMAP.md`, `docs/DECISIONS.md`,
  `docs/IMPLEMENTATION_STATUS.md`, this changelog.
- Rewrote `README.md` as the project entry point.
- Added `.gitignore` and `.env.example` (placeholders only).
- Decisions recorded: modular monolith; npm-workspaces monorepo; shared-DB
  multi-tenancy with `organization_id`; permission-based RBAC; Better Auth
  (hosting via Phase 2 spike); Neon Object Storage private bucket with
  presigned transfers behind a storage port; transition-endpoint lifecycles.
- No application code, infrastructure, or external service was created,
  deployed, or claimed verified beyond documentation checks listed in
  STORAGE_STRATEGY.md §2/§5.
