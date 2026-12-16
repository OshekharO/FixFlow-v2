# FixFlow Phase 6 — Domain Design

Locations, Asset Management, and Preventive Maintenance Management.
Builds on Phase 0–5 (auth, tenancy, requests, work orders).

## Scope

| Module                       | Tables                   | Routes                                                                                                                                               | Permissions                   |
| ---------------------------- | ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| Locations                    | `locations`              | `GET/POST /api/v1/locations`, `GET/PATCH/DELETE /api/v1/locations/:id`, `GET /api/v1/locations/tree`                                                 | `locationsManage`             |
| Asset categories             | `asset_categories`       | `GET/POST /api/v1/asset-categories`, `GET/PATCH/DELETE /api/v1/asset-categories/:id`                                                                 | `assetsManage` / `assetsView` |
| Assets                       | `assets`                 | `GET/POST /api/v1/assets`, `GET/PATCH/DELETE /api/v1/assets/:id`                                                                                     | `assetsManage` / `assetsView` |
| Preventive maintenance plans | `maintenance_schedules`  | `GET/POST /api/v1/preventive-maintenance`, `GET/PATCH/DELETE /api/v1/preventive-maintenance/:id`, `POST /api/v1/preventive-maintenance/:id/generate` | `schedulesManage`             |
| Maintenance categories       | `maintenance_categories` | `GET/POST /api/v1/maintenance-categories`, `GET/PATCH/DELETE /api/v1/maintenance-categories/:id`                                                     | `slaPoliciesManage`           |
| SLA policies                 | `sla_policies`           | `GET/POST /api/v1/sla-policies`, `GET/PATCH/DELETE /api/v1/sla-policies/:id`                                                                         | `slaPoliciesManage`           |

FK updates:

- `maintenance_requests`: add `location_id` (FK → locations, NULL), `asset_id` (FK → assets, NULL)
- `work_orders`: already has `asset_id` and `location_id` (Phase 5)

Out of scope for Phase 6: cron-based occurrence generation (Phase 7 automation), work order creation from PM (Phase 7), labor/materials (Phase 7), technician skills (Phase 7).

## Locations

### Model

Self-referencing tree, one root per organization (implicit, `parent_id IS NULL` at top level).

```
locations
  id uuid PK
  organization_id uuid FK → organizations CASCADE
  parent_id uuid FK → locations NULL, ON DELETE RESTRICT
  type enum(organization, building, floor, department, room, area) NOT NULL
  name text NOT NULL
  code text NULL (UNIQUE(organization_id, code) WHERE code IS NOT NULL)
  description text NULL
  is_active boolean DEFAULT true
  created_at, updated_at timestamptz
```

### Rules

- **Tenant isolation**: every row carries `organization_id`; all queries filter by it.
- **Parent must be same org**: `parent_id` references a location in the same organization (enforced by application logic + FK on `organization_id` match via check constraint or trigger).
- **No cycles**: application-level check on create/update — walking `parent_id` chain must not return to the node.
- **Depth limit**: max 8 levels from root (prevents pathological recursion).
- **Type constraints**: `organization` type may only exist at root level (`parent_id IS NULL`). `area`, `room`, `department`, `floor`, `building` may nest under compatible parents but no hard schema enforcement — application guidance only.
- **Delete**: RESTRICT if any child locations exist or any requests/assets/work_orders reference the location. Deactivate (`is_active = false`) instead of hard delete.
- **Deactivate**: cascades conceptually — children remain but are considered inactive for new assignments (no auto-deactivate of descendants; application may warn).
- **Code**: optional human-readable identifier, unique per org when set. Case-sensitive uniqueness.

### API

| Endpoint                 | Method | Body                    | Response                                  | Permission        |
| ------------------------ | ------ | ----------------------- | ----------------------------------------- | ----------------- |
| `/api/v1/locations`      | GET    | —                       | `LocationListResponse`                    | `locationsManage` |
| `/api/v1/locations`      | POST   | `CreateLocationRequest` | `LocationResponse` (201)                  | `locationsManage` |
| `/api/v1/locations/:id`  | GET    | —                       | `LocationResponse`                        | `locationsManage` |
| `/api/v1/locations/:id`  | PATCH  | `UpdateLocationRequest` | `LocationResponse`                        | `locationsManage` |
| `/api/v1/locations/:id`  | DELETE | —                       | 204                                       | `locationsManage` |
| `/api/v1/locations/tree` | GET    | —                       | `LocationTreeResponse` (nested hierarchy) | `locationsManage` |

### Error semantics

- Invisible/nonexistent location → 404 (non-disclosing)
- Version conflict (`expectedVersion`) → 409
- Cycle detected → 422 validation_error
- Parent in different org → 422 validation_error
- Active children or references exist on delete → 409 conflict

## Assets

### Model

```
asset_categories
  id uuid PK
  organization_id uuid FK → organizations CASCADE
  name text NOT NULL
  description text NULL
  is_active boolean DEFAULT true
  sort_order integer DEFAULT 0
  created_at, updated_at timestamptz
  UNIQUE(organization_id, lower(name))

assets
  id uuid PK
  organization_id uuid FK → organizations CASCADE
  category_id uuid FK → asset_categories NULL
  location_id uuid FK → locations NULL
  name text NOT NULL
  asset_tag text NOT NULL (UNIQUE(organization_id, asset_tag))
  serial_number text NULL
  manufacturer text NULL
  model text NULL
  purchase_date date NULL
  purchase_cost numeric NULL
  warranty_expires_at timestamptz NULL
  status enum(active, out_of_service, retired) NOT NULL DEFAULT 'active'
  notes text NULL
  created_at, updated_at timestamptz
```

### Rules

- **Tenant isolation**: all rows carry `organization_id`.
- **Asset tag unique per org**: `UNIQUE(organization_id, asset_tag)`. Case-sensitive.
- **Category must be same org**: enforced by FK + application check.
- **Location must be same org**: enforced by FK + application check.
- **Status lifecycle**: `active` → `out_of_service` → `retired`. `retired` is terminal (no reactivation). `out_of_service` can return to `active`.
- **Delete**: RESTRICT if any work_orders or preventive maintenance schedules reference the asset. Deactivate (`status = 'retired'`) instead.
- **Category/location deactivation**: setting a category or location inactive does not cascade to assets; assets referencing them remain but show a warning in UI.

### API

| Endpoint                       | Method | Body                         | Response                      | Permission     |
| ------------------------------ | ------ | ---------------------------- | ----------------------------- | -------------- |
| `/api/v1/asset-categories`     | GET    | —                            | `AssetCategoryListResponse`   | `assetsView`   |
| `/api/v1/asset-categories`     | POST   | `CreateAssetCategoryRequest` | `AssetCategoryResponse` (201) | `assetsManage` |
| `/api/v1/asset-categories/:id` | GET    | —                            | `AssetCategoryResponse`       | `assetsView`   |
| `/api/v1/asset-categories/:id` | PATCH  | `UpdateAssetCategoryRequest` | `AssetCategoryResponse`       | `assetsManage` |
| `/api/v1/asset-categories/:id` | DELETE | —                            | 204                           | `assetsManage` |
| `/api/v1/assets`               | GET    | query filters                | `AssetListResponse`           | `assetsView`   |
| `/api/v1/assets`               | POST   | `CreateAssetRequest`         | `AssetResponse` (201)         | `assetsManage` |
| `/api/v1/assets/:id`           | GET    | —                            | `AssetResponse`               | `assetsView`   |
| `/api/v1/assets/:id`           | PATCH  | `UpdateAssetRequest`         | `AssetResponse`               | `assetsManage` |
| `/api/v1/assets/:id`           | DELETE | —                            | 204                           | `assetsManage` |

### Asset list filters

`status`, `categoryId`, `locationId`, `q` (search name/tag/serial), `limit`, `offset`.

## Preventive Maintenance (maintenance_schedules)

### Model

```
maintenance_categories
  id uuid PK
  organization_id uuid FK → organizations CASCADE
  name text NOT NULL
  description text NULL
  default_priority enum(low, medium, high, critical) NULL
  sla_policy_id uuid FK → sla_policies NULL
  is_active boolean DEFAULT true
  sort_order integer DEFAULT 0
  created_at, updated_at timestamptz
  UNIQUE(organization_id, lower(name))

sla_policies
  id uuid PK
  organization_id uuid FK → organizations CASCADE
  name text NOT NULL
  priority enum(low, medium, high, critical) NULL
  category_id uuid FK → maintenance_categories NULL
  response_hours numeric NULL
  resolution_hours numeric NULL
  escalation_hours numeric NULL
  is_active boolean DEFAULT true
  created_at, updated_at timestamptz

maintenance_schedules
  id uuid PK
  organization_id uuid FK → organizations CASCADE
  asset_id uuid FK → assets CASCADE
  name text NOT NULL
  cadence enum(weekly, monthly, quarterly, yearly, custom_days) NOT NULL
  interval_days integer NULL (only when cadence = 'custom_days')
  next_due_at timestamptz NOT NULL
  last_generated_at timestamptz NULL
  category_id uuid FK → maintenance_categories NULL
  sla_policy_id uuid FK → sla_policies NULL
  is_active boolean DEFAULT true
  created_at, updated_at timestamptz
```

### Rules

- **Tenant isolation**: all rows carry `organization_id`.
- **Asset must be same org**: FK + application check.
- **Category/SLA must be same org**: FK + application check.
- **Cadence validation**: `custom_days` requires `interval_days` ≥ 1. Other cadences have fixed intervals (weekly=7, monthly=30, quarterly=90, yearly=365).
- **next_due_at**: must be in the future when created; after generation, advances by cadence interval.
- **Idempotent generation**: `POST /api/v1/preventive-maintenance/:id/generate` creates a work order (linked to the schedule) only if `next_due_at <= now()` and the schedule is active. After generation, `last_generated_at = now()` and `next_due_at` advances. Concurrent generation is safe via `expectedVersion` optimistic concurrency.
- **No auto-cron in Phase 6**: generation is triggered manually via the API endpoint. Phase 7 adds cron-based auto-generation.
- **Delete**: RESTRICT if any generated work orders reference the schedule. Deactivate (`is_active = false`) instead.

### API

| Endpoint                                      | Method | Body                                 | Response                                  | Permission                             |
| --------------------------------------------- | ------ | ------------------------------------ | ----------------------------------------- | -------------------------------------- |
| `/api/v1/preventive-maintenance`              | GET    | query filters                        | `PreventiveMaintenanceListResponse`       | `schedulesManage`                      |
| `/api/v1/preventive-maintenance`              | POST   | `CreatePreventiveMaintenanceRequest` | `PreventiveMaintenanceResponse` (201)     | `schedulesManage`                      |
| `/api/v1/preventive-maintenance/:id`          | GET    | —                                    | `PreventiveMaintenanceResponse`           | `schedulesManage`                      |
| `/api/v1/preventive-maintenance/:id`          | PATCH  | `UpdatePreventiveMaintenanceRequest` | `PreventiveMaintenanceResponse`           | `schedulesManage`                      |
| `/api/v1/preventive-maintenance/:id`          | DELETE | —                                    | 204                                       | `schedulesManage`                      |
| `/api/v1/preventive-maintenance/:id/generate` | POST   | `GenerateOccurrenceRequest`          | `GenerateOccurrenceResponse` (work order) | `schedulesManage` + `workOrdersCreate` |

### Generate response

Returns the created work order (from work_orders table) with `source = 'preventive_maintenance'` metadata. The work order links to the schedule via `maintenance_schedule_id` FK (added in migration 0005) and `source = 'preventive_maintenance'`; the linkage is also recorded in audit_logs metadata (`scheduleId`, `workOrderId`, `workOrderNumber`, `idempotencyKey`, `dueAt`).

> Note: `work_orders` already has `asset_id` and `location_id` (Phase 5) plus `maintenance_schedule_id` (migration 0005, Phase 6.1) and `source`. The FK on `maintenance_schedules` uses `ON DELETE set null`.

## Maintenance requests — location/asset attachment

Phase 6 adds `location_id` and `asset_id` FK columns to `maintenance_requests` (documented in DATABASE_DESIGN.md §13 but not yet in the schema). Requests can reference a location and/or asset at creation or via update. Visibility of requests is unchanged (requester/assignee/org-wide).

## Permission matrix

| Permission        | org_admin | facility_manager | technician | requester | Super Admin (org view) |
| ----------------- | --------- | ---------------- | ---------- | --------- | ---------------------- |
| locationsManage   | ✓         | ✓                | —          | —         | —                      |
| assetsManage      | ✓         | ✓                | —          | —         | —                      |
| assetsView        | ✓         | ✓                | ✓          | ✓         | ✓                      |
| schedulesManage   | ✓         | ✓                | —          | —         | —                      |
| slaPoliciesManage | ✓         | ✓                | —          | —         | —                      |

## Concurrency

All mutations use `expectedVersion` optimistic concurrency (same pattern as work orders). The store layer applies a single SQL statement with `WHERE version = expectedVersion` and returns `version_conflict` on mismatch.

## Audit

All mutations write to `audit_logs` with `entity_type` of `location`, `asset`, `asset_category`, `maintenance_category`, `sla_policy`, or `maintenance_schedule`. Actions: `created`, `updated`, `deleted` (deactivated), plus `occurrence_generated` for PM.

## Frontend

- Replace `/assets` ComingSoonPage with real Assets + Locations management pages.
- Replace `/preventive-maintenance` ComingSoonPage with real Preventive Maintenance plans page.
- Navigation items already exist with `phase: 'Phase 6'`; remove the phase badge once shipped.
- Location tree view (nested indented list) for hierarchy visualization.
- Asset list with status badges, tag search, category/location filters.
- PM plan list with next due date, cadence badge, generate button.
