# FixFlow — Maintenance, managed intelligently.

FixFlow is a multi-tenant Maintenance Request Management & Resolution
Automation System. It connects requesters, facility administrators,
maintenance managers and technicians in one platform covering the whole
maintenance lifecycle:

1. Request submission → 2. Categorization & prioritization →
2. Administrative review & approval → 4. Technician assignment →
3. Work-order execution → 6. Resolution-evidence submission →
4. Completion verification → 8. Analytics & continuous improvement.

**Current phase: Phase 2 — Authentication & authorization (implemented locally).**
Self-hosted Better Auth (ADR-0014) with server-side sessions, organization
tenancy (header-resolved, membership-checked), permission-based RBAC, and
the protected frontend (login/register/org admin) are in place. Live Neon
application of migration `0001` and storage round-trips await a DNS-capable
run (see `docs/IMPLEMENTATION_STATUS.md`). Phase 3 (main app UI) is next.

## Stack (decided in Phase 0)

| Layer    | Choice                                                                                                                               |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Frontend | React + TypeScript + Vite, Tailwind CSS, shadcn/ui (Radix UI), Lucide, React Router, TanStack Query, React Hook Form + Zod, Recharts |
| Backend  | Cloudflare Workers + Hono (TypeScript), REST `/api/v1`                                                                               |
| Database | Neon PostgreSQL (Free plan) + Drizzle ORM / Drizzle Kit                                                                              |
| Files    | Neon Object Storage (private bucket), behind a provider-independent `AttachmentStorage` interface                                    |
| Hosting  | Cloudflare Pages (web), Cloudflare Workers (API), Neon (Postgres + storage)                                                          |
| Tests    | Vitest (unit/integration), Playwright (E2E)                                                                                          |
| Tooling  | npm workspaces monorepo, ESLint, Prettier, Wrangler, TypeScript strict                                                               |

## Repository layout

```
apps/web/            Vite + React frontend (Cloudflare Pages)
apps/api/            Hono API on Cloudflare Workers (Wrangler)
packages/shared/     Zod schemas, shared TS types, permission constants
packages/db/         Drizzle schema + migrations
docs/                Architecture & product documentation (this set)
```

## Documentation

| Document                        | Contents                                    |
| ------------------------------- | ------------------------------------------- |
| `docs/PROJECT_OVERVIEW.md`      | Purpose, scope, modules, out-of-scope       |
| `docs/ARCHITECTURE.md`          | System design, tenancy, data flows          |
| `docs/DATABASE_DESIGN.md`       | Entity design for all 27 tables             |
| `docs/ROLE_PERMISSIONS.md`      | RBAC model + permission matrix              |
| `docs/API_DESIGN.md`            | REST conventions + planned endpoints        |
| `docs/DESIGN_SYSTEM.md`         | Visual identity, tokens, responsive rules   |
| `docs/SECURITY.md`              | Security architecture & requirements        |
| `docs/STORAGE_STRATEGY.md`      | Neon Object Storage verification + decision |
| `docs/DEVELOPMENT_ROADMAP.md`   | Phases 0–9 with acceptance criteria         |
| `docs/DECISIONS.md`             | ADR log                                     |
| `docs/CHANGELOG.md`             | Development history                         |
| `docs/IMPLEMENTATION_STATUS.md` | Status, limitations, next steps             |

## Local development

Prereqs: Node ≥ 20. Copy `.env.example` → `.env` (root, for db/storage
scripts) and `apps/api/.dev.vars.example` → `apps/api/.dev.vars` (Worker);
fill in Neon values locally — never commit them.

```bash
npm install
npm run dev        # web (Vite :5173, /api proxy) + api (Wrangler :8787)
npm run dev:web    # web only
npm run dev:api    # api only
npm run build      # web build + Worker dry-run bundle
npm run typecheck  # all workspaces
npm run lint
npm run test       # Vitest across workspaces
npm run test:e2e   # Playwright viewports (apps/web)
npm run db:generate
npm run db:migrate
npm run db:ping --workspace=@fixflow/db  # DB reachability ping CLI
npm run storage:live-test  # Neon storage round-trip (needs network + .env)
```

Health checks: `GET /api/v1/health`, `GET /api/v1/ready` on the Worker.

## Environment variables

See `.env.example` (placeholder names only — never commit real secrets).

## Deployment targets

- Frontend → Cloudflare Pages
- API → Cloudflare Workers
- Database + file storage → Neon (project must be in a supported
  Object Storage region: `aws-us-east-2`, `aws-us-east-1`,
  `aws-eu-central-1`, or `aws-ap-southeast-1` — see STORAGE_STRATEGY.md)

## License

TBD by project owner.
