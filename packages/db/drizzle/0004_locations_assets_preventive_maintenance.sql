-- Phase 6: locations, asset categories, assets, preventive maintenance
-- Migration 0004

CREATE TYPE "public"."location_type" AS ENUM('organization', 'building', 'floor', 'department', 'room', 'area');--> statement-breakpoint
CREATE TYPE "public"."asset_status" AS ENUM('active', 'out_of_service', 'retired');--> statement-breakpoint
CREATE TABLE "locations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"parent_id" uuid,
	"type" "location_type" NOT NULL,
	"name" text NOT NULL,
	"code" text,
	"description" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE "asset_categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE "assets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"category_id" uuid,
	"location_id" uuid,
	"name" text NOT NULL,
	"asset_tag" text NOT NULL,
	"serial_number" text,
	"manufacturer" text,
	"model" text,
	"purchase_date" timestamp with time zone,
	"purchase_cost" numeric,
	"warranty_expires_at" timestamp with time zone,
	"status" "asset_status" DEFAULT 'active' NOT NULL,
	"notes" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE "maintenance_categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"default_priority" text,
	"sla_policy_id" uuid,
	"is_active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE "sla_policies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"priority" text,
	"category_id" uuid,
	"response_hours" text,
	"resolution_hours" text,
	"escalation_hours" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE "maintenance_schedules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"asset_id" uuid NOT NULL,
	"name" text NOT NULL,
	"cadence" text NOT NULL,
	"interval_days" integer,
	"next_due_at" timestamp with time zone NOT NULL,
	"last_generated_at" timestamp with time zone,
	"category_id" uuid,
	"sla_policy_id" uuid,
	"is_active" boolean DEFAULT true NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
ALTER TABLE "locations" ADD CONSTRAINT "locations_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "locations" ADD CONSTRAINT "locations_parent_id_locations_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."locations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_categories" ADD CONSTRAINT "asset_categories_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_category_id_asset_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."asset_categories"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_categories" ADD CONSTRAINT "maintenance_categories_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sla_policies" ADD CONSTRAINT "sla_policies_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sla_policies" ADD CONSTRAINT "sla_policies_category_id_maintenance_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."maintenance_categories"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_schedules" ADD CONSTRAINT "maintenance_schedules_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_schedules" ADD CONSTRAINT "maintenance_schedules_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_schedules" ADD CONSTRAINT "maintenance_schedules_category_id_maintenance_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."maintenance_categories"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_schedules" ADD CONSTRAINT "maintenance_schedules_sla_policy_id_sla_policies_id_fk" FOREIGN KEY ("sla_policy_id") REFERENCES "public"."sla_policies"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
-- Add location_id and asset_id to maintenance_requests (Phase 6)
ALTER TABLE "maintenance_requests" ADD COLUMN "location_id" uuid;--> statement-breakpoint
ALTER TABLE "maintenance_requests" ADD COLUMN "asset_id" uuid;--> statement-breakpoint
ALTER TABLE "maintenance_requests" ADD CONSTRAINT "maintenance_requests_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_requests" ADD CONSTRAINT "maintenance_requests_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "locations_org_parent_idx" ON "locations" USING btree ("organization_id","parent_id");--> statement-breakpoint
CREATE INDEX "locations_org_type_idx" ON "locations" USING btree ("organization_id","type");--> statement-breakpoint
CREATE INDEX "locations_org_is_active_idx" ON "locations" USING btree ("organization_id","is_active");--> statement-breakpoint
CREATE UNIQUE INDEX "locations_org_code_unique" ON "locations" USING btree ("organization_id","code") WHERE "code" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "asset_categories_org_name_idx" ON "asset_categories" USING btree ("organization_id","name");--> statement-breakpoint
CREATE INDEX "asset_categories_org_is_active_idx" ON "asset_categories" USING btree ("organization_id","is_active");--> statement-breakpoint
CREATE UNIQUE INDEX "assets_org_tag_unique" ON "assets" USING btree ("organization_id","asset_tag");--> statement-breakpoint
CREATE INDEX "assets_org_category_idx" ON "assets" USING btree ("organization_id","category_id");--> statement-breakpoint
CREATE INDEX "assets_org_location_idx" ON "assets" USING btree ("organization_id","location_id");--> statement-breakpoint
CREATE INDEX "assets_org_status_idx" ON "assets" USING btree ("organization_id","status");--> statement-breakpoint
CREATE INDEX "maintenance_categories_org_name_idx" ON "maintenance_categories" USING btree ("organization_id","name");--> statement-breakpoint
CREATE INDEX "maintenance_categories_org_is_active_idx" ON "maintenance_categories" USING btree ("organization_id","is_active");--> statement-breakpoint
CREATE INDEX "sla_policies_org_name_idx" ON "sla_policies" USING btree ("organization_id","name");--> statement-breakpoint
CREATE INDEX "sla_policies_org_is_active_idx" ON "sla_policies" USING btree ("organization_id","is_active");--> statement-breakpoint
CREATE INDEX "maintenance_schedules_org_asset_idx" ON "maintenance_schedules" USING btree ("organization_id","asset_id");--> statement-breakpoint
CREATE INDEX "maintenance_schedules_org_next_due_idx" ON "maintenance_schedules" USING btree ("organization_id","next_due_at");--> statement-breakpoint
CREATE INDEX "maintenance_schedules_org_is_active_idx" ON "maintenance_schedules" USING btree ("organization_id","is_active");--> statement-breakpoint
CREATE INDEX "maintenance_requests_org_location_idx" ON "maintenance_requests" USING btree ("organization_id","location_id");--> statement-breakpoint
CREATE INDEX "maintenance_requests_org_asset_idx" ON "maintenance_requests" USING btree ("organization_id","asset_id");
