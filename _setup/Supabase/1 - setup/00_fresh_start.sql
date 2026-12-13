-- Fresh-start: drop all application-owned objects in public so one_script_setup.sql
-- (01–07 + Stripe migrate) can run on an empty slate.
--
-- Intended flow:
--   1. Run this file once in the Supabase SQL Editor (postgres / service role).
--   2. Run _setup/Supabase/1 - setup/one_script_setup.sql.
--   3. Run _setup/Supabase/2 - users/06_seed_master_admin.sql (edit name/email first).
--
-- Scope:
--   - public schema only (tables, views, sequences, functions, types/enums,
--     RLS policies, rules, triggers).
--   - Does NOT touch auth, storage, extensions, realtime, graphql, or other
--     Supabase-managed schemas.
--   - Does NOT drop the public schema itself.
--   - Does NOT run 99_wipe_working_data.sql (data wipe is separate; this is schema).
--
-- Drop order (dependency-safe, IF EXISTS / CASCADE, catalog-driven):
--   1) RLS policies on public relations
--   2) Rules on public relations
--   3) Triggers on public tables
--   4) Event triggers whose function lives in public (if any)
--   5) Views / materialized views in public
--   6) Tables in public (CASCADE clears dependent FKs/indexes/grants)
--   7) Orphan sequences in public
--   8) Functions / procedures / aggregates in public (CASCADE)
--   9) Custom types / enums in public (CASCADE)
--  10) Confirmation: public has no remaining app tables/types/functions
--
-- Idempotent: safe to re-run on an already-empty public schema.
-- Do not run as anon or authenticated.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1) RLS policies
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT n.nspname AS schemaname, c.relname AS tablename, p.polname AS policyname
    FROM pg_policy p
    JOIN pg_class c ON c.oid = p.polrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
    ORDER BY c.relname, p.polname
  LOOP
    EXECUTE format(
      'DROP POLICY IF EXISTS %I ON %I.%I',
      r.policyname,
      r.schemaname,
      r.tablename
    );
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 2) Rules (non-_RETURN rewrite rules)
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT n.nspname AS schemaname, c.relname AS tablename, ru.rulename
    FROM pg_rewrite ru
    JOIN pg_class c ON c.oid = ru.ev_class
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND ru.rulename <> '_RETURN'
    ORDER BY c.relname, ru.rulename
  LOOP
    EXECUTE format(
      'DROP RULE IF EXISTS %I ON %I.%I',
      r.rulename,
      r.schemaname,
      r.tablename
    );
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 3) Triggers on public tables
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT n.nspname AS schemaname, c.relname AS tablename, t.tgname
    FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND NOT t.tgisinternal
    ORDER BY c.relname, t.tgname
  LOOP
    EXECUTE format(
      'DROP TRIGGER IF EXISTS %I ON %I.%I',
      r.tgname,
      r.schemaname,
      r.tablename
    );
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 4) Event triggers whose procedure is in public
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT et.evtname
    FROM pg_event_trigger et
    JOIN pg_proc p ON p.oid = et.evtfoid
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
    ORDER BY et.evtname
  LOOP
    EXECUTE format('DROP EVENT TRIGGER IF EXISTS %I', r.evtname);
  END LOOP;
EXCEPTION
  WHEN undefined_table THEN NULL; -- older catalogs
END $$;

-- ---------------------------------------------------------------------------
-- 5) Views and materialized views
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT n.nspname AS schemaname, c.relname AS viewname, c.relkind
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind IN ('v', 'm') -- view, materialized view
    ORDER BY c.relname
  LOOP
    IF r.relkind = 'm' THEN
      EXECUTE format('DROP MATERIALIZED VIEW IF EXISTS %I.%I CASCADE', r.schemaname, r.viewname);
    ELSE
      EXECUTE format('DROP VIEW IF EXISTS %I.%I CASCADE', r.schemaname, r.viewname);
    END IF;
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 6) Tables (CASCADE drops FKs, indexes, and object-level grants)
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT n.nspname AS schemaname, c.relname AS tablename
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind = 'r' -- ordinary tables
    ORDER BY c.relname
  LOOP
    EXECUTE format('DROP TABLE IF EXISTS %I.%I CASCADE', r.schemaname, r.tablename);
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 7) Orphan sequences (any left after table drops)
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT n.nspname AS schemaname, c.relname AS seqname
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind = 'S'
    ORDER BY c.relname
  LOOP
    EXECUTE format('DROP SEQUENCE IF EXISTS %I.%I CASCADE', r.schemaname, r.seqname);
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 8) Functions / procedures / aggregates in public
--    (after triggers/event triggers so nothing still depends on them)
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT
      n.nspname AS schemaname,
      p.proname AS funcname,
      pg_catalog.pg_get_function_identity_arguments(p.oid) AS identity_args
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      -- Skip extension-owned procs that might appear in public
      AND NOT EXISTS (
        SELECT 1
        FROM pg_depend d
        JOIN pg_extension e ON e.oid = d.refobjid
        WHERE d.objid = p.oid
          AND d.deptype = 'e'
      )
    ORDER BY p.proname
  LOOP
    EXECUTE format(
      'DROP ROUTINE IF EXISTS %I.%I(%s) CASCADE',
      r.schemaname,
      r.funcname,
      r.identity_args
    );
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 9) Custom types / enums in public
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT n.nspname AS schemaname, t.typname
    FROM pg_type t
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = 'public'
      AND t.typtype IN ('e', 'c', 'd') -- enum, composite, domain
      AND NOT EXISTS (
        -- Skip array/toast/internal companions; drop base types only
        SELECT 1 FROM pg_type e WHERE e.oid = t.typelem AND t.typelem <> 0
      )
      AND NOT EXISTS (
        SELECT 1
        FROM pg_depend d
        JOIN pg_extension e ON e.oid = d.refobjid
        WHERE d.objid = t.oid
          AND d.deptype = 'e'
      )
      -- Composite types that are the row type of a relation are gone with tables;
      -- only free-standing composites / enums / domains remain.
      AND (
        t.typtype IN ('e', 'd')
        OR (
          t.typtype = 'c'
          AND NOT EXISTS (
            SELECT 1 FROM pg_class c WHERE c.reltype = t.oid
          )
        )
      )
    ORDER BY t.typname
  LOOP
    EXECUTE format('DROP TYPE IF EXISTS %I.%I CASCADE', r.schemaname, r.typname);
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 10) Confirmation — public must have no leftover app tables / types / routines
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  tables_left bigint;
  types_left bigint;
  funcs_left bigint;
  policies_left bigint;
BEGIN
  SELECT count(*) INTO tables_left
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind = 'r';

  SELECT count(*) INTO types_left
  FROM pg_type t
  JOIN pg_namespace n ON n.oid = t.typnamespace
  WHERE n.nspname = 'public'
    AND t.typtype IN ('e', 'd')
    AND NOT EXISTS (
      SELECT 1
      FROM pg_depend d
      JOIN pg_extension e ON e.oid = d.refobjid
      WHERE d.objid = t.oid AND d.deptype = 'e'
    );

  SELECT count(*) INTO funcs_left
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND NOT EXISTS (
      SELECT 1
      FROM pg_depend d
      JOIN pg_extension e ON e.oid = d.refobjid
      WHERE d.objid = p.oid AND d.deptype = 'e'
    );

  SELECT count(*) INTO policies_left
  FROM pg_policy p
  JOIN pg_class c ON c.oid = p.polrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public';

  IF tables_left <> 0 OR types_left <> 0 OR funcs_left <> 0 OR policies_left <> 0 THEN
    RAISE EXCEPTION
      '00_fresh_start: incomplete drop (tables=%, types=%, funcs=%, policies=%). Rolled back.',
      tables_left, types_left, funcs_left, policies_left;
  END IF;
END $$;

COMMIT;

SELECT '00_fresh_start: public app schema cleared; ready for one_script_setup.sql'::text AS note;
