-- Phase 10: System Reliability, Notifications & Operational Hardening
-- Migration 0010
--
-- Adds:
--   notification_preferences: per-membership opt-in/out for each
--     notification type. Secure defaults (mandatory types always on).
--     Unique (membership_id, notification_type) prevents duplicate rows.
--   notification_outbox: reliable, idempotent notification delivery queue.
--     event_id uniqueness prevents duplicate processing; status + attempt
--     counters bound retry; next_retry_at enables ordered processing.
--   background_jobs: scheduled/background job execution history with
--     atomic claim semantics for concurrency control across isolates.
--     status + next_run_at index enables bounded batch processing.

CREATE TABLE "notification_preferences" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "membership_id" uuid NOT NULL REFERENCES "organization_memberships"("id") ON DELETE CASCADE,
  "notification_type" text NOT NULL,
  "enabled" boolean NOT NULL DEFAULT true,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX "notification_preferences_membership_type_unique"
  ON "notification_preferences" USING btree ("membership_id", "notification_type");
CREATE INDEX "notification_preferences_org_membership_idx"
  ON "notification_preferences" USING btree ("organization_id", "membership_id");

-- Mandatory notification types that cannot be disabled by users.
-- Stored here for documentation and any future policy enforcement.
-- Types: auth.security, system.maintenance, billing.alert

CREATE TABLE "notification_outbox" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "event_id" text NOT NULL UNIQUE,
  "event_type" text NOT NULL,
  "recipient_membership_id" uuid REFERENCES "organization_memberships"("id") ON DELETE SET NULL,
  "payload" jsonb NOT NULL DEFAULT '{}',
  "status" text NOT NULL DEFAULT 'pending' CHECK ("status" IN ('pending', 'processing', 'delivered', 'failed', 'permanently_failed')),
  "attempt_count" integer NOT NULL DEFAULT 0,
  "max_attempts" integer NOT NULL DEFAULT 5,
  "next_retry_at" timestamp with time zone NOT NULL DEFAULT now(),
  "last_error" text,
  "delivered_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);

CREATE INDEX "notification_outbox_status_next_retry_idx"
  ON "notification_outbox" USING btree ("status", "next_retry_at");
CREATE INDEX "notification_outbox_org_status_idx"
  ON "notification_outbox" USING btree ("organization_id", "status");
CREATE INDEX "notification_outbox_event_id_idx" ON "notification_outbox" USING btree ("event_id");

CREATE TABLE "background_jobs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "job_type" text NOT NULL,
  "organization_id" uuid REFERENCES "organizations"("id") ON DELETE SET NULL,
  "status" text NOT NULL DEFAULT 'pending' CHECK ("status" IN ('pending', 'processing', 'completed', 'failed')),
  "payload" jsonb NOT NULL DEFAULT '{}',
  "attempt_count" integer NOT NULL DEFAULT 0,
  "max_attempts" integer NOT NULL DEFAULT 3,
  "next_run_at" timestamp with time zone NOT NULL DEFAULT now(),
  "last_error" text,
  "started_at" timestamp with time zone,
  "completed_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);

CREATE INDEX "background_jobs_status_next_run_idx"
  ON "background_jobs" USING btree ("status", "next_run_at");
CREATE INDEX "background_jobs_type_status_idx"
  ON "background_jobs" USING btree ("job_type", "status");
CREATE INDEX "background_jobs_org_status_idx"
  ON "background_jobs" USING btree ("organization_id", "status");
