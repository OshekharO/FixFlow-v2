import { and, count, desc, eq, ilike, or } from 'drizzle-orm';
import { SQL, sql } from 'drizzle-orm';
import type { FixFlowDb } from '@fixflow/db';
import { assetCategories, assets, locations } from '@fixflow/db';
import type { AssetStatus } from '@fixflow/shared';

/**
 * Phase 6 assets persistence port (docs/PHASE_6_DOMAIN_DESIGN.md).
 * Production implementation talks to Neon via Drizzle. Every mutation is a
 * single SQL statement so statement atomicity holds on the neon-http driver
 * (ADR-0015), mirroring services/work-orders/store.ts.
 */

export interface AssetView {
  id: string;
  organizationId: string;
  categoryId: string | null;
  categoryName: string | null;
  locationId: string | null;
  locationName: string | null;
  name: string;
  assetTag: string;
  serialNumber: string | null;
  manufacturer: string | null;
  model: string | null;
  purchaseDate: Date | null;
  purchaseCost: number | null;
  warrantyExpiresAt: Date | null;
  status: AssetStatus;
  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface AssetCategoryView {
  id: string;
  organizationId: string;
  name: string;
  description: string | null;
  isActive: boolean;
  sortOrder: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface AssetListFilters {
  status?: AssetStatus | undefined;
  categoryId?: string | undefined;
  locationId?: string | undefined;
  q?: string | undefined;
}

export interface AssetActor {
  userId: string;
  membershipId: string | null;
  name: string | null;
  ipAddress?: string | null;
}

export type AssetMutationResult =
  | { result: 'updated'; asset: AssetView }
  | { result: 'not_found' }
  | { result: 'version_conflict' };

export type AssetCategoryMutationResult =
  | { result: 'updated'; category: AssetCategoryView }
  | { result: 'not_found' }
  | { result: 'version_conflict' };

export interface AssetsStore {
  getAsset(organizationId: string, assetId: string): Promise<AssetView | null>;
  listAssets(args: {
    organizationId: string;
    filters: AssetListFilters;
    limit: number;
    offset: number;
  }): Promise<{ items: AssetView[]; total: number }>;
  createAsset(args: {
    organizationId: string;
    categoryId: string | null;
    locationId: string | null;
    name: string;
    assetTag: string;
    serialNumber: string | null;
    manufacturer: string | null;
    model: string | null;
    purchaseDate: Date | null;
    purchaseCost: number | null;
    warrantyExpiresAt: Date | null;
    status: AssetStatus;
    notes: string | null;
    actor: AssetActor;
  }): Promise<AssetMutationResult & { asset: AssetView }>;
  updateAsset(args: {
    organizationId: string;
    assetId: string;
    categoryId?: string | null | undefined;
    locationId?: string | null | undefined;
    name?: string | undefined;
    assetTag?: string | undefined;
    serialNumber?: string | null | undefined;
    manufacturer?: string | null | undefined;
    model?: string | null | undefined;
    purchaseDate?: Date | null | undefined;
    purchaseCost?: number | null | undefined;
    warrantyExpiresAt?: Date | null | undefined;
    status?: AssetStatus | undefined;
    notes?: string | null | undefined;
    expectedVersion: number;
    actor: AssetActor;
  }): Promise<AssetMutationResult>;
  deleteAsset(organizationId: string, assetId: string): Promise<AssetMutationResult>;
  // Asset categories
  listAssetCategories(args: {
    organizationId: string;
    isActive?: boolean | undefined;
    q?: string | undefined;
    limit: number;
    offset: number;
  }): Promise<{ items: AssetCategoryView[]; total: number }>;
  createAssetCategory(args: {
    organizationId: string;
    name: string;
    description: string | null;
    isActive: boolean;
    sortOrder: number;
    actor: AssetActor;
  }): Promise<AssetCategoryMutationResult & { category: AssetCategoryView }>;
  updateAssetCategory(args: {
    organizationId: string;
    categoryId: string;
    name?: string;
    description?: string | null;
    isActive?: boolean;
    sortOrder?: number;
    expectedVersion: number;
    actor: AssetActor;
  }): Promise<AssetCategoryMutationResult>;
  deleteAssetCategory(
    organizationId: string,
    categoryId: string,
  ): Promise<AssetCategoryMutationResult>;
}

function rowsOf(result: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(result)) return result as Array<Record<string, unknown>>;
  const rows = (result as { rows?: unknown })?.rows;
  return Array.isArray(rows) ? (rows as Array<Record<string, unknown>>) : [];
}

function toDate(value: unknown): Date | null {
  if (value === null || value === undefined) return null;
  return value instanceof Date ? value : new Date(String(value));
}

function nullableString(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}

function nullableNumber(value: unknown): number | null {
  return value === null || value === undefined ? null : Number(value);
}

function assetViewFromRow(row: Record<string, unknown>): AssetView {
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    categoryId: nullableString(row.category_id),
    categoryName: nullableString(row.category_name),
    locationId: nullableString(row.location_id),
    locationName: nullableString(row.location_name),
    name: String(row.name),
    assetTag: String(row.asset_tag),
    serialNumber: nullableString(row.serial_number),
    manufacturer: nullableString(row.manufacturer),
    model: nullableString(row.model),
    purchaseDate: toDate(row.purchase_date),
    purchaseCost: nullableNumber(row.purchase_cost),
    warrantyExpiresAt: toDate(row.warranty_expires_at),
    status: String(row.status) as AssetStatus,
    notes: nullableString(row.notes),
    createdAt: toDate(row.created_at) ?? new Date(),
    updatedAt: toDate(row.updated_at) ?? new Date(),
  };
}

export function createDrizzleAssetsStore(db: FixFlowDb): AssetsStore {
  async function assetExists(organizationId: string, assetId: string): Promise<boolean> {
    const [row] = await db
      .select({ id: assets.id })
      .from(assets)
      .where(and(eq(assets.organizationId, organizationId), eq(assets.id, assetId)))
      .limit(1);
    return Boolean(row);
  }

  async function referencedByWorkOrders(organizationId: string, assetId: string): Promise<boolean> {
    const [row] = await db
      .select({ value: count() })
      .from(sql`work_orders`)
      .where(
        and(
          sql`work_orders.organization_id = ${organizationId}`,
          sql`work_orders.asset_id = ${assetId}`,
        ),
      )
      .limit(1);
    return Number(row?.value ?? 0) > 0;
  }

  async function getOne(organizationId: string, assetId: string) {
    const rows = await db
      .select({
        asset: assets,
        categoryName: assetCategories.name,
        locationName: locations.name,
      })
      .from(assets)
      .leftJoin(assetCategories, eq(assets.categoryId, assetCategories.id))
      .leftJoin(locations, eq(assets.locationId, locations.id))
      .where(and(eq(assets.organizationId, organizationId), eq(assets.id, assetId)))
      .limit(1);
    const row = rows[0];
    if (!row) return null;
    return {
      ...row.asset,
      purchaseCost: nullableNumber(row.asset.purchaseCost),
      categoryName: row.categoryName ?? null,
      locationName: row.locationName ?? null,
    } satisfies AssetView;
  }

  return {
    async getAsset(organizationId, assetId) {
      return getOne(organizationId, assetId);
    },

    async listAssets(args) {
      const conditions = [eq(assets.organizationId, args.organizationId)];
      if (args.filters.status) conditions.push(eq(assets.status, args.filters.status));
      if (args.filters.categoryId) {
        conditions.push(eq(assets.categoryId, args.filters.categoryId));
      }
      if (args.filters.locationId) {
        conditions.push(eq(assets.locationId, args.filters.locationId));
      }
      if (args.filters.q) {
        const pattern = `%${args.filters.q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
        conditions.push(
          or(
            ilike(assets.name, pattern),
            ilike(assets.assetTag, pattern),
            ilike(assets.serialNumber, pattern),
          )!,
        );
      }
      const where = and(...conditions);
      const [totalRow] = await db.select({ value: count() }).from(assets).where(where);
      const rows = await db
        .select({
          asset: assets,
          categoryName: assetCategories.name,
          locationName: locations.name,
        })
        .from(assets)
        .leftJoin(assetCategories, eq(assets.categoryId, assetCategories.id))
        .leftJoin(locations, eq(assets.locationId, locations.id))
        .where(where)
        .orderBy(desc(assets.createdAt), desc(assets.id))
        .limit(args.limit)
        .offset(args.offset);
      const items: AssetView[] = rows.map((r) => ({
        ...r.asset,
        purchaseCost: nullableNumber(r.asset.purchaseCost),
        categoryName: r.categoryName ?? null,
        locationName: r.locationName ?? null,
      }));
      return { items, total: Number(totalRow?.value ?? 0) };
    },

    async createAsset(args) {
      const rows = rowsOf(
        await db.execute(sql`
          INSERT INTO assets
            (id, organization_id, category_id, location_id, name, asset_tag,
             serial_number, manufacturer, model, purchase_date, purchase_cost,
             warranty_expires_at, status, notes, created_at, updated_at)
          VALUES
            (gen_random_uuid(), ${args.organizationId},
             ${args.categoryId ?? null}::uuid, ${args.locationId ?? null}::uuid,
             ${args.name}, ${args.assetTag},
             ${args.serialNumber ?? null}, ${args.manufacturer ?? null},
             ${args.model ?? null}, ${args.purchaseDate ?? null}::timestamptz,
             ${args.purchaseCost ?? null}, ${args.warrantyExpiresAt ?? null}::timestamptz,
             ${args.status}::asset_status, ${args.notes ?? null}, now(), now())
          RETURNING *
        `),
      );
      const first = rows[0];
      if (!first) throw new Error('create_asset_failed');
      const view = assetViewFromRow({
        ...first,
        categoryName: null,
        locationName: null,
      });
      return { result: 'updated', asset: view };
    },

    async updateAsset(args) {
      const rows = rowsOf(
        await db.execute(sql`
          WITH existing AS (
            SELECT * FROM assets
            WHERE id = ${args.assetId} AND organization_id = ${args.organizationId}
          ),
          updated AS (
            UPDATE assets a
            SET category_id = COALESCE(${args.categoryId ?? null}::uuid, a.category_id),
                location_id = COALESCE(${args.locationId ?? null}::uuid, a.location_id),
                name = COALESCE(${args.name ?? null}, a.name),
                asset_tag = COALESCE(${args.assetTag ?? null}, a.asset_tag),
                serial_number = COALESCE(${args.serialNumber ?? null}, a.serial_number),
                manufacturer = COALESCE(${args.manufacturer ?? null}, a.manufacturer),
                model = COALESCE(${args.model ?? null}, a.model),
                purchase_date = COALESCE(${args.purchaseDate ?? null}::timestamptz, a.purchase_date),
                purchase_cost = COALESCE(${args.purchaseCost ?? null}, a.purchase_cost),
                warranty_expires_at = COALESCE(${args.warrantyExpiresAt ?? null}::timestamptz, a.warranty_expires_at),
                status = COALESCE(${args.status ?? null}::asset_status, a.status),
                notes = COALESCE(${args.notes ?? null}, a.notes),
                version = a.version + 1,
                updated_at = now()
            FROM existing e
            WHERE a.id = e.id
              AND a.version = ${args.expectedVersion}
            RETURNING a.*
          )
          SELECT u.*, ac.name AS category_name, l.name AS location_name
          FROM updated u
          LEFT JOIN asset_categories ac ON ac.id = u.category_id
          LEFT JOIN locations l ON l.id = u.location_id
        `),
      );
      const first = rows[0];
      if (!first) {
        const found = await assetExists(args.organizationId, args.assetId);
        return found ? { result: 'version_conflict' } : { result: 'not_found' };
      }
      return {
        result: 'updated',
        asset: assetViewFromRow(first),
      };
    },

    async deleteAsset(organizationId, assetId) {
      const [asset] = await db
        .select({ id: assets.id, version: assets.version })
        .from(assets)
        .where(and(eq(assets.organizationId, organizationId), eq(assets.id, assetId)))
        .limit(1);
      if (!asset) return { result: 'not_found' };

      const referenced = await referencedByWorkOrders(organizationId, assetId);
      if (referenced) {
        return { result: 'version_conflict' };
      }

      const rows = rowsOf(
        await db.execute(sql`
          UPDATE assets a
          SET status = 'retired'::asset_status, version = a.version + 1, updated_at = now()
          WHERE a.id = ${assetId}
            AND a.organization_id = ${organizationId}
            AND a.status <> 'retired'::asset_status
          RETURNING a.*
        `),
      );
      const first = rows[0];
      if (!first) return { result: 'not_found' };
      return {
        result: 'updated',
        asset: assetViewFromRow({ ...first, categoryName: null, locationName: null }),
      };
    },
    // ---------- Asset categories ----------
    async listAssetCategories(args) {
      const conditions = [eq(assetCategories.organizationId, args.organizationId)];
      if (args.isActive !== undefined) {
        conditions.push(eq(assetCategories.isActive, args.isActive));
      }
      if (args.q) {
        const pattern = `%${args.q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
        conditions.push(ilike(assetCategories.name, pattern));
      }
      const where = and(...conditions);
      const [totalRow] = await db.select({ value: count() }).from(assetCategories).where(where);
      const rows = await db
        .select()
        .from(assetCategories)
        .where(where)
        .orderBy(assetCategories.sortOrder, assetCategories.name)
        .limit(args.limit)
        .offset(args.offset);
      const items: AssetCategoryView[] = rows.map((r) => ({
        id: r.id,
        organizationId: r.organizationId,
        name: r.name,
        description: r.description,
        isActive: r.isActive,
        sortOrder: r.sortOrder,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
      }));
      return { items, total: Number(totalRow?.value ?? 0) };
    },

    async createAssetCategory(args) {
      const rows = rowsOf(
        await db.execute(sql`
          INSERT INTO asset_categories
            (id, organization_id, name, description, is_active, sort_order, created_at, updated_at)
          VALUES
            (gen_random_uuid(), ${args.organizationId}, ${args.name},
             ${args.description ?? null}, ${args.isActive}, ${args.sortOrder}, now(), now())
          RETURNING *
        `),
      );
      const first = rows[0];
      if (!first) throw new Error('create_asset_category_failed');
      return {
        result: 'updated',
        category: {
          id: String(first.id),
          organizationId: String(first.organizationId),
          name: String(first.name),
          description: nullableString(first.description),
          isActive: Boolean(first.isActive),
          sortOrder: Number(first.sortOrder),
          createdAt: toDate(first.createdAt) ?? new Date(),
          updatedAt: toDate(first.updatedAt) ?? new Date(),
        },
      };
    },

    async updateAssetCategory(args) {
      const setParts: Array<SQL> = [];
      if (args.name !== undefined) setParts.push(sql`name = ${args.name}`);
      if (args.description !== undefined) setParts.push(sql`description = ${args.description}`);
      if (args.isActive !== undefined) setParts.push(sql`is_active = ${args.isActive}`);
      if (args.sortOrder !== undefined) setParts.push(sql`sort_order = ${args.sortOrder}`);
      setParts.push(sql`version = version + 1`);
      setParts.push(sql`updated_at = now()`);

      const rows = rowsOf(
        await db.execute(sql`
          WITH updated AS (
            UPDATE asset_categories c
            SET ${sql.join(setParts, sql`, `)}
            WHERE c.id = ${args.categoryId}
              AND c.organization_id = ${args.organizationId}
              AND c.version = ${args.expectedVersion}
            RETURNING c.*
          )
        `),
      );
      const first = rows[0];
      if (!first) {
        const exists = await db
          .select({ id: assetCategories.id })
          .from(assetCategories)
          .where(
            and(
              eq(assetCategories.organizationId, args.organizationId),
              eq(assetCategories.id, args.categoryId),
            ),
          )
          .limit(1);
        return exists.length > 0 ? { result: 'version_conflict' } : { result: 'not_found' };
      }
      return {
        result: 'updated',
        category: {
          id: String(first.id),
          organizationId: String(first.organizationId),
          name: String(first.name),
          description: nullableString(first.description),
          isActive: Boolean(first.isActive),
          sortOrder: Number(first.sortOrder),
          createdAt: toDate(first.createdAt) ?? new Date(),
          updatedAt: toDate(first.updatedAt) ?? new Date(),
        },
      };
    },

    async deleteAssetCategory(organizationId, categoryId) {
      const [cat] = await db
        .select({ id: assetCategories.id, version: assetCategories.version })
        .from(assetCategories)
        .where(
          and(
            eq(assetCategories.organizationId, organizationId),
            eq(assetCategories.id, categoryId),
          ),
        )
        .limit(1);
      if (!cat) return { result: 'not_found' };

      const referenced = await db
        .select({ value: count() })
        .from(assets)
        .where(and(eq(assets.organizationId, organizationId), eq(assets.categoryId, categoryId)))
        .limit(1);
      if (Number(referenced[0]?.value ?? 0) > 0) {
        return { result: 'version_conflict' };
      }

      const rows = rowsOf(
        await db.execute(sql`
          UPDATE asset_categories c
          SET is_active = false, version = c.version + 1, updated_at = now()
          WHERE c.id = ${categoryId}
            AND c.organization_id = ${organizationId}
            AND c.is_active = true
          RETURNING c.*
        `),
      );
      const first = rows[0];
      if (!first) return { result: 'not_found' };
      return {
        result: 'updated',
        category: {
          id: String(first.id),
          organizationId: String(first.organizationId),
          name: String(first.name),
          description: nullableString(first.description),
          isActive: Boolean(first.isActive),
          sortOrder: Number(first.sortOrder),
          createdAt: toDate(first.createdAt) ?? new Date(),
          updatedAt: toDate(first.updatedAt) ?? new Date(),
        },
      };
    },
  };
}
