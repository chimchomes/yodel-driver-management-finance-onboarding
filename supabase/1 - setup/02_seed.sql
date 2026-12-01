-- Local/dev seed: app defaults and operational data.
-- Apply supabase/schema_2026-11-24_2028.sql first, then this file
-- (supabase/02_seed.sql), then the user scripts. This file does not create
-- the app_role enum, tenant statuses, or other schema.
-- Users are created by the separate scripts:
--   supabase/2 - users/04_seed_master_admin.sql
--   supabase/2 - users/05_seed_admin.sql
--   supabase/2 - users/06_seed_hr.sql
--   supabase/2 - users/07_seed_driver.sql
-- Run this file before those scripts. They reference the sample tenant
-- inserted below.
--
-- What this file inserts:
--   One sample tenant (the master tenant).
--
-- It does not insert auth users, identities, roles, or profiles.
--
-- Fixed id (an idempotent re-run skips the row if it already exists):
--   sample tenant  22222222-2222-4222-8222-222222222222
--
-- Run this as a role that bypasses RLS (local `supabase db reset` does).
-- Do not run it as anon or authenticated.
--
-- No lookup table has to be non-empty before staff or driver accounts can
-- be created. Account creation writes user_roles and profiles itself.
-- training_items, rates, notification_settings, and similar tables are not
-- foreign keys of that creation, so this file does not seed them.

-- ---------------------------------------------------------------------------
-- Master / sample tenant
--
-- public.tenants columns used here all exist in the schema dump.
-- company_name and primary_email are required. status must be one of
-- active, suspended, onboarding, cancelled. country defaults to
-- 'United Kingdom'; it is set explicitly anyway.
-- Other columns (trading_name, subscription_plan, max_users, timestamps)
-- keep their defaults. created_by stays null.
-- ---------------------------------------------------------------------------

INSERT INTO public.tenants (
    id,
    company_name,
    primary_email,
    status,
    country
)
VALUES (
    '22222222-2222-4222-8222-222222222222',
    'Sample Company',
    'sample.company@example.com',
    'active',
    'United Kingdom'
)
ON CONFLICT (id) DO NOTHING;
