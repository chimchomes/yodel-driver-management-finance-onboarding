-- Local/dev seed: app defaults and operational data.
-- Apply 01_schema.sql first, then this file, then
--   _setup/Supabase/2 - users/04_seed_master_admin.sql
--
-- This file intentionally seeds NO tenants.
-- A fresh install has an empty tenants table. The first tenant is created
-- later by the master admin in the app, after they log in and change their
-- password.
--
-- It does not insert auth users, identities, roles, or profiles.
--
-- Run this as a role that bypasses RLS (local `supabase db reset` does).
-- Do not run it as anon or authenticated.
--
-- No lookup table has to be non-empty before staff or driver accounts can
-- be created. Account creation writes user_roles and profiles itself.
-- training_items, rates, notification_settings, and similar tables are not
-- foreign keys of that creation, so this file does not seed them.

-- (No tenant inserts. Do not add Sample Company or any other company here.)

-- No-op so pasting this file into the Supabase SQL editor is not an empty query.
SELECT '02_seed: no tenants seeded'::text AS note;
