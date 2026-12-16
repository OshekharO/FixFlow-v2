-- Phase 6.1: work order source linkage for preventive maintenance
-- Migration 0005
--
-- Adds asset_id, location_id, maintenance_schedule_id, and source columns
-- to work_orders so preventive maintenance occurrences can generate work
-- orders linked to their schedule. request_id remains NOT NULL; each PM
-- occurrence creates a system maintenance request as its source.

ALTER TABLE "work_orders" ADD COLUMN "asset_id" uuid;--> statement-breakpoint
ALTER TABLE "work_orders" ADD COLUMN "location_id" uuid;--> statement-breakpoint
ALTER TABLE "work_orders" ADD COLUMN "maintenance_schedule_id" uuid;--> statement-breakpoint
ALTER TABLE "work_orders" ADD COLUMN "source" text;--> statement-breakpoint
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_maintenance_schedule_id_maintenance_schedules_id_fk" FOREIGN KEY ("maintenance_schedule_id") REFERENCES "public"."maintenance_schedules"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "work_orders_org_asset_idx" ON "work_orders" USING btree ("organization_id","asset_id");--> statement-breakpoint
CREATE INDEX "work_orders_org_location_idx" ON "work_orders" USING btree ("organization_id","location_id");--> statement-breakpoint
CREATE INDEX "work_orders_org_maintenance_schedule_idx" ON "work_orders" USING btree ("organization_id","maintenance_schedule_id");--> statement-breakpoint
CREATE INDEX "work_orders_org_source_idx" ON "work_orders" USING btree ("organization_id","source");
