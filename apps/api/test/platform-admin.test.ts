import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { describe, expect, it } from 'vitest';
import { user, type FixFlowDb } from '@fixflow/db';
import { createDrizzleIdentityStore } from '../src/services/identity/store.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '../../../packages/db/drizzle');

async function makePg() {
  const client = new PGlite();
  const files = readdirSync(drizzleDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  for (const file of files) {
    await client.exec(readFileSync(join(drizzleDir, file), 'utf8'));
  }
  const db = drizzle(client);
  const identity = createDrizzleIdentityStore(db as unknown as FixFlowDb);
  return { db, identity };
}

async function seedUser(db: ReturnType<typeof drizzle>, id: string, email: string) {
  await db.insert(user).values({
    id,
    name: email.split('@')[0]!,
    email,
    emailVerified: true,
  });
}

describe('Phase 9: Platform administration (PGlite)', () => {
  it('applies migration 0009 and exposes platform columns', async () => {
    const { db } = await makePg();
    const result = await db.execute(
      `SELECT column_name FROM information_schema.columns
       WHERE table_name = 'organizations'
       ORDER BY ordinal_position`,
    );
    const columns = (result as { rows: unknown[] }).rows.map(
      (r: unknown) => (r as Record<string, unknown>).column_name,
    );
    expect(columns).toContain('suspended_at');
    expect(columns).toContain('suspended_by_membership_id');
    expect(columns).toContain('suspension_reason');

    const settingsResult = await db.execute(
      `SELECT column_name FROM information_schema.columns
       WHERE table_name = 'organization_settings'
       ORDER BY ordinal_position`,
    );
    const settingsColumns = (settingsResult as { rows: unknown[] }).rows.map(
      (r: unknown) => (r as Record<string, unknown>).column_name,
    );
    expect(settingsColumns).toContain('currency');

    const invitationsResult = await db.execute(
      "SELECT table_name FROM information_schema.tables WHERE table_name = 'organization_invitations'",
    );
    expect((invitationsResult as { rows: unknown[] }).rows.length).toBe(1);
  });

  it('organization settings: get, update with defaults', async () => {
    const { db, identity } = await makePg();
    const ownerId = crypto.randomUUID();
    await seedUser(db, ownerId, 'alice@example.com');
    const { organization } = await identity.createOrganizationWithOwner({
      organizationId: crypto.randomUUID(),
      name: 'Acme',
      slug: 'acme',
      userId: ownerId,
      ipAddress: null,
    });

    // Settings exist with defaults
    const settings = await identity.getOrganizationSettings(organization.id);
    expect(settings).not.toBeNull();
    expect(settings!.timezone).toBe('UTC');
    expect(settings!.currency).toBe('USD');

    // Update settings
    const ok = await identity.updateOrganizationSettings({
      organizationId: organization.id,
      timezone: 'America/New_York',
      currency: 'EUR',
      actorUserId: ownerId,
      actorMembershipId: null,
      ipAddress: null,
    });
    expect(ok).toBe(true);

    const updated = await identity.getOrganizationSettings(organization.id);
    expect(updated!.timezone).toBe('America/New_York');
    expect(updated!.currency).toBe('EUR');
  });

  it('organization suspend and reactivate', async () => {
    const { db, identity } = await makePg();
    const ownerId = crypto.randomUUID();
    await seedUser(db, ownerId, 'alice@example.com');
    const { organization } = await identity.createOrganizationWithOwner({
      organizationId: crypto.randomUUID(),
      name: 'Acme',
      slug: 'acme',
      userId: ownerId,
      ipAddress: null,
    });

    // Suspend
    const suspended = await identity.suspendOrganization({
      organizationId: organization.id,
      reason: 'Non-payment',
      actorUserId: ownerId,
      actorMembershipId: null,
      ipAddress: null,
    });
    expect(suspended).toBe(true);

    const org = await identity.getOrganizationById(organization.id);
    expect(org!.status).toBe('suspended');
    expect(org!.suspendedAt).not.toBeNull();
    expect(org!.suspensionReason).toBe('Non-payment');

    // Already suspended
    const already = await identity.suspendOrganization({
      organizationId: organization.id,
      reason: 'Again',
      actorUserId: ownerId,
      actorMembershipId: null,
      ipAddress: null,
    });
    expect(already).toBe(false);

    // Reactivate
    const reactivated = await identity.reactivateOrganization({
      organizationId: organization.id,
      actorUserId: ownerId,
      actorMembershipId: null,
      ipAddress: null,
    });
    expect(reactivated).toBe(true);

    const org2 = await identity.getOrganizationById(organization.id);
    expect(org2!.status).toBe('active');
    expect(org2!.suspendedAt).toBeNull();
    expect(org2!.suspensionReason).toBeNull();

    // Already active
    const alreadyActive = await identity.reactivateOrganization({
      organizationId: organization.id,
      actorUserId: ownerId,
      actorMembershipId: null,
      ipAddress: null,
    });
    expect(alreadyActive).toBe(false);
  });

  it('invitations: create, list, revoke', async () => {
    const { db, identity } = await makePg();
    const ownerId = crypto.randomUUID();
    await seedUser(db, ownerId, 'alice@example.com');
    const { organization } = await identity.createOrganizationWithOwner({
      organizationId: crypto.randomUUID(),
      name: 'Acme',
      slug: 'acme',
      userId: ownerId,
      ipAddress: null,
    });

    // Create invitation
    const memberships = await identity.listMembers(organization.id);
    const ownerMembership = memberships.find((m) => m.role === 'org_admin');
    expect(ownerMembership).toBeDefined();

    const invitation = await identity.createInvitation({
      organizationId: organization.id,
      email: 'bob@example.com',
      role: 'technician',
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      createdByMembershipId: ownerMembership!.id,
      ipAddress: null,
    });
    expect(invitation.email).toBe('bob@example.com');
    expect(invitation.role).toBe('technician');
    expect(invitation.status).toBe('pending');

    // List invitations
    const list = await identity.listInvitations(organization.id);
    expect(list.length).toBe(1);
    expect(list[0]!.email).toBe('bob@example.com');

    // Revoke
    const revoked = await identity.revokeInvitation({
      organizationId: organization.id,
      invitationId: invitation.id,
      actorUserId: ownerId,
      actorMembershipId: ownerMembership!.id,
      ipAddress: null,
    });
    expect(revoked).toBe(true);

    const listAfter = await identity.listInvitations(organization.id);
    expect(listAfter.length).toBe(1);
    expect(listAfter[0]!.status).toBe('revoked');
  });

  it('listOrganizations returns all organizations', async () => {
    const { db, identity } = await makePg();
    const ownerId1 = crypto.randomUUID();
    const ownerId2 = crypto.randomUUID();
    await seedUser(db, ownerId1, 'alice@example.com');
    await seedUser(db, ownerId2, 'bob@example.com');

    await identity.createOrganizationWithOwner({
      organizationId: crypto.randomUUID(),
      name: 'Acme',
      slug: 'acme',
      userId: ownerId1,
      ipAddress: null,
    });
    await identity.createOrganizationWithOwner({
      organizationId: crypto.randomUUID(),
      name: 'Globex',
      slug: 'globex',
      userId: ownerId2,
      ipAddress: null,
    });

    const orgs = await identity.listOrganizations();
    expect(orgs.length).toBe(2);
    expect(orgs.map((o) => o.name).sort()).toEqual(['Acme', 'Globex']);
    // All orgs have suspension fields
    for (const org of orgs) {
      expect(org.suspendedAt).toBeNull();
      expect(org.suspensionReason).toBeNull();
    }
  });
});
