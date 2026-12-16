CREATE TYPE "public"."work_order_review_outcome" AS ENUM('verified', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."work_order_status" AS ENUM('open', 'assigned', 'in_progress', 'on_hold', 'completed_pending_verification', 'verified_closed', 'cancelled');--> statement-breakpoint
CREATE TABLE "organization_work_order_counters" (
	"organization_id" uuid PRIMARY KEY NOT NULL,
	"next_sequence" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "work_order_comments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"work_order_id" uuid NOT NULL,
	"author_membership_id" uuid NOT NULL,
	"visibility" "comment_visibility" DEFAULT 'public' NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "work_order_completions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"work_order_id" uuid NOT NULL,
	"submitted_by_membership_id" uuid NOT NULL,
	"summary" text NOT NULL,
	"submitted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reviewed_by_membership_id" uuid,
	"reviewed_at" timestamp with time zone,
	"review_outcome" "work_order_review_outcome",
	"rejection_reason" text
);
--> statement-breakpoint
CREATE TABLE "work_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"number" text NOT NULL,
	"request_id" uuid NOT NULL,
	"requester_membership_id" uuid NOT NULL,
	"assignee_membership_id" uuid,
	"created_by_membership_id" uuid NOT NULL,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"category" "request_category" NOT NULL,
	"priority" "request_priority" DEFAULT 'medium' NOT NULL,
	"status" "work_order_status" DEFAULT 'open' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"due_date" timestamp with time zone,
	"started_at" timestamp with time zone,
	"completion_submitted_at" timestamp with time zone,
	"verified_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "organization_work_order_counters" ADD CONSTRAINT "organization_work_order_counters_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_order_comments" ADD CONSTRAINT "work_order_comments_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_order_comments" ADD CONSTRAINT "work_order_comments_work_order_id_work_orders_id_fk" FOREIGN KEY ("work_order_id") REFERENCES "public"."work_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_order_comments" ADD CONSTRAINT "work_order_comments_author_membership_id_organization_memberships_id_fk" FOREIGN KEY ("author_membership_id") REFERENCES "public"."organization_memberships"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_order_completions" ADD CONSTRAINT "work_order_completions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_order_completions" ADD CONSTRAINT "work_order_completions_work_order_id_work_orders_id_fk" FOREIGN KEY ("work_order_id") REFERENCES "public"."work_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_order_completions" ADD CONSTRAINT "work_order_completions_submitted_by_membership_id_organization_memberships_id_fk" FOREIGN KEY ("submitted_by_membership_id") REFERENCES "public"."organization_memberships"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_order_completions" ADD CONSTRAINT "work_order_completions_reviewed_by_membership_id_organization_memberships_id_fk" FOREIGN KEY ("reviewed_by_membership_id") REFERENCES "public"."organization_memberships"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_request_id_maintenance_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."maintenance_requests"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_requester_membership_id_organization_memberships_id_fk" FOREIGN KEY ("requester_membership_id") REFERENCES "public"."organization_memberships"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_assignee_membership_id_organization_memberships_id_fk" FOREIGN KEY ("assignee_membership_id") REFERENCES "public"."organization_memberships"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_created_by_membership_id_organization_memberships_id_fk" FOREIGN KEY ("created_by_membership_id") REFERENCES "public"."organization_memberships"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "work_order_comments_org_wo_created_idx" ON "work_order_comments" USING btree ("organization_id","work_order_id","created_at");--> statement-breakpoint
CREATE INDEX "work_order_completions_org_wo_submitted_idx" ON "work_order_completions" USING btree ("organization_id","work_order_id","submitted_at");--> statement-breakpoint
CREATE UNIQUE INDEX "work_orders_org_number_unique" ON "work_orders" USING btree ("organization_id","number");--> statement-breakpoint
CREATE UNIQUE INDEX "work_orders_org_request_unique" ON "work_orders" USING btree ("organization_id","request_id");--> statement-breakpoint
CREATE INDEX "work_orders_org_status_created_idx" ON "work_orders" USING btree ("organization_id","status","created_at");--> statement-breakpoint
CREATE INDEX "work_orders_org_assignee_idx" ON "work_orders" USING btree ("organization_id","assignee_membership_id");--> statement-breakpoint
CREATE INDEX "work_orders_org_requester_idx" ON "work_orders" USING btree ("organization_id","requester_membership_id");