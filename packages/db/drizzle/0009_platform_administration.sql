-- Phase 9: Platform Administration & Organizational Governance
-- Migration 0009
--
-- Adds:
--   organization_invitations: secure, single-use, expiring invitation records
--     bound to an organization and a role. Token hash is stored (never the
--     plaintext token); acceptance validates email + token hash + expiry.
--   currency on organization_settings: explicit ISO 4217 currency code
--     (default USD). Changing it does not convert historical cost records.
--   suspended_at / suspended_by_membership_id / suspension_reason on
--     organizations: audit-friendly suspension metadata.

CREATE TABLE "organization_invitations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "email" text NOT NULL,
  "token_hash" text NOT NULL,
  "role" text NOT NULL CHECK ("role" IN ('org_admin', 'facility_manager', 'technician', 'requester')),
  "status" text NOT NULL DEFAULT 'pending' CHECK ("status" IN ('pending', 'revoked', 'used', 'expired')),
  "expires_at" timestamp with time zone NOT NULL,
  "created_by_membership_id" uuid NOT NULL REFERENCES "organization_memberships"("id") ON DELETE RESTRICT,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "used_at" timestamp with time zone
);

CREATE INDEX "organization_invitations_org_status_idx" ON "organization_invitations" USING btree ("organization_id","status");--> statement-breakpoint
CREATE INDEX "organization_invitations_token_hash_idx" ON "organization_invitations" USING btree ("token_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "organization_invitations_org_email_pending_unique" ON "organization_invitations" USING btree ("organization_id","email") WHERE "status" = 'pending';--> statement-breakpoint

-- Add currency to organization_settings (default USD, never converts history)
ALTER TABLE "organization_settings" ADD COLUMN "currency" text DEFAULT 'USD' NOT NULL;

-- Add suspension metadata to organizations
ALTER TABLE "organizations" ADD COLUMN "suspended_at" timestamp with time zone;
ALTER TABLE "organizations" ADD COLUMN "suspended_by_membership_id" uuid REFERENCES "organization_memberships"("id") ON DELETE SET NULL;
ALTER TABLE "organizations" ADD COLUMN "suspension_reason" text;
