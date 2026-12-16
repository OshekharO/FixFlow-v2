CREATE TYPE "public"."comment_visibility" AS ENUM('public', 'internal');--> statement-breakpoint
CREATE TYPE "public"."request_category" AS ENUM('general', 'plumbing', 'electrical', 'hvac', 'appliance', 'building', 'cleaning', 'safety', 'grounds', 'other');--> statement-breakpoint
CREATE TYPE "public"."request_priority" AS ENUM('low', 'medium', 'high', 'critical');--> statement-breakpoint
CREATE TYPE "public"."request_status" AS ENUM('draft', 'submitted', 'under_review', 'approved', 'rejected', 'cancelled', 'work_order_created', 'in_progress', 'completed_pending_verification', 'verified_closed');--> statement-breakpoint
CREATE TABLE "maintenance_request_comments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"author_membership_id" uuid NOT NULL,
	"visibility" "comment_visibility" DEFAULT 'public' NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "maintenance_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"number" text NOT NULL,
	"requester_membership_id" uuid NOT NULL,
	"assignee_membership_id" uuid,
	"category" "request_category" NOT NULL,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"priority" "request_priority" DEFAULT 'medium' NOT NULL,
	"status" "request_status" DEFAULT 'submitted' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"completed_at" timestamp with time zone,
	"verified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "organization_request_counters" (
	"organization_id" uuid PRIMARY KEY NOT NULL,
	"next_sequence" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "maintenance_request_comments" ADD CONSTRAINT "maintenance_request_comments_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_request_comments" ADD CONSTRAINT "maintenance_request_comments_request_id_maintenance_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."maintenance_requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_request_comments" ADD CONSTRAINT "maintenance_request_comments_author_membership_id_organization_memberships_id_fk" FOREIGN KEY ("author_membership_id") REFERENCES "public"."organization_memberships"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_requests" ADD CONSTRAINT "maintenance_requests_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_requests" ADD CONSTRAINT "maintenance_requests_requester_membership_id_organization_memberships_id_fk" FOREIGN KEY ("requester_membership_id") REFERENCES "public"."organization_memberships"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_requests" ADD CONSTRAINT "maintenance_requests_assignee_membership_id_organization_memberships_id_fk" FOREIGN KEY ("assignee_membership_id") REFERENCES "public"."organization_memberships"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organization_request_counters" ADD CONSTRAINT "organization_request_counters_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "maintenance_request_comments_org_request_created_idx" ON "maintenance_request_comments" USING btree ("organization_id","request_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "maintenance_requests_org_number_unique" ON "maintenance_requests" USING btree ("organization_id","number");--> statement-breakpoint
CREATE INDEX "maintenance_requests_org_status_created_idx" ON "maintenance_requests" USING btree ("organization_id","status","created_at");--> statement-breakpoint
CREATE INDEX "maintenance_requests_org_requester_idx" ON "maintenance_requests" USING btree ("organization_id","requester_membership_id");--> statement-breakpoint
CREATE INDEX "maintenance_requests_org_assignee_idx" ON "maintenance_requests" USING btree ("organization_id","assignee_membership_id");