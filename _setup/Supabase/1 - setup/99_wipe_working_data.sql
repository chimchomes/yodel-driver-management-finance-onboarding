-- Wipe all in-app working data; keep only master admin account(s).
--
-- Place in the setup folder as a maintenance script (not part of 01→09 apply order).
-- Do NOT run on production unless you intend to erase every company and user
-- except master_admin.
--
-- What this does:
--   1) Snapshots every public.user_roles row with role = master_admin (and those
--      users' auth.users / auth.identities rows).
--   2) TRUNCATE ... CASCADE on root working tables so Postgres clears dependents
--      (tenants → profiles, finance SOT, GDPR, credits, roles, etc.;
--      invoice_providers → field maps).
--   3) Deletes every other auth user (and related auth rows).
--   4) Restores the saved master_admin role row(s).
--   5) Optionally clears storage.objects (keeps buckets).
--   6) Prints one confirmation line when working data is gone.
--
-- Idempotent: safe to re-run on an already-wiped database (still requires at
-- least one master_admin role row).
--
-- Run as a role that bypasses RLS and can write auth + storage (SQL editor
-- service role / postgres). Do not run as anon or authenticated.
--
-- After wipe, re-run 09_seed_invoice_providers.sql if you want the Yodel
-- provider maps back. Storage buckets from 03_storage.sql are kept empty.
-- Master admin password / email are unchanged.

BEGIN;

CREATE TEMP TABLE _wipe_master_roles ON COMMIT DROP AS
SELECT ur.*
FROM public.user_roles ur
WHERE ur.role = 'master_admin'::public.app_role;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM _wipe_master_roles) THEN
    RAISE EXCEPTION
      '99_wipe_working_data: refused — no master_admin row in public.user_roles. Aborting so the database is not left without an admin.';
  END IF;
END $$;

CREATE TEMP TABLE _wipe_master_user_ids ON COMMIT DROP AS
SELECT DISTINCT user_id AS id
FROM _wipe_master_roles;

-- Truncate roots; CASCADE removes dependent working tables (including user_roles).
-- Only include tables that exist so older DBs (pre 07/08) still wipe cleanly.
DO $$
DECLARE
  roots text[] := ARRAY['tenants', 'invoice_providers'];
  present text[];
  stmt text;
BEGIN
  SELECT coalesce(array_agg(format('%I.%I', 'public', t.tablename) ORDER BY t.tablename), ARRAY[]::text[])
  INTO present
  FROM unnest(roots) AS r(tablename)
  JOIN pg_catalog.pg_tables t
    ON t.schemaname = 'public'
   AND t.tablename = r.tablename;

  IF coalesce(array_length(present, 1), 0) = 0 THEN
    RAISE EXCEPTION '99_wipe_working_data: refused — public.tenants not found.';
  END IF;

  stmt := 'TRUNCATE TABLE ' || array_to_string(present, ', ') || ' RESTART IDENTITY CASCADE';
  EXECUTE stmt;
END $$;

-- Auth: remove everyone except preserved master admin user id(s).
-- Master auth.users / identities rows are never deleted.
-- Child auth tables vary by GoTrue version; delete known dependents first, ignore missing.
DO $$
DECLARE
  uid uuid;
BEGIN
  FOR uid IN
    SELECT u.id
    FROM auth.users u
    WHERE u.id NOT IN (SELECT id FROM _wipe_master_user_ids)
  LOOP
    BEGIN
      DELETE FROM auth.mfa_amr_claims WHERE session_id IN (
        SELECT id FROM auth.sessions WHERE user_id = uid
      );
    EXCEPTION WHEN undefined_table THEN NULL;
    END;
    BEGIN
      DELETE FROM auth.mfa_challenges WHERE factor_id IN (
        SELECT id FROM auth.mfa_factors WHERE user_id = uid
      );
    EXCEPTION WHEN undefined_table THEN NULL;
    END;
    BEGIN
      DELETE FROM auth.mfa_factors WHERE user_id = uid;
    EXCEPTION WHEN undefined_table THEN NULL;
    END;
    BEGIN
      DELETE FROM auth.refresh_tokens WHERE user_id = uid;
    EXCEPTION WHEN undefined_table THEN NULL;
    END;
    BEGIN
      DELETE FROM auth.sessions WHERE user_id = uid;
    EXCEPTION WHEN undefined_table THEN NULL;
    END;
    BEGIN
      DELETE FROM auth.one_time_tokens WHERE user_id = uid;
    EXCEPTION WHEN undefined_table THEN NULL;
    END;
    BEGIN
      DELETE FROM auth.identities WHERE user_id = uid;
    EXCEPTION WHEN undefined_table THEN NULL;
    END;

    DELETE FROM auth.users WHERE id = uid;
  END LOOP;
END $$;

-- Restore master_admin role row(s) only (tenant_id stays null as seeded).
INSERT INTO public.user_roles (
  id,
  user_id,
  role,
  tenant_id,
  created_at
)
SELECT
  m.id,
  m.user_id,
  m.role,
  NULL,
  coalesce(m.created_at, now())
FROM _wipe_master_roles m
ON CONFLICT (user_id, role) DO UPDATE
SET tenant_id = NULL;

-- Empty uploaded files; keep bucket definitions from 03_storage.sql.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_tables
    WHERE schemaname = 'storage'
      AND tablename = 'objects'
  ) THEN
    TRUNCATE TABLE storage.objects RESTART IDENTITY CASCADE;
  END IF;
EXCEPTION
  WHEN insufficient_privilege THEN
    RAISE NOTICE '99_wipe_working_data: skipped storage.objects (insufficient privilege)';
  WHEN OTHERS THEN
    RAISE NOTICE '99_wipe_working_data: skipped storage.objects (%)', SQLERRM;
END $$;

-- Single confirmation when working data is gone and only master admin remains.
DO $$
DECLARE
  tenants_left bigint;
  non_master_roles bigint;
  non_master_users bigint;
  staff_left bigint;
  drivers_left bigint;
BEGIN
  SELECT count(*) INTO tenants_left FROM public.tenants;
  SELECT count(*) INTO non_master_roles
  FROM public.user_roles
  WHERE role <> 'master_admin'::public.app_role;
  SELECT count(*) INTO non_master_users
  FROM auth.users u
  WHERE u.id NOT IN (SELECT user_id FROM public.user_roles WHERE role = 'master_admin'::public.app_role);

  IF EXISTS (SELECT 1 FROM pg_catalog.pg_tables WHERE schemaname = 'public' AND tablename = 'staff_profiles') THEN
    EXECUTE 'SELECT count(*) FROM public.staff_profiles' INTO staff_left;
  ELSE
    staff_left := 0;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_catalog.pg_tables WHERE schemaname = 'public' AND tablename = 'driver_profiles') THEN
    EXECUTE 'SELECT count(*) FROM public.driver_profiles' INTO drivers_left;
  ELSE
    drivers_left := 0;
  END IF;

  IF tenants_left <> 0
     OR non_master_roles <> 0
     OR non_master_users <> 0
     OR staff_left <> 0
     OR drivers_left <> 0 THEN
    RAISE EXCEPTION
      '99_wipe_working_data: incomplete wipe (tenants=%, non_master_roles=%, non_master_users=%, staff=%, drivers=%). Rolled back.',
      tenants_left, non_master_roles, non_master_users, staff_left, drivers_left;
  END IF;
END $$;

COMMIT;

SELECT '99_wipe_working_data: working data cleared; only master admin remains'::text AS note;
