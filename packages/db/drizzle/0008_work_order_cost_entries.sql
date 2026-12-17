-- Phase 8: Maintenance cost recording
-- Migration 0008
--
-- Adds work_order_cost_entries: auditable, per-work-order actual cost records
-- (labor, parts, materials, external service, other) so maintenance cost
-- analytics reports only persisted, verifiable amounts.
-- Cost records are never overwritten without audit history: corrections insert
-- a new versioned row; amount is decimal-safe numeric.

CREATE TABLE "work_order_cost_entries" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "work_order_id" uuid NOT NULL REFERENCES "work_orders"("id") ON DELETE CASCADE,
  "category" text NOT NULL CHECK ("category" IN ('labor', 'parts', 'materials', 'external_service', 'other')),
  "amount" numeric(12, 2) NOT NULL CHECK ("amount" >= 0),
  "currency" text NOT NULL DEFAULT 'USD',
  "description" text,
  "recorded_by_membership_id" uuid NOT NULL REFERENCES "organization_memberships"("id") ON DELETE RESTRICT,
  "recorded_at" timestamp with time zone NOT NULL DEFAULT now(),
  "attachment_reference" text,
  "version" integer NOT NULL DEFAULT 1,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);

CREATE INDEX "work_order_cost_entries_org_work_order_idx" ON "work_order_cost_entries" USING btree ("organization_id","work_order_id");--> statement-breakpoint
CREATE INDEX "work_order_cost_entries_org_category_idx" ON "work_order_cost_entries" USING btree ("organization_id","category");--> statement-breakpoint
CREATE INDEX "work_order_cost_entries_org_recorded_at_idx" ON "work_order_cost_entries" USING btree ("organization_id","recorded_at");
