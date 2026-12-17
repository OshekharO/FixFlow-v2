-- Phase 10.2: Production Readiness — Outbox lease mechanism
-- Migration 0011
--
-- Adds lease columns to notification_outbox so that:
--   1. A dead Worker cannot leave an event stuck in 'processing' forever
--      (claims expire via lease_expires_at and become reclaimable).
--   2. A stale Worker cannot overwrite a newer claim's state
--      (resolveOutboxEvent requires a matching lease_token).
--   3. Concurrent Workers cannot claim the same event
--      (claim is a single atomic UPDATE ... RETURNING with row-level locks).
--
-- Backoff is changed from linear to exponential with a max delay cap:
--   next_retry_at = now() + least(2^attempt_count * 30s, 1h)

ALTER TABLE "notification_outbox"
  ADD COLUMN "claimed_at" timestamp with time zone,
  ADD COLUMN "lease_token" text,
  ADD COLUMN "lease_expires_at" timestamp with time zone;

CREATE INDEX "notification_outbox_lease_expires_idx"
  ON "notification_outbox" USING btree ("lease_expires_at")
  WHERE "status" = 'processing';
