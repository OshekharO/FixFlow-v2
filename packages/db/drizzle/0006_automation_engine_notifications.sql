-- Phase 7: automation engine & notifications
-- Migration 0006
--
-- Adds automation_rules and notifications tables, plus the SLA-tracking
-- columns on maintenance_requests and work_orders that Phase 7 requires
-- but earlier migrations did not create (docs/DATABASE_DESIGN.md §13, §19).

ALTER TABLE "maintenance_requests" ADD COLUMN "sla_policy_id" uuid;--> statement-breakpoint
ALTER TABLE "maintenance_requests" ADD COLUMN "sla_due_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "maintenance_requests" ADD COLUMN "priority_source" text;--> statement-breakpoint
ALTER TABLE "maintenance_requests" ADD COLUMN "requested_due_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "maintenance_requests" ADD COLUMN "source" text;--> statement-breakpoint
ALTER TABLE "maintenance_requests" ADD CONSTRAINT "maintenance_requests_sla_policy_id_sla_policies_id_fk" FOREIGN KEY ("sla_policy_id") REFERENCES "public"."sla_policies"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "maintenance_requests_org_sla_due_idx" ON "maintenance_requests" USING btree ("organization_id","sla_due_at");--> statement-breakpoint
CREATE INDEX "maintenance_requests_org_source_idx" ON "maintenance_requests" USING btree ("organization_id","source");--> statement-breakpoint

ALTER TABLE "work_orders" ADD COLUMN "sla_due_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "work_orders_org_sla_due_idx" ON "work_orders" USING btree ("organization_id","sla_due_at");--> statement-breakpoint

CREATE TABLE "automation_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"trigger" text NOT NULL,
	"condition" jsonb NOT NULL DEFAULT '{}',
	"actions" jsonb NOT NULL DEFAULT '[]',
	"priority" integer DEFAULT 100 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
ALTER TABLE "automation_rules" ADD CONSTRAINT "automation_rules_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_rules" ADD CONSTRAINT "automation_rules_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "automation_rules_org_trigger_idx" ON "automation_rules" USING btree ("organization_id","trigger");--> statement-breakpoint
CREATE INDEX "automation_rules_org_is_active_idx" ON "automation_rules" USING btree ("organization_id","is_active");--> statement-breakpoint

CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"recipient_membership_id" uuid NOT NULL,
	"type" text NOT NULL,
	"title" text NOT NULL,
	"body" text,
	"entity_type" text,
	"entity_id" text,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_recipient_membership_id_organization_memberships_id_fk" FOREIGN KEY ("recipient_membership_id") REFERENCES "public"."organization_memberships"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "notifications_org_recipient_read_created_idx" ON "notifications" USING btree ("organization_id","recipient_membership_id","read_at","created_at");--> statement-breakpoint
