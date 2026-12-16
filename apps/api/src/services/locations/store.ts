import { and, desc, eq, ilike, or } from 'drizzle-orm';
import { SQL, sql } from 'drizzle-orm';
import type { FixFlowDb } from '@fixflow/db';
import { locations } from '@fixflow/db';
import type { LocationType } from '@fixflow/shared';

/**
 * Phase 6 locations persistence port (docs/PHASE_6_DOMAIN_DESIGN.md).
 * Production implementation talks to Neon via Drizzle. Every mutation is a
 * single SQL statement so statement atomicity holds on the neon-http driver
 * (ADR-0015), mirroring services/work-orders/store.ts.
 */

export interface LocationView {
  id: string;
  organizationId: string;
  parentId: string | null;
  type: LocationType;
  name: string;
  code: string | null;
  description: string | null;
  isActive: boolean;
  version: number;
  childCount: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface LocationTreeNodeView {
  id: string;
  type: LocationType;
  name: string;
  code: string | null;
  isActive: boolean;
  childCount: number;
  children: LocationTreeNodeView[];
}

export interface LocationListFilters {
  type?: LocationType | undefined;
  isActive?: boolean | undefined;
  q?: string | undefined;
}

export interface LocationActor {
  userId: string;
  membershipId: string | null;
  name: string | null;
  ipAddress?: string | null;
}

export type LocationMutationResult =
  | { result: 'updated'; location: LocationView }
  | { result: 'not_found' }
  | { result: 'version_conflict' };

export interface LocationsStore {
  getLocation(organizationId: string, locationId: string): Promise<LocationView | null>;
  listLocations(args: {
    organizationId: string;
    filters: LocationListFilters;
    limit: number;
    offset: number;
  }): Promise<{ items: LocationView[]; total: number }>;
  getLocationTree(organizationId: string): Promise<LocationTreeNodeView[]>;
  createLocation(args: {
    organizationId: string;
    parentId: string | null;
    type: LocationType;
    name: string;
    code: string | null;
    description: string | null;
    actor: LocationActor;
  }): Promise<LocationMutationResult & { location: LocationView }>;
  updateLocation(args: {
    organizationId: string;
    locationId: string;
    parentId?: string | null | undefined;
    type?: LocationType | undefined;
    name?: string | undefined;
    code?: string | null | undefined;
    description?: string | null | undefined;
    isActive?: boolean | undefined;
    expectedVersion: number;
    actor: LocationActor;
  }): Promise<LocationMutationResult>;
  deleteLocation(organizationId: string, locationId: string): Promise<LocationMutationResult>;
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

function locationViewFromRow(row: Record<string, unknown>): LocationView {
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    parentId: nullableString(row.parent_id),
    type: String(row.type) as LocationType,
    name: String(row.name),
    code: nullableString(row.code),
    description: nullableString(row.description),
    isActive: Boolean(row.is_active),
    version: Number(row.version),
    childCount: Number(row.child_count ?? 0),
    createdAt: toDate(row.created_at) ?? new Date(),
    updatedAt: toDate(row.updated_at) ?? new Date(),
  };
}

/** Recursively build a location tree from flat rows. */
function buildTree(rows: LocationView[], parentId: string | null): LocationTreeNodeView[] {
  return rows
    .filter((r) => r.parentId === parentId)
    .map((r) => ({
      id: r.id,
      type: r.type,
      name: r.name,
      code: r.code,
      isActive: r.isActive,
      childCount: r.childCount,
      children: buildTree(rows, r.id),
    }));
}

export function createDrizzleLocationsStore(db: FixFlowDb): LocationsStore {
  async function locationExists(organizationId: string, locationId: string): Promise<boolean> {
    const [row] = await db
      .select({ id: locations.id })
      .from(locations)
      .where(and(eq(locations.organizationId, organizationId), eq(locations.id, locationId)))
      .limit(1);
    return Boolean(row);
  }

  /** Count direct children of a location (for child_count annotation). */
  async function childCounts(organizationId: string): Promise<Map<string, number>> {
    const counts = new Map<string, number>();
    const rows = await db
      .select({ parentId: locations.parentId, value: sql<number>`count(*)` })
      .from(locations)
      .where(eq(locations.organizationId, organizationId))
      .groupBy(locations.parentId);
    for (const row of rows) {
      counts.set(String(row.parentId ?? 'null'), Number(row.value));
    }
    return counts;
  }

  async function getOne(organizationId: string, locationId: string) {
    const rows = await db
      .select()
      .from(locations)
      .where(and(eq(locations.organizationId, organizationId), eq(locations.id, locationId)))
      .limit(1);
    const row = rows[0];
    if (!row) return null;
    const counts = await childCounts(organizationId);
    return {
      ...row,
      childCount: counts.get(row.id) ?? 0,
    } satisfies LocationView;
  }

  return {
    async getLocation(organizationId, locationId) {
      const loc = await getOne(organizationId, locationId);
      if (!loc) return null;
      return {
        id: loc.id,
        organizationId: loc.organizationId,
        parentId: loc.parentId,
        type: loc.type as LocationType,
        name: loc.name,
        code: loc.code,
        description: loc.description,
        isActive: loc.isActive,
        version: loc.version,
        childCount: loc.childCount,
        createdAt: loc.createdAt,
        updatedAt: loc.updatedAt,
      };
    },

    async listLocations(args) {
      const conditions = [eq(locations.organizationId, args.organizationId)];
      if (args.filters.type) conditions.push(eq(locations.type, args.filters.type));
      if (args.filters.isActive !== undefined) {
        conditions.push(eq(locations.isActive, args.filters.isActive));
      }
      if (args.filters.q) {
        const pattern = `%${args.filters.q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
        conditions.push(or(ilike(locations.name, pattern), ilike(locations.code, pattern))!);
      }
      const where = and(...conditions);
      const [totalRow] = await db
        .select({ value: sql<number>`count(*)` })
        .from(locations)
        .where(where);
      const rows = await db
        .select()
        .from(locations)
        .where(where)
        .orderBy(desc(locations.createdAt), desc(locations.id))
        .limit(args.limit)
        .offset(args.offset);
      const counts = await childCounts(args.organizationId);
      const items: LocationView[] = rows.map((r) => ({
        id: r.id,
        organizationId: r.organizationId,
        parentId: r.parentId,
        type: r.type as LocationType,
        name: r.name,
        code: r.code,
        description: r.description,
        isActive: r.isActive,
        version: r.version,
        childCount: counts.get(r.id) ?? 0,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
      }));
      return { items, total: Number(totalRow?.value ?? 0) };
    },

    async getLocationTree(organizationId) {
      const rows = await db
        .select()
        .from(locations)
        .where(eq(locations.organizationId, organizationId))
        .orderBy(locations.createdAt, locations.id);
      const counts = await childCounts(organizationId);
      const views: LocationView[] = rows.map((r) => ({
        id: r.id,
        organizationId: r.organizationId,
        parentId: r.parentId,
        type: r.type as LocationType,
        name: r.name,
        code: r.code,
        description: r.description,
        isActive: r.isActive,
        version: r.version,
        childCount: counts.get(r.id) ?? 0,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
      }));
      return buildTree(views, null);
    },

    async createLocation(args) {
      const rows = rowsOf(
        await db.execute(sql`
          INSERT INTO locations
            (id, organization_id, parent_id, type, name, code, description, is_active, version, created_at, updated_at)
          VALUES
            (gen_random_uuid(), ${args.organizationId}, ${args.parentId ?? null}::uuid,
             ${args.type}::location_type, ${args.name}, ${args.code ?? null},
             ${args.description ?? null}, true, 1, now(), now())
          RETURNING *
        `),
      );
      const first = rows[0];
      if (!first) throw new Error('create_location_failed');
      const counts = await childCounts(args.organizationId);
      return {
        result: 'updated',
        location: {
          ...locationViewFromRow({ ...first, child_count: counts.get(String(first.id)) ?? 0 }),
        },
      };
    },

    async updateLocation(args) {
      const setParts: Array<SQL> = [];
      if (args.parentId !== undefined) {
        setParts.push(sql`parent_id = ${args.parentId}::uuid`);
      }
      if (args.type !== undefined) {
        setParts.push(sql`type = ${args.type}::location_type`);
      }
      if (args.name !== undefined) {
        setParts.push(sql`name = ${args.name}`);
      }
      if (args.code !== undefined) {
        setParts.push(sql`code = ${args.code}`);
      }
      if (args.description !== undefined) {
        setParts.push(sql`description = ${args.description}`);
      }
      if (args.isActive !== undefined) {
        setParts.push(sql`is_active = ${args.isActive}`);
      }
      setParts.push(sql`version = version + 1`);
      setParts.push(sql`updated_at = now()`);

      const rows = rowsOf(
        await db.execute(sql`
          WITH updated AS (
            UPDATE locations w
            SET ${sql.join(setParts, sql`, `)}
            WHERE w.id = ${args.locationId}
              AND w.organization_id = ${args.organizationId}
              AND w.version = ${args.expectedVersion}
            RETURNING w.*
          )
          SELECT u.*, (SELECT count(*) FROM locations c WHERE c.parent_id = u.id) AS child_count
          FROM updated u
        `),
      );
      const first = rows[0];
      if (!first) {
        const found = await locationExists(args.organizationId, args.locationId);
        return found ? { result: 'version_conflict' } : { result: 'not_found' };
      }
      const counts = await childCounts(args.organizationId);
      return {
        result: 'updated',
        location: locationViewFromRow({ ...first, child_count: counts.get(String(first.id)) ?? 0 }),
      };
    },

    async deleteLocation(organizationId, locationId) {
      const [loc] = await db
        .select({ id: locations.id, version: locations.version })
        .from(locations)
        .where(and(eq(locations.organizationId, organizationId), eq(locations.id, locationId)))
        .limit(1);
      if (!loc) return { result: 'not_found' };

      const childCount = await db
        .select({ value: sql<number>`count(*)` })
        .from(locations)
        .where(eq(locations.parentId, locationId))
        .limit(1);
      if (Number(childCount[0]?.value ?? 0) > 0) {
        return { result: 'version_conflict' };
      }

      const rows = rowsOf(
        await db.execute(sql`
          UPDATE locations w
          SET is_active = false, version = w.version + 1, updated_at = now()
          WHERE w.id = ${locationId}
            AND w.organization_id = ${organizationId}
            AND w.is_active = true
          RETURNING w.*
        `),
      );
      const first = rows[0];
      if (!first) return { result: 'not_found' };
      return {
        result: 'updated',
        location: locationViewFromRow({ ...first, child_count: 0 }),
      };
    },
  };
}
