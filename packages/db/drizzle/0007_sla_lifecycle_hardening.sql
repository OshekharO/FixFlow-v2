-- Phase 7.1: SLA lifecycle hardening
-- Migration 0007
--
-- Adds sla_state and first_response_at columns to maintenance_requests
-- and sla_state to work_orders for durable SLA state tracking.
-- sla_state values: on_track | at_risk | breached | escalated | resolved

ALTER TABLE "maintenance_requests" ADD COLUMN "sla_state" text DEFAULT 'on_track' NOT NULL;--> statement-breakpoint
ALTER TABLE "maintenance_requests" ADD COLUMN "first_response_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "work_orders" ADD COLUMN "sla_state" text DEFAULT 'on_track' NOT NULL;--> statement-breakpoint

CREATE INDEX "maintenance_requests_org_sla_state_idx" ON "maintenance_requests" USING btree ("organization_id","sla_state");--> statement-breakpoint
CREATE INDEX "work_orders_org_sla_state_idx" ON "work_orders" USING btree ("organization_id","sla_state");--> statement-breakpoint
