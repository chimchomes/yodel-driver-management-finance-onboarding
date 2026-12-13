-- Wipe all in-app working data; keep only master admin account(s).
--
-- Place in the setup folder as a maintenance script (not part of 01→07 apply order).
-- Do NOT run on production unless you intend to erase every company and user
-- except master_admin.
--
-- What this does:
--   1) Snapshots every public.user_roles row with role = master_admin (and those
--      users' auth.users / auth.identities rows).
--   2) TRUNCATE ... CASCADE on public.tenants so Postgres clears tenant-scoped
--      working data (profiles, invoices, GDPR, credits, roles, etc.).
--      Does not truncate invoice-provider lookup tables or the five uppercase
--      finance SOT tables (ADJUSTMENT_*, DAILY_PAY_*, WEEKLY_PAY).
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
-- Storage buckets from 03_storage.sql are kept empty.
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

-- Detach uppercase finance SOT tables so TRUNCATE tenants CASCADE does not empty them.
-- Restore the same FK names afterward (NOT VALID if leftover SOT rows still point at
-- wiped tenant/invoice ids).
DO $$
DECLARE
  rec record;
BEGIN
  FOR rec IN
    SELECT c.conname, rel.relname
    FROM pg_catalog.pg_constraint c
    JOIN pg_catalog.pg_class rel ON rel.oid = c.conrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = rel.relnamespace
    WHERE n.nspname = 'public'
      AND c.contype = 'f'
      AND rel.relname IN (
        'ADJUSTMENT_DETAIL',
        'ADJUSTMENT_SUMMARY',
        'DAILY_PAY_QTY',
        'DAILY_PAY_SUMMARY',
        'WEEKLY_PAY'
      )
  LOOP
    EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT IF EXISTS %I', rec.relname, rec.conname);
  END LOOP;
END $$;

-- Truncate tenants; CASCADE removes tenant-scoped working tables (including user_roles).
-- invoice_providers / invoice_provider_field_maps are not truncated.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_tables
    WHERE schemaname = 'public' AND tablename = 'tenants'
  ) THEN
    RAISE EXCEPTION '99_wipe_working_data: refused — public.tenants not found.';
  END IF;

  TRUNCATE TABLE public.tenants RESTART IDENTITY CASCADE;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_tables WHERE schemaname = 'public' AND tablename = 'ADJUSTMENT_DETAIL') THEN
    ALTER TABLE public."ADJUSTMENT_DETAIL"
      ADD CONSTRAINT "ADJUSTMENT_DETAIL_invoice_number_fkey"
      FOREIGN KEY (invoice_number) REFERENCES public.invoices(invoice_number) ON DELETE CASCADE NOT VALID;
    ALTER TABLE public."ADJUSTMENT_DETAIL"
      ADD CONSTRAINT "ADJUSTMENT_DETAIL_tenant_id_fkey"
      FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) NOT VALID;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_tables WHERE schemaname = 'public' AND tablename = 'ADJUSTMENT_SUMMARY') THEN
    ALTER TABLE public."ADJUSTMENT_SUMMARY"
      ADD CONSTRAINT "ADJUSTMENT_SUMMARY_invoice_number_fkey"
      FOREIGN KEY (invoice_number) REFERENCES public.invoices(invoice_number) ON DELETE CASCADE NOT VALID;
    ALTER TABLE public."ADJUSTMENT_SUMMARY"
      ADD CONSTRAINT "ADJUSTMENT_SUMMARY_tenant_id_fkey"
      FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) NOT VALID;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_tables WHERE schemaname = 'public' AND tablename = 'DAILY_PAY_QTY') THEN
    ALTER TABLE public."DAILY_PAY_QTY"
      ADD CONSTRAINT "DAILY_PAY_QTY_invoice_number_fkey"
      FOREIGN KEY (invoice_number) REFERENCES public.invoices(invoice_number) ON DELETE CASCADE NOT VALID;
    ALTER TABLE public."DAILY_PAY_QTY"
      ADD CONSTRAINT "DAILY_PAY_QTY_tenant_id_fkey"
      FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) NOT VALID;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_tables WHERE schemaname = 'public' AND tablename = 'DAILY_PAY_SUMMARY') THEN
    ALTER TABLE public."DAILY_PAY_SUMMARY"
      ADD CONSTRAINT "DAILY_PAY_SUMMARY_invoice_number_fkey"
      FOREIGN KEY (invoice_number) REFERENCES public.invoices(invoice_number) ON DELETE CASCADE NOT VALID;
    ALTER TABLE public."DAILY_PAY_SUMMARY"
      ADD CONSTRAINT "DAILY_PAY_SUMMARY_tenant_id_fkey"
      FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) NOT VALID;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_tables WHERE schemaname = 'public' AND tablename = 'WEEKLY_PAY') THEN
    ALTER TABLE public."WEEKLY_PAY"
      ADD CONSTRAINT "WEEKLY_PAY_invoice_number_fkey"
      FOREIGN KEY (invoice_number) REFERENCES public.invoices(invoice_number) ON DELETE CASCADE NOT VALID;
    ALTER TABLE public."WEEKLY_PAY"
      ADD CONSTRAINT "WEEKLY_PAY_tenant_id_fkey"
      FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) NOT VALID;
  END IF;
EXCEPTION
  WHEN duplicate_object THEN NULL;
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
      -- GoTrue stores refresh_tokens.user_id as varchar, not uuid.
      DELETE FROM auth.refresh_tokens WHERE user_id = uid::text;
    EXCEPTION
      WHEN undefined_table THEN NULL;
      WHEN undefined_column THEN NULL;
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
