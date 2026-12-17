-- Phase 6 schema drift fix
-- Migration 0012
--
-- Fixes mismatches between migration 0004 SQL and Drizzle schema:
-- 1. Adds missing `version` column to assets and asset_categories tables
-- 2. Changes purchase_cost from text to numeric on assets table
-- 3. Adds missing `version` column to maintenance_categories table
--
-- Idempotent: safe to re-run on databases where migration 0004 already
-- created these columns and types.

ALTER TABLE "assets" ADD COLUMN IF NOT EXISTS "version" integer DEFAULT 1 NOT NULL;
ALTER TABLE "asset_categories" ADD COLUMN IF NOT EXISTS "version" integer DEFAULT 1 NOT NULL;
ALTER TABLE "maintenance_categories" ADD COLUMN IF NOT EXISTS "version" integer DEFAULT 1 NOT NULL;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'assets' AND column_name = 'purchase_cost'
      AND data_type = 'text'
  ) THEN
    ALTER TABLE "assets" ALTER COLUMN "purchase_cost" TYPE numeric
      USING NULLIF(btrim("purchase_cost"), '')::numeric;
  END IF;
END $$;
