-- Phase 6 schema drift fix
-- Migration 0012
--
-- Fixes mismatches between migration 0004 SQL and Drizzle schema:
-- 1. Adds missing `version` column to assets and asset_categories tables
-- 2. Changes purchase_cost from text to numeric on assets table
-- 3. Adds missing `version` column to maintenance_categories table

ALTER TABLE "assets" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;
ALTER TABLE "asset_categories" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;
ALTER TABLE "maintenance_categories" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;
ALTER TABLE "assets" ALTER COLUMN "purchase_cost" TYPE numeric USING "purchase_cost"::numeric;
