-- ============================================================================
-- ONE-SCRIPT SUPABASE SETUP (combines 01 through 07 in numeric order,
-- then migrate_tenant_stripe_fields.sql for Stripe indexes / additive columns)
-- Run this single script in the Supabase SQL Editor for a fresh install,
-- OR run scripts 01 through 07 individually (plus migrate_tenant_stripe_fields.sql
-- if you need Stripe indexes after a schema that already has Stripe columns).
-- ============================================================================

-- ============================================================================
-- BEGIN 01_schema.sql
-- ============================================================================
--
-- PostgreSQL database dump
--

-- \restrict hBLTMsgB62sbcccF9uXTsEXb31AJUORyvDVAo51006sdITdygMThtkRddpbbMlt

-- Dumped from database version 17.6
-- Dumped by pg_dump version 17.9

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: public; Type: SCHEMA; Schema: -; Owner: -
--

-- CREATE SCHEMA public;


--
-- Name: SCHEMA public; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON SCHEMA public IS 'standard public schema';


--
-- Name: app_role; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.app_role AS ENUM (
    'admin',
    'dispatcher',
    'driver',
    'onboarding',
    'finance',
    'hr',
    'inactive',
    'route-admin',
    'master_admin'
);


--
-- Name: TYPE app_role; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TYPE public.app_role IS 'User roles: admin, route-admin (formerly dispatcher), driver, hr, finance, onboarding, inactive';



--
-- Name: assign_user_role(uuid, public.app_role); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.assign_user_role(p_user_id uuid, p_role public.app_role) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_actor_tenant_id UUID;
  v_target_tenant_id UUID;
BEGIN
  IF NOT public.caller_tenant_is_active() THEN
    RAISE EXCEPTION 'This company is disabled. Please contact your admin.';
  END IF;

  IF NOT has_role(auth.uid(), 'admin')
     AND NOT has_role(auth.uid(), 'hr')
     AND NOT has_role(auth.uid(), 'master_admin') THEN
    RAISE EXCEPTION 'Only admin, HR, or master admin can assign roles';
  END IF;

  IF has_role(auth.uid(), 'master_admin') THEN
    -- For master admin, prefer existing tenant context of the target user.
    SELECT ur.tenant_id INTO v_target_tenant_id
    FROM public.user_roles ur
    WHERE ur.user_id = p_user_id
      AND ur.tenant_id IS NOT NULL
    ORDER BY ur.created_at DESC
    LIMIT 1;

    IF v_target_tenant_id IS NULL THEN
      -- Fallback for first-time role assignments.
      SELECT t.id INTO v_target_tenant_id
      FROM public.tenants t
      ORDER BY t.created_at ASC
      LIMIT 1;
    END IF;
  ELSE
    v_actor_tenant_id := get_my_tenant_id();
    IF v_actor_tenant_id IS NULL THEN
      RAISE EXCEPTION 'Could not resolve tenant context for role assignment';
    END IF;
    v_target_tenant_id := v_actor_tenant_id;

    -- Non-master users cannot assign roles across tenants.
    IF EXISTS (
      SELECT 1
      FROM public.user_roles ur
      WHERE ur.user_id = p_user_id
        AND ur.tenant_id IS NOT NULL
        AND ur.tenant_id <> v_target_tenant_id
    ) THEN
      RAISE EXCEPTION 'Cannot assign role for a user outside your tenant';
    END IF;
  END IF;

  INSERT INTO public.user_roles (user_id, role, tenant_id)
  VALUES (p_user_id, p_role, v_target_tenant_id)
  ON CONFLICT (user_id, role) DO NOTHING;

  PERFORM log_activity(
    'user_role_assigned',
    'user',
    p_user_id,
    jsonb_build_object('role', p_role, 'tenant_id', v_target_tenant_id)
  );
END;
$$;


--
-- Name: backfill_missing_driver_records(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.backfill_missing_driver_records() RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  IF NOT public.caller_tenant_is_active() THEN
    RAISE EXCEPTION 'This company is disabled. Please contact your admin.';
  END IF;

  -- Insert driver_profiles for users with driver role who don't have one
  INSERT INTO driver_profiles (user_id, email, name, active, created_at)
  SELECT 
    ur.user_id,
    au.email,
    COALESCE(au.raw_user_meta_data->>'name', au.email),
    true,
    NOW()
  FROM user_roles ur
  JOIN auth.users au ON au.id = ur.user_id
  WHERE ur.role = 'driver'
  AND NOT EXISTS (
    SELECT 1 FROM driver_profiles dp WHERE dp.user_id = ur.user_id
  );
END;
$$;


--
-- Name: check_user_role(public.app_role); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.check_user_role(check_role public.app_role) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT EXISTS (
    SELECT 1 FROM user_roles
    WHERE user_id = auth.uid()
    AND role = check_role
  );
$$;


--
-- Name: FUNCTION check_user_role(check_role public.app_role); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.check_user_role(check_role public.app_role) IS 'Safely checks if current user has a specific role without causing RLS recursion';


--
-- Name: complete_onboarding(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.complete_onboarding(p_session_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_session RECORD;
BEGIN
  IF NOT public.caller_tenant_is_active() THEN
    RAISE EXCEPTION 'This company is disabled. Please contact your admin.';
  END IF;

  -- Get the onboarding session
  SELECT * INTO v_session
  FROM public.onboarding_sessions
  WHERE id = p_session_id AND user_id = auth.uid();
  
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Onboarding session not found';
  END IF;
  
  -- Update session status to submitted
  UPDATE public.onboarding_sessions
  SET 
    status = 'submitted',
    completed = true,
    completed_at = now()
  WHERE id = p_session_id;
  
  -- Log the activity
  PERFORM log_activity(
    'onboarding_submitted',
    'onboarding_session',
    p_session_id,
    jsonb_build_object('session_id', p_session_id, 'full_name', v_session.full_name)
  );
END;
$$;


--
-- Name: construct_address_from_parts(text, text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.construct_address_from_parts(line1 text, line2 text, line3 text, post_code text) RETURNS text
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO 'public'
    AS $$
BEGIN
    RETURN NULLIF(TRIM(CONCAT_WS(', ', 
        NULLIF(TRIM(line1), ''), 
        NULLIF(TRIM(line2), ''), 
        NULLIF(TRIM(line3), ''), 
        NULLIF(TRIM(post_code), '')
    )), '');
END;
$$;


--
-- Name: FUNCTION construct_address_from_parts(line1 text, line2 text, line3 text, post_code text); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.construct_address_from_parts(line1 text, line2 text, line3 text, post_code text) IS 'Constructs a full address string from split address fields';


--
-- Name: enforce_driver_role(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.enforce_driver_role() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  IF NEW.user_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.user_roles 
      WHERE user_id = NEW.user_id 
      AND role = 'driver'
    ) THEN
      RAISE EXCEPTION 'Driver record requires user to have driver role. User % does not have driver role.', NEW.user_id;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: enforce_onboarding_role(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.enforce_onboarding_role() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  IF NEW.user_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.user_roles 
      WHERE user_id = NEW.user_id 
      AND role = 'onboarding'
    ) THEN
      RAISE EXCEPTION 'Onboarding session requires user to have onboarding role. User % does not have onboarding role.', NEW.user_id;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: ensure_staff_profile_exists(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.ensure_staff_profile_exists() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  IF NEW.role IN ('admin', 'hr', 'finance') THEN
    INSERT INTO staff_profiles (user_id, email, first_name, surname, full_name, tenant_id, created_at)
    SELECT 
      NEW.user_id, 
      au.email,
      au.raw_user_meta_data->>'first_name',
      au.raw_user_meta_data->>'surname',
      au.raw_user_meta_data->>'full_name',
      NEW.tenant_id, 
      NOW()
    FROM auth.users au
    WHERE au.id = NEW.user_id
    ON CONFLICT (user_id) DO UPDATE SET
      tenant_id = COALESCE(EXCLUDED.tenant_id, staff_profiles.tenant_id),
      first_name = COALESCE(EXCLUDED.first_name, staff_profiles.first_name),
      surname = COALESCE(EXCLUDED.surname, staff_profiles.surname),
      full_name = COALESCE(EXCLUDED.full_name, staff_profiles.full_name);
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: get_available_roles(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_available_roles() RETURNS TABLE(role_name text)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT role::text FROM unnest(enum_range(NULL::app_role)) AS role
  WHERE role::text NOT IN ('dispatcher', 'route-admin', 'master_admin');
$$;


--
-- Name: FUNCTION get_available_roles(); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.get_available_roles() IS 'Returns available user roles. Excludes deprecated dispatcher and route-admin roles.';


--
-- Name: get_my_tenant_id(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_my_tenant_id() RETURNS uuid
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT tenant_id FROM public.user_roles
  WHERE user_id = auth.uid() AND tenant_id IS NOT NULL
  LIMIT 1;
$$;


--
-- Name: get_users_with_roles(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_users_with_roles() RETURNS TABLE(id uuid, email text, created_at timestamp with time zone, roles text[])
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_tenant_id UUID;
  v_is_master BOOLEAN;
BEGIN
  IF NOT public.caller_tenant_is_active() THEN
    RAISE EXCEPTION 'This company is disabled. Please contact your admin.';
  END IF;

  v_is_master := is_master_admin();

  IF NOT v_is_master AND NOT has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Only admins can view user list';
  END IF;

  IF v_is_master THEN
    RETURN QUERY
    SELECT 
      u.id,
      u.email::text,
      u.created_at,
      COALESCE(
        array_agg(ur.role::text ORDER BY ur.role::text) FILTER (WHERE ur.role IS NOT NULL),
        ARRAY[]::text[]
      ) as roles
    FROM auth.users u
    LEFT JOIN public.user_roles ur ON u.id = ur.user_id
    GROUP BY u.id, u.email, u.created_at
    ORDER BY u.created_at DESC;
  ELSE
    SELECT tenant_id INTO v_tenant_id
    FROM public.user_roles
    WHERE user_id = auth.uid()
      AND tenant_id IS NOT NULL
    LIMIT 1;

    RETURN QUERY
    SELECT 
      u.id,
      u.email::text,
      u.created_at,
      COALESCE(
        array_agg(ur2.role::text ORDER BY ur2.role::text) FILTER (WHERE ur2.role IS NOT NULL),
        ARRAY[]::text[]
      ) as roles
    FROM auth.users u
    INNER JOIN public.user_roles ur ON u.id = ur.user_id AND ur.tenant_id = v_tenant_id
    LEFT JOIN public.user_roles ur2 ON u.id = ur2.user_id AND ur2.tenant_id = v_tenant_id
    GROUP BY u.id, u.email, u.created_at
    ORDER BY u.created_at DESC;
  END IF;
END;
$$;


--
-- Name: has_any_role(public.app_role[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.has_any_role(required_roles public.app_role[]) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = auth.uid()
      AND role = ANY(required_roles)
      AND tenant_id = (
        SELECT tenant_id FROM public.user_roles
        WHERE user_id = auth.uid() AND tenant_id IS NOT NULL
        LIMIT 1
      )
  );
$$;


--
-- Name: has_role(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.has_role(uid uuid, role_name text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = uid
      AND role::text = role_name
      AND tenant_id = (
        SELECT tenant_id FROM public.user_roles
        WHERE user_id = auth.uid() AND tenant_id IS NOT NULL
        LIMIT 1
      )
  );
$$;


--
-- Name: has_role(uuid, public.app_role); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.has_role(_user_id uuid, _role public.app_role) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = _user_id
      AND role = _role
      AND tenant_id = (
        SELECT tenant_id FROM public.user_roles
        WHERE user_id = auth.uid() AND tenant_id IS NOT NULL
        LIMIT 1
      )
  );
$$;


--
-- Name: has_role_in_tenant(public.app_role[], uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.has_role_in_tenant(required_roles public.app_role[], tid uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = auth.uid()
      AND role = ANY(required_roles)
      AND tenant_id = tid
  );
$$;


--
-- Name: is_admin(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_admin(uid uuid) RETURNS boolean
    LANGUAGE sql STABLE
    SET search_path TO 'public'
    AS $$
  select exists(select 1 from public.user_roles where user_id=uid and role='admin')
$$;


--
-- Name: is_driver(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_driver(uid uuid) RETURNS boolean
    LANGUAGE sql STABLE
    AS $$
  select exists(select 1 from public.user_roles where user_id=uid and role='driver')
$$;


--
-- Name: is_master_admin(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_master_admin() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = auth.uid()
    AND role = 'master_admin'
  );
$$;


--
-- Name: my_tenant_access_status(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.my_tenant_access_status() RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT CASE
    WHEN (SELECT auth.uid()) IS NULL THEN NULL::text
    WHEN public.is_master_admin() THEN 'active'::text
    ELSE (
      SELECT t.access_status
      FROM public.user_roles ur
      JOIN public.tenants t ON t.id = ur.tenant_id
      WHERE ur.user_id = (SELECT auth.uid())
        AND ur.tenant_id IS NOT NULL
      ORDER BY CASE WHEN t.access_status = 'disabled' THEN 0 ELSE 1 END
      LIMIT 1
    )
  END;
$$;

COMMENT ON FUNCTION public.my_tenant_access_status() IS 'Caller tenant access_status (active or disabled). Master admins get active. Null when the caller has no tenant.';


--
-- Name: caller_tenant_is_active(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.caller_tenant_is_active() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT COALESCE(public.my_tenant_access_status(), 'active') IS DISTINCT FROM 'disabled';
$$;

REVOKE ALL ON FUNCTION public.my_tenant_access_status() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.caller_tenant_is_active() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.my_tenant_access_status() TO authenticated;
GRANT EXECUTE ON FUNCTION public.caller_tenant_is_active() TO authenticated;


--
-- Name: log_activity(text, text, uuid, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.log_activity(p_action_type text, p_resource_type text DEFAULT NULL::text, p_resource_id uuid DEFAULT NULL::uuid, p_action_details jsonb DEFAULT NULL::jsonb) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_log_id UUID;
  v_user_email TEXT;
  v_tenant_id UUID;
BEGIN
  IF NOT public.caller_tenant_is_active() THEN
    RAISE EXCEPTION 'This company is disabled. Please contact your admin.';
  END IF;

  -- Resolve caller email (nullable for service flows).
  SELECT email INTO v_user_email
  FROM auth.users
  WHERE id = auth.uid();

  -- Resolve tenant with robust fallbacks for onboarding/public flows.
  v_tenant_id := COALESCE(
    get_my_tenant_id(),
    (SELECT ur.tenant_id
       FROM public.user_roles ur
      WHERE ur.user_id = auth.uid()
        AND ur.tenant_id IS NOT NULL
      LIMIT 1),
    CASE
      WHEN p_resource_type = 'onboarding_session' THEN
        (SELECT os.tenant_id FROM public.onboarding_sessions os WHERE os.id = p_resource_id)
      WHEN p_resource_type = 'driver' THEN
        (SELECT dp.tenant_id FROM public.driver_profiles dp WHERE dp.id = p_resource_id)
      ELSE NULL
    END,
    (SELECT os2.tenant_id
       FROM public.onboarding_sessions os2
      WHERE os2.user_id = auth.uid()
      ORDER BY os2.created_at DESC
      LIMIT 1),
    (SELECT t.id FROM public.tenants t ORDER BY t.created_at ASC LIMIT 1)
  );

  IF v_tenant_id IS NULL THEN
    RAISE EXCEPTION 'Unable to resolve tenant for activity log';
  END IF;

  INSERT INTO public.activity_logs (
    tenant_id,
    user_id,
    user_email,
    action_type,
    resource_type,
    resource_id,
    action_details
  )
  VALUES (
    v_tenant_id,
    auth.uid(),
    v_user_email,
    p_action_type,
    p_resource_type,
    p_resource_id,
    p_action_details
  )
  RETURNING id INTO v_log_id;

  RETURN v_log_id;
END;
$$;


--
-- Name: log_document_access(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.log_document_access(p_session_id uuid, p_document_type text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  -- Log when sensitive documents are accessed
  PERFORM log_activity(
    'document_accessed',
    'onboarding_session',
    p_session_id,
    jsonb_build_object(
      'document_type', p_document_type,
      'accessed_at', now()
    )
  );
END;
$$;


--
-- Name: log_driver_changes(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.log_driver_changes() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_actor_user_id UUID;
  v_actor_email TEXT;
  v_payload JSONB;
BEGIN
  v_actor_user_id := COALESCE(auth.uid(), NEW.onboarded_by, OLD.onboarded_by);

  IF v_actor_user_id IS NOT NULL THEN
    SELECT email INTO v_actor_email
    FROM auth.users
    WHERE id = v_actor_user_id;
  END IF;

  IF TG_OP = 'INSERT' THEN
    v_payload := to_jsonb(NEW)
      || jsonb_build_object(
        'created_by_user_id', v_actor_user_id,
        'created_by_email', v_actor_email
      );
    PERFORM log_activity('driver_created', 'driver', NEW.id, v_payload);
  ELSIF TG_OP = 'UPDATE' THEN
    IF OLD.active IS DISTINCT FROM NEW.active THEN
      v_payload := to_jsonb(NEW)
        || jsonb_build_object(
          'created_by_user_id', v_actor_user_id,
          'created_by_email', v_actor_email
        );
      IF NEW.active THEN
        PERFORM log_activity('driver_activated', 'driver', NEW.id, v_payload);
      ELSE
        PERFORM log_activity('driver_deactivated', 'driver', NEW.id, v_payload);
      END IF;
    ELSE
      v_payload := jsonb_build_object(
        'old', to_jsonb(OLD),
        'new', to_jsonb(NEW),
        'created_by_user_id', v_actor_user_id,
        'created_by_email', v_actor_email
      );
      PERFORM log_activity('driver_updated', 'driver', NEW.id, v_payload);
    END IF;
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$;


--
-- Name: remove_user_role(uuid, public.app_role); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.remove_user_role(p_user_id uuid, p_role public.app_role) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_actor_tenant_id UUID;
BEGIN
  IF NOT public.caller_tenant_is_active() THEN
    RAISE EXCEPTION 'This company is disabled. Please contact your admin.';
  END IF;

  IF NOT has_role(auth.uid(), 'admin')
     AND NOT has_role(auth.uid(), 'hr')
     AND NOT has_role(auth.uid(), 'master_admin') THEN
    RAISE EXCEPTION 'Only admin, HR, or master admin can remove roles';
  END IF;

  IF has_role(auth.uid(), 'master_admin') THEN
    DELETE FROM public.user_roles
    WHERE user_id = p_user_id
      AND role = p_role;
  ELSE
    v_actor_tenant_id := get_my_tenant_id();
    IF v_actor_tenant_id IS NULL THEN
      RAISE EXCEPTION 'Could not resolve tenant context for role removal';
    END IF;

    DELETE FROM public.user_roles
    WHERE user_id = p_user_id
      AND role = p_role
      AND tenant_id = v_actor_tenant_id;
  END IF;

  PERFORM log_activity(
    'user_role_removed',
    'user',
    p_user_id,
    jsonb_build_object('role', p_role)
  );
END;
$$;


--
-- Name: resolve_rate(uuid, uuid, text, text, date); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.resolve_rate(p_tenant_id uuid, p_driver_id uuid, p_operator_id text, p_tour_id text, p_as_of_date date) RETURNS TABLE(applied_rate numeric, rate_source text, matched_key text)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    AS $$
DECLARE
  v_rate numeric;
  v_source text;
  v_key text;
BEGIN
  IF NOT public.caller_tenant_is_active() THEN
    RAISE EXCEPTION 'This company is disabled. Please contact your admin.';
  END IF;

  SELECT dr.rate INTO v_rate
  FROM public.driver_rates dr
  WHERE dr.tenant_id = p_tenant_id
    AND dr.driver_id = p_driver_id
    AND dr.effective_date <= p_as_of_date
  ORDER BY dr.effective_date DESC
  LIMIT 1;
  IF v_rate IS NOT NULL THEN
    v_source := 'driver_override';
    v_key := p_driver_id::text;
    RETURN QUERY SELECT v_rate, v_source, v_key;
    RETURN;
  END IF;

  SELECT dr.rate INTO v_rate
  FROM public.driver_rates dr
  WHERE dr.tenant_id = p_tenant_id
    AND dr.operator_id = p_operator_id
    AND dr.effective_date <= p_as_of_date
  ORDER BY dr.effective_date DESC
  LIMIT 1;
  IF v_rate IS NOT NULL THEN
    v_source := 'driver_override';
    v_key := p_operator_id;
    RETURN QUERY SELECT v_rate, v_source, v_key;
    RETURN;
  END IF;

  SELECT tr.rate INTO v_rate
  FROM public.tour_rates tr
  WHERE tr.tenant_id = p_tenant_id
    AND tr.tour_id = p_tour_id
    AND tr.effective_date <= p_as_of_date
  ORDER BY tr.effective_date DESC
  LIMIT 1;
  IF v_rate IS NOT NULL THEN
    v_source := 'tour_rate';
    v_key := p_tour_id;
    RETURN QUERY SELECT v_rate, v_source, v_key;
    RETURN;
  END IF;

  RETURN QUERY SELECT NULL::numeric, 'none'::text, ''::text;
END;
$$;


--
-- Name: rls_auto_enable(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.rls_auto_enable() RETURNS event_trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  cmd record;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table','partitioned table')
  LOOP
     IF cmd.schema_name IS NOT NULL AND cmd.schema_name IN ('public') AND cmd.schema_name NOT IN ('pg_catalog','information_schema') AND cmd.schema_name NOT LIKE 'pg_toast%' AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
      BEGIN
        EXECUTE format('alter table if exists %s enable row level security', cmd.object_identity);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
     ELSE
        RAISE LOG 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)', cmd.object_identity, cmd.schema_name;
     END IF;
  END LOOP;
END;
$$;


--
-- Name: set_config(text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_config(name text, value text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
BEGIN
  PERFORM set_config(name, value, false);
END;
$$;


--
-- Name: sync_driver_address(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.sync_driver_address() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
BEGIN
    -- Only update address if any of the split fields have data
    IF NEW.address_line_1 IS NOT NULL 
       OR NEW.address_line_2 IS NOT NULL 
       OR NEW.address_line_3 IS NOT NULL 
       OR NEW.postcode IS NOT NULL THEN
        NEW.address := public.construct_address_from_parts(
            NEW.address_line_1,
            NEW.address_line_2,
            NEW.address_line_3,
            NEW.postcode
        );
    END IF;
    RETURN NEW;
END;
$$;


--
-- Name: FUNCTION sync_driver_address(); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.sync_driver_address() IS 'Trigger function to auto-sync address field when split address fields change';


--
-- Name: sync_driver_profile_status(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.sync_driver_profile_status() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
BEGIN
  -- Terminal guard: once a driver profile is deleted, it can never be reactivated or changed away from deleted.
  IF TG_OP = 'UPDATE' AND OLD.status = 'deleted' THEN
    IF NEW.status IS DISTINCT FROM 'deleted' OR NEW.active IS TRUE THEN
      RAISE EXCEPTION 'Deleted driver profiles are terminal and cannot be reactivated or have their status changed.';
    END IF;
    NEW.status := 'deleted';
    NEW.active := false;
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status IN ('inactive', 'deleted') THEN
      NEW.active := false;
    ELSIF NEW.active IS FALSE THEN
      NEW.status := 'inactive';
      NEW.active := false;
    ELSE
      NEW.status := 'active';
      NEW.active := true;
    END IF;
    RETURN NEW;
  END IF;

  -- UPDATE on non-deleted row:
  -- If status was explicitly changed, derive active from status.
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NEW.status = 'active' THEN
      NEW.active := true;
    ELSE
      -- Both 'inactive' and 'deleted' keep active = false
      NEW.active := false;
    END IF;
  -- Otherwise if legacy code only updated active, derive status from active.
  ELSIF NEW.active IS DISTINCT FROM OLD.active THEN
    IF NEW.active IS TRUE THEN
      NEW.status := 'active';
    ELSE
      NEW.status := 'inactive';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;


--
-- Name: update_updated_at_column(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.update_updated_at_column() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: ADJUSTMENT_DETAIL; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ADJUSTMENT_DETAIL" (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    invoice_number text NOT NULL,
    invoice_date date NOT NULL,
    period_start date NOT NULL,
    period_end date NOT NULL,
    adjustment_date date NOT NULL,
    operator_id text,
    tour text,
    parcel_id text,
    adjustment_type text NOT NULL,
    adjustment_amount numeric NOT NULL,
    description text,
    tenant_id uuid DEFAULT public.get_my_tenant_id() NOT NULL
);


--
-- Name: ADJUSTMENT_SUMMARY; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ADJUSTMENT_SUMMARY" (
    invoice_number text NOT NULL,
    invoice_date date NOT NULL,
    period_start date NOT NULL,
    period_end date NOT NULL,
    pre_adj_total numeric DEFAULT 0 NOT NULL,
    manual_adj_minus numeric DEFAULT 0 NOT NULL,
    manual_adj_plus numeric DEFAULT 0 NOT NULL,
    post_adj_total numeric DEFAULT 0 NOT NULL,
    tenant_id uuid DEFAULT public.get_my_tenant_id() NOT NULL
);


--
-- Name: DAILY_PAY_QTY; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."DAILY_PAY_QTY" (
    invoice_number text NOT NULL,
    invoice_date date NOT NULL,
    working_day date NOT NULL,
    operator_id text NOT NULL,
    tour text NOT NULL,
    adhoc_scheduled_collections_qty integer DEFAULT 0 NOT NULL,
    packet_qty integer DEFAULT 0 NOT NULL,
    regular_delivery_qty integer DEFAULT 0 NOT NULL,
    locker_parcel_delivery_qty integer DEFAULT 0 NOT NULL,
    yodel_store_collection_qty integer DEFAULT 0 NOT NULL,
    yodel_store_delivery_qty integer DEFAULT 0 NOT NULL,
    total_qty integer DEFAULT 0 NOT NULL,
    tenant_id uuid DEFAULT public.get_my_tenant_id() NOT NULL
);


--
-- Name: DAILY_PAY_SUMMARY; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."DAILY_PAY_SUMMARY" (
    invoice_number text NOT NULL,
    invoice_date date NOT NULL,
    working_day date NOT NULL,
    operator_id text NOT NULL,
    tour text NOT NULL,
    service_group text NOT NULL,
    qty_paid integer DEFAULT 0 NOT NULL,
    qty_unpaid integer DEFAULT 0 NOT NULL,
    qty_total integer DEFAULT 0 NOT NULL,
    amount_total numeric DEFAULT 0 NOT NULL,
    tenant_id uuid DEFAULT public.get_my_tenant_id() NOT NULL
);


--
-- Name: WEEKLY_PAY; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."WEEKLY_PAY" (
    invoice_number text NOT NULL,
    invoice_date date NOT NULL,
    period_start date NOT NULL,
    period_end date NOT NULL,
    operator_id text NOT NULL,
    tour text NOT NULL,
    delivered_qty integer DEFAULT 0 NOT NULL,
    collected_qty integer DEFAULT 0 NOT NULL,
    sacks_qty integer DEFAULT 0 NOT NULL,
    packets_qty integer DEFAULT 0 NOT NULL,
    total_qty integer DEFAULT 0 NOT NULL,
    yodel_weekly_amount numeric DEFAULT 0 NOT NULL,
    tenant_id uuid DEFAULT public.get_my_tenant_id() NOT NULL
);


--
-- Name: activity_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.activity_logs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid,
    user_email text,
    action_type text NOT NULL,
    resource_type text,
    resource_id uuid,
    action_details jsonb,
    ip_address text,
    user_agent text,
    created_at timestamp with time zone DEFAULT now(),
    tenant_id uuid DEFAULT public.get_my_tenant_id() NOT NULL,
    CONSTRAINT activity_logs_action_type_check CHECK ((action_type = ANY (ARRAY['login'::text, 'logout'::text, 'user_role_assigned'::text, 'user_role_removed'::text, 'route_created'::text, 'route_updated'::text, 'route_deleted'::text, 'driver_created'::text, 'driver_updated'::text, 'driver_activated'::text, 'driver_deactivated'::text, 'onboarding_submitted'::text, 'onboarding_session_created'::text, 'onboarding_session_updated'::text])))
);


--
-- Name: driver_profiles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.driver_profiles (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    email text NOT NULL,
    active boolean DEFAULT true,
    status text DEFAULT 'active'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    license_number text,
    contact_phone text,
    address text,
    emergency_contact_name text,
    emergency_contact_phone text,
    onboarded_at timestamp with time zone,
    onboarded_by uuid,
    user_id uuid,
    license_expiry date,
    updated_at timestamp with time zone DEFAULT now(),
    operator_id text,
    first_name text,
    surname text,
    address_line_1 text,
    address_line_2 text,
    address_line_3 text,
    postcode text,
    national_insurance text,
    tenant_id uuid DEFAULT public.get_my_tenant_id() NOT NULL,
    passport_number text,
    passport_expiry date,
    dvla_code text,
    dbs_check boolean DEFAULT false,
    driver_availability text,
    license_picture text,
    passport_upload text,
    photo_upload text,
    CONSTRAINT driver_profiles_contact_phone_format_chk CHECK (((contact_phone IS NULL) OR (contact_phone = ''::text) OR (regexp_replace(contact_phone, '[^0-9+]'::text, ''::text, 'g'::text) ~ '^(0[1-9][0-9]{8,9}|\+44[1-9][0-9]{8,9})$'::text))),
    CONSTRAINT driver_profiles_dvla_code_format_chk CHECK (((dvla_code IS NULL) OR (dvla_code = ''::text) OR (upper(regexp_replace(dvla_code, '\s+'::text, ''::text, 'g'::text)) ~ '^[A-Z0-9]{8}$'::text))),
    CONSTRAINT driver_profiles_email_format_chk CHECK (((email IS NULL) OR (email = ''::text) OR (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'::text))),
    CONSTRAINT driver_profiles_emergency_contact_phone_format_chk CHECK (((emergency_contact_phone IS NULL) OR (emergency_contact_phone = ''::text) OR (regexp_replace(emergency_contact_phone, '[^0-9+]'::text, ''::text, 'g'::text) ~ '^(0[1-9][0-9]{8,9}|\+44[1-9][0-9]{8,9})$'::text))),
    CONSTRAINT driver_profiles_license_number_format_chk CHECK (((license_number IS NULL) OR (license_number = ''::text) OR (upper(regexp_replace(license_number, '\s+'::text, ''::text, 'g'::text)) ~ '^[A-Z9]{5}[0-9]{6}[A-Z0-9]{5}$'::text))),
    CONSTRAINT driver_profiles_ni_number_format_chk CHECK (((national_insurance IS NULL) OR (national_insurance = ''::text) OR (upper(regexp_replace(national_insurance, '\s+'::text, ''::text, 'g'::text)) ~ '^(?!BG|GB|NK|KN|TN|NT|ZZ)[ABCEGHJ-PRSTW-Z]{2}[0-9]{6}[A-D]$'::text))),
    CONSTRAINT driver_profiles_passport_number_format_chk CHECK (((passport_number IS NULL) OR (passport_number = ''::text) OR (regexp_replace(passport_number, '\s+'::text, ''::text, 'g'::text) ~ '^[0-9]{9}$'::text))),
    CONSTRAINT driver_profiles_postcode_format_chk CHECK (((postcode IS NULL) OR (postcode = ''::text) OR (upper(regexp_replace(postcode, '\s+'::text, ''::text, 'g'::text)) ~ '^[A-Z]{1,2}[0-9][0-9A-Z]?[0-9][A-Z]{2}$'::text))),
    CONSTRAINT driver_profiles_status_chk CHECK ((status = ANY (ARRAY['active'::text, 'inactive'::text, 'deleted'::text])))
);


--
-- Name: TABLE driver_profiles; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.driver_profiles IS 'Driver profiles - single source of truth for all driver data including personal info and driver-specific fields.';


--
-- Name: COLUMN driver_profiles.license_expiry; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.driver_profiles.license_expiry IS 'Driver license expiry date';


--
-- Name: COLUMN driver_profiles.updated_at; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.driver_profiles.updated_at IS 'Timestamp when the driver record was last updated';


--
-- Name: COLUMN driver_profiles.operator_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.driver_profiles.operator_id IS 'Operator ID (e.g., DB6249) linked to invoices';


--
-- Name: COLUMN driver_profiles.first_name; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.driver_profiles.first_name IS 'Driver first name';


--
-- Name: COLUMN driver_profiles.surname; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.driver_profiles.surname IS 'Driver surname';


--
-- Name: COLUMN driver_profiles.address_line_1; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.driver_profiles.address_line_1 IS 'First line of address';


--
-- Name: COLUMN driver_profiles.address_line_2; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.driver_profiles.address_line_2 IS 'Second line of address (optional)';


--
-- Name: COLUMN driver_profiles.address_line_3; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.driver_profiles.address_line_3 IS 'Third line of address (optional)';


--
-- Name: COLUMN driver_profiles.postcode; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.driver_profiles.postcode IS 'Postal/ZIP code';


--
-- Name: COLUMN driver_profiles.national_insurance; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.driver_profiles.national_insurance IS 'UK National Insurance Number';


--
-- Name: COLUMN driver_profiles.license_picture; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.driver_profiles.license_picture IS 'Storage path in driver-documents bucket';


--
-- Name: COLUMN driver_profiles.passport_upload; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.driver_profiles.passport_upload IS 'Storage path in driver-documents bucket';


--
-- Name: COLUMN driver_profiles.photo_upload; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.driver_profiles.photo_upload IS 'Storage path in driver-documents bucket';


--
-- Name: driver_rates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.driver_rates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    operator_id text NOT NULL,
    rate_id text NOT NULL,
    rate numeric(10,2) NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    driver_id uuid,
    effective_date date DEFAULT CURRENT_DATE,
    tenant_id uuid DEFAULT public.get_my_tenant_id() NOT NULL
);


--
-- Name: TABLE driver_rates; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.driver_rates IS 'Driver rates linking operators to rate IDs';


--
-- Name: COLUMN driver_rates.operator_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.driver_rates.operator_id IS 'Legacy field - operator ID from invoice (can be null)';


--
-- Name: COLUMN driver_rates.driver_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.driver_rates.driver_id IS 'Reference to driver record (UUID)';


--
-- Name: COLUMN driver_rates.effective_date; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.driver_rates.effective_date IS 'Date when this rate becomes effective';


--
-- Name: driver_training_progress; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.driver_training_progress (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    driver_id uuid NOT NULL,
    training_item_id uuid NOT NULL,
    completed boolean DEFAULT false,
    completed_at timestamp with time zone,
    notes text,
    tenant_id uuid DEFAULT public.get_my_tenant_id() NOT NULL
);


--
-- Name: incident_comments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.incident_comments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    incident_id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    user_id uuid,
    commenter_role text DEFAULT 'admin'::text NOT NULL,
    comment text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: incidents; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.incidents (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    driver_id uuid NOT NULL,
    description text NOT NULL,
    photo_url text,
    created_at timestamp with time zone DEFAULT now(),
    tenant_id uuid DEFAULT public.get_my_tenant_id() NOT NULL,
    status text DEFAULT 'submitted'::text NOT NULL,
    reviewed_by uuid,
    reviewed_at timestamp with time zone,
    resolved_at timestamp with time zone,
    CONSTRAINT incidents_status_check CHECK ((status = ANY (ARRAY['submitted'::text, 'acknowledged'::text, 'resolved'::text])))
);


--
-- Name: COLUMN incidents.status; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.incidents.status IS 'Incident workflow status: submitted, acknowledged, resolved';


--
-- Name: internal_expenses; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.internal_expenses (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    category text NOT NULL,
    amount numeric(10,2) DEFAULT 0 NOT NULL,
    description text DEFAULT ''::text NOT NULL,
    reclaimable_vat boolean DEFAULT false NOT NULL,
    vat_amount numeric(10,2) DEFAULT 0 NOT NULL,
    date date DEFAULT CURRENT_DATE NOT NULL,
    receipt_url text,
    status text DEFAULT 'Submitted'::text NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    tenant_id uuid DEFAULT public.get_my_tenant_id() NOT NULL
);


--
-- Name: TABLE internal_expenses; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.internal_expenses IS 'Internal business expenses for VAT tracking and reclaim';


--
-- Name: invoices; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.invoices (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    invoice_number text NOT NULL,
    invoice_date date NOT NULL,
    period_start date NOT NULL,
    period_end date NOT NULL,
    supplier_id text,
    provider text,
    pdf_url text,
    uploaded_by uuid,
    uploaded_at timestamp with time zone DEFAULT now(),
    net_total numeric(10,2),
    vat numeric(10,2),
    gross_total numeric(10,2),
    created_at timestamp with time zone DEFAULT now(),
    tenant_id uuid DEFAULT public.get_my_tenant_id() NOT NULL
);


--
-- Name: TABLE invoices; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.invoices IS 'Uploaded invoices from providers';


--
-- Name: notification_settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.notification_settings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    email_notifications boolean DEFAULT true,
    push_notifications boolean DEFAULT true,
    route_change_alerts boolean DEFAULT true,
    incident_alerts boolean DEFAULT true,
    admin_alerts boolean DEFAULT true,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    tenant_id uuid DEFAULT public.get_my_tenant_id() NOT NULL
);


--
-- Name: notifications; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.notifications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    sender_id uuid NOT NULL,
    recipient_id uuid NOT NULL,
    title text NOT NULL,
    body text NOT NULL,
    kind text DEFAULT 'message'::text,
    meta jsonb,
    read_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    tenant_id uuid DEFAULT public.get_my_tenant_id() NOT NULL,
    CONSTRAINT notifications_kind_check CHECK ((kind = ANY (ARRAY['message'::text, 'alert'::text, 'system'::text, 'message'::text])))
);


--
-- Name: onboarding_sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.onboarding_sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    vehicle_ownership_type text NOT NULL,
    full_name text,
    contact_phone text,
    address text,
    emergency_contact_name text,
    emergency_contact_phone text,
    license_number text,
    license_expiry date,
    preferred_vehicle_type text,
    lease_start_date date,
    license_document_url text,
    proof_of_address_url text,
    right_to_work_url text,
    current_step integer DEFAULT 1,
    completed boolean DEFAULT false,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    completed_at timestamp with time zone,
    status text DEFAULT 'in_progress'::text NOT NULL,
    reviewed_by uuid,
    reviewed_at timestamp with time zone,
    email text,
    first_name text,
    surname text,
    address_line_1 text,
    address_line_2 text,
    address_line_3 text,
    post_code text,
    drivers_license_number text,
    license_expiry_date date,
    license_picture text,
    national_insurance_number text,
    passport_upload text,
    passport_number text,
    passport_expiry_date date,
    vehicle_type text,
    vehicle_mileage integer,
    leased_vehicle_type1 text,
    leased_vehicle_type2 text,
    leased_vehicle_type3 text,
    photo_upload text,
    dvla_code text,
    dbs_check boolean DEFAULT false,
    driver_availability text,
    vehicle_registration_number text,
    tenant_id uuid DEFAULT public.get_my_tenant_id(),
    rejection_comment text,
    CONSTRAINT onboarding_sessions_contact_phone_format_chk CHECK (((contact_phone IS NULL) OR (contact_phone = ''::text) OR (regexp_replace(contact_phone, '[^0-9+]'::text, ''::text, 'g'::text) ~ '^(0[1-9][0-9]{8,9}|\+44[1-9][0-9]{8,9})$'::text))),
    CONSTRAINT onboarding_sessions_drivers_license_format_chk CHECK (((drivers_license_number IS NULL) OR (drivers_license_number = ''::text) OR (upper(regexp_replace(drivers_license_number, '\s+'::text, ''::text, 'g'::text)) ~ '^[A-Z9]{5}[0-9]{6}[A-Z0-9]{5}$'::text))),
    CONSTRAINT onboarding_sessions_dvla_code_format_chk CHECK (((dvla_code IS NULL) OR (dvla_code = ''::text) OR (upper(regexp_replace(dvla_code, '\s+'::text, ''::text, 'g'::text)) ~ '^[A-Z0-9]{8}$'::text))),
    CONSTRAINT onboarding_sessions_email_format_chk CHECK (((email IS NULL) OR (email = ''::text) OR (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'::text))),
    CONSTRAINT onboarding_sessions_emergency_contact_phone_format_chk CHECK (((emergency_contact_phone IS NULL) OR (emergency_contact_phone = ''::text) OR (regexp_replace(emergency_contact_phone, '[^0-9+]'::text, ''::text, 'g'::text) ~ '^(0[1-9][0-9]{8,9}|\+44[1-9][0-9]{8,9})$'::text))),
    CONSTRAINT onboarding_sessions_ni_number_format_chk CHECK (((national_insurance_number IS NULL) OR (national_insurance_number = ''::text) OR (upper(regexp_replace(national_insurance_number, '\s+'::text, ''::text, 'g'::text)) ~ '^(?!BG|GB|NK|KN|TN|NT|ZZ)[ABCEGHJ-PRSTW-Z]{2}[0-9]{6}[A-D]$'::text))),
    CONSTRAINT onboarding_sessions_passport_number_format_chk CHECK (((passport_number IS NULL) OR (passport_number = ''::text) OR (regexp_replace(passport_number, '\s+'::text, ''::text, 'g'::text) ~ '^[0-9]{9}$'::text))),
    CONSTRAINT onboarding_sessions_post_code_format_chk CHECK (((post_code IS NULL) OR (post_code = ''::text) OR (upper(regexp_replace(post_code, '\s+'::text, ''::text, 'g'::text)) ~ '^[A-Z]{1,2}[0-9][0-9A-Z]?[0-9][A-Z]{2}$'::text))),
    CONSTRAINT onboarding_sessions_status_check CHECK ((status = ANY (ARRAY['in_progress'::text, 'submitted'::text, 'accepted'::text, 'rejected'::text, 're-submit'::text]))),
    CONSTRAINT onboarding_sessions_vehicle_ownership_type_check CHECK ((vehicle_ownership_type = ANY (ARRAY['own'::text, 'lease'::text])))
);


--
-- Name: COLUMN onboarding_sessions.status; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.onboarding_sessions.status IS 'Status of the onboarding application: in_progress, submitted, accepted, rejected, re-submit';


--
-- Name: COLUMN onboarding_sessions.first_name; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.onboarding_sessions.first_name IS 'First name of the applicant';


--
-- Name: COLUMN onboarding_sessions.surname; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.onboarding_sessions.surname IS 'Surname of the applicant';


--
-- Name: COLUMN onboarding_sessions.drivers_license_number; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.onboarding_sessions.drivers_license_number IS 'Driver license number';


--
-- Name: COLUMN onboarding_sessions.national_insurance_number; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.onboarding_sessions.national_insurance_number IS 'UK National Insurance Number';


--
-- Name: COLUMN onboarding_sessions.vehicle_type; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.onboarding_sessions.vehicle_type IS 'Vehicle type: Custom, Long wheel base, or Extra long wheel base';


--
-- Name: COLUMN onboarding_sessions.driver_availability; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.onboarding_sessions.driver_availability IS 'Driver availability: Full Time, Part Time, or Flexi (Same Day)';


--
-- Name: COLUMN onboarding_sessions.rejection_comment; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.onboarding_sessions.rejection_comment IS 'Admin-provided rejection reason shown to applicant for correction and resubmission.';


--
-- Name: payslips; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payslips (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    driver_id uuid NOT NULL,
    invoice_number text NOT NULL,
    invoice_date date NOT NULL,
    period_start date NOT NULL,
    period_end date NOT NULL,
    operator_id text NOT NULL,
    gross_pay numeric(10,2) DEFAULT 0 NOT NULL,
    deductions numeric(10,2) DEFAULT 0 NOT NULL,
    net_pay numeric(10,2) DEFAULT 0 NOT NULL,
    pdf_url text,
    generated_by uuid,
    generated_at timestamp with time zone DEFAULT now(),
    created_at timestamp with time zone DEFAULT now(),
    tenant_id uuid DEFAULT public.get_my_tenant_id() NOT NULL
);


--
-- Name: TABLE payslips; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.payslips IS 'Generated payslips for drivers';


--
-- Name: staff_profiles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff_profiles (
    user_id uuid NOT NULL,
    first_name text,
    surname text,
    full_name text,
    email text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    contact_phone text,
    address text,
    emergency_contact_name text,
    emergency_contact_phone text,
    address_line_1 text,
    address_line_2 text,
    address_line_3 text,
    postcode text,
    tenant_id uuid DEFAULT public.get_my_tenant_id() NOT NULL,
    CONSTRAINT staff_profiles_contact_phone_format_chk CHECK (((contact_phone IS NULL) OR (contact_phone = ''::text) OR (regexp_replace(contact_phone, '[^0-9+]'::text, ''::text, 'g'::text) ~ '^(0[1-9][0-9]{8,9}|\+44[1-9][0-9]{8,9})$'::text))),
    CONSTRAINT staff_profiles_email_format_chk CHECK (((email IS NULL) OR (email = ''::text) OR (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'::text))),
    CONSTRAINT staff_profiles_emergency_contact_phone_format_chk CHECK (((emergency_contact_phone IS NULL) OR (emergency_contact_phone = ''::text) OR (regexp_replace(emergency_contact_phone, '[^0-9+]'::text, ''::text, 'g'::text) ~ '^(0[1-9][0-9]{8,9}|\+44[1-9][0-9]{8,9})$'::text))),
    CONSTRAINT staff_profiles_postcode_format_chk CHECK (((postcode IS NULL) OR (postcode = ''::text) OR (upper(regexp_replace(postcode, '\s+'::text, ''::text, 'g'::text)) ~ '^[A-Z]{1,2}[0-9][0-9A-Z]?[0-9][A-Z]{2}$'::text)))
);


--
-- Name: TABLE staff_profiles; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.staff_profiles IS 'Staff profiles (Admin, HR, Finance users only). Drivers use driver_profiles table.';


--
-- Name: COLUMN staff_profiles.address_line_1; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.staff_profiles.address_line_1 IS 'First line of address';


--
-- Name: COLUMN staff_profiles.address_line_2; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.staff_profiles.address_line_2 IS 'Second line of address (optional)';


--
-- Name: COLUMN staff_profiles.address_line_3; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.staff_profiles.address_line_3 IS 'Third line of address (optional)';


--
-- Name: COLUMN staff_profiles.postcode; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.staff_profiles.postcode IS 'Postal/ZIP code';


--
-- Name: user_roles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_roles (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    role public.app_role NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    tenant_id uuid DEFAULT public.get_my_tenant_id()
);


--
-- Name: role_profiles; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.role_profiles AS
 SELECT ur.user_id,
    ur.role,
    ur.tenant_id,
    sp.first_name,
    sp.surname,
    sp.full_name,
    sp.email,
    sp.contact_phone
   FROM (public.user_roles ur
     JOIN public.staff_profiles sp ON (((sp.user_id = ur.user_id) AND (sp.tenant_id = ur.tenant_id))))
  WHERE ((ur.role = ANY (ARRAY['admin'::public.app_role, 'hr'::public.app_role, 'finance'::public.app_role])) AND public.caller_tenant_is_active())
UNION ALL
 SELECT ur.user_id,
    ur.role,
    ur.tenant_id,
    dp.first_name,
    dp.surname,
    dp.name AS full_name,
    dp.email,
    dp.contact_phone
   FROM (public.user_roles ur
     JOIN public.driver_profiles dp ON (((dp.user_id = ur.user_id) AND (dp.tenant_id = ur.tenant_id))))
  WHERE ((ur.role = 'driver'::public.app_role) AND public.caller_tenant_is_active());


--
-- Name: roles_list; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.roles_list AS
 SELECT (unnest(enum_range(NULL::public.app_role)))::text AS role;


--
-- Name: tenants; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tenants (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    company_name text NOT NULL,
    trading_name text,
    company_number text,
    vat_registration_number text,
    primary_email text NOT NULL,
    primary_phone text,
    website text,
    address_line_1 text,
    address_line_2 text,
    address_line_3 text,
    address_line_4 text,
    city text,
    county text,
    postcode text,
    country text DEFAULT 'United Kingdom'::text,
    logo_url text,
    status text DEFAULT 'active'::text NOT NULL,
    access_status text DEFAULT 'active'::text NOT NULL,
    subscription_plan text DEFAULT 'standard'::text,
    max_users integer DEFAULT 50,
    stripe_customer_id text,
    stripe_subscription_id text,
    subscription_status text,
    subscription_current_period_end timestamp with time zone,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    created_by uuid,
    CONSTRAINT tenants_status_check CHECK ((status = ANY (ARRAY['active'::text, 'suspended'::text, 'onboarding'::text, 'cancelled'::text]))),
    CONSTRAINT tenants_access_status_check CHECK ((access_status = ANY (ARRAY['active'::text, 'disabled'::text])))
);

COMMENT ON COLUMN public.tenants.access_status IS 'Whether this company can use the app: active (default) or disabled. Disabled blocks login and tenant data access. Separate from status (active, suspended, onboarding, cancelled).';


--
-- Name: tour_rates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tour_rates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid DEFAULT public.get_my_tenant_id() NOT NULL,
    tour_id text NOT NULL,
    rate numeric(10,2) NOT NULL,
    effective_date date DEFAULT CURRENT_DATE NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    created_by uuid
);


--
-- Name: training_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.training_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    title text NOT NULL,
    description text,
    item_order integer DEFAULT 0 NOT NULL,
    required boolean DEFAULT true,
    created_at timestamp with time zone DEFAULT now(),
    tenant_id uuid DEFAULT public.get_my_tenant_id() NOT NULL
);


--
-- Name: ADJUSTMENT_DETAIL ADJUSTMENT_DETAIL_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ADJUSTMENT_DETAIL"
    ADD CONSTRAINT "ADJUSTMENT_DETAIL_pkey" PRIMARY KEY (id);


--
-- Name: ADJUSTMENT_SUMMARY ADJUSTMENT_SUMMARY_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ADJUSTMENT_SUMMARY"
    ADD CONSTRAINT "ADJUSTMENT_SUMMARY_pkey" PRIMARY KEY (invoice_number);


--
-- Name: DAILY_PAY_QTY DAILY_PAY_QTY_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DAILY_PAY_QTY"
    ADD CONSTRAINT "DAILY_PAY_QTY_pkey" PRIMARY KEY (invoice_number, working_day, operator_id, tour);


--
-- Name: DAILY_PAY_SUMMARY DAILY_PAY_SUMMARY_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DAILY_PAY_SUMMARY"
    ADD CONSTRAINT "DAILY_PAY_SUMMARY_pkey" PRIMARY KEY (invoice_number, working_day, operator_id, tour, service_group);


--
-- Name: WEEKLY_PAY WEEKLY_PAY_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."WEEKLY_PAY"
    ADD CONSTRAINT "WEEKLY_PAY_pkey" PRIMARY KEY (invoice_number, operator_id, tour);


--
-- Name: activity_logs activity_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.activity_logs
    ADD CONSTRAINT activity_logs_pkey PRIMARY KEY (id);


--
-- Name: driver_rates driver_rates_driver_rate_effective_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.driver_rates
    ADD CONSTRAINT driver_rates_driver_rate_effective_unique UNIQUE (driver_id, rate_id, effective_date);


--
-- Name: driver_rates driver_rates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.driver_rates
    ADD CONSTRAINT driver_rates_pkey PRIMARY KEY (id);


--
-- Name: driver_training_progress driver_training_progress_driver_id_training_item_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.driver_training_progress
    ADD CONSTRAINT driver_training_progress_driver_id_training_item_id_key UNIQUE (driver_id, training_item_id);


--
-- Name: driver_training_progress driver_training_progress_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.driver_training_progress
    ADD CONSTRAINT driver_training_progress_pkey PRIMARY KEY (id);


--
-- Name: driver_profiles drivers_email_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.driver_profiles
    ADD CONSTRAINT drivers_email_key UNIQUE (email);


--
-- Name: driver_profiles drivers_operator_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.driver_profiles
    ADD CONSTRAINT drivers_operator_id_key UNIQUE (operator_id);


--
-- Name: driver_profiles drivers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.driver_profiles
    ADD CONSTRAINT drivers_pkey PRIMARY KEY (id);


--
-- Name: driver_profiles drivers_user_id_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.driver_profiles
    ADD CONSTRAINT drivers_user_id_unique UNIQUE (user_id);


--
-- Name: incident_comments incident_comments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.incident_comments
    ADD CONSTRAINT incident_comments_pkey PRIMARY KEY (id);


--
-- Name: incidents incidents_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.incidents
    ADD CONSTRAINT incidents_pkey PRIMARY KEY (id);


--
-- Name: internal_expenses internal_expenses_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.internal_expenses
    ADD CONSTRAINT internal_expenses_pkey PRIMARY KEY (id);


--
-- Name: invoices invoices_invoice_number_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoices
    ADD CONSTRAINT invoices_invoice_number_key UNIQUE (invoice_number);


--
-- Name: invoices invoices_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoices
    ADD CONSTRAINT invoices_pkey PRIMARY KEY (id);


--
-- Name: notification_settings notification_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_settings
    ADD CONSTRAINT notification_settings_pkey PRIMARY KEY (id);


--
-- Name: notification_settings notification_settings_user_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_settings
    ADD CONSTRAINT notification_settings_user_id_key UNIQUE (user_id);


--
-- Name: notifications notifications_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_pkey PRIMARY KEY (id);


--
-- Name: onboarding_sessions onboarding_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.onboarding_sessions
    ADD CONSTRAINT onboarding_sessions_pkey PRIMARY KEY (id);


--
-- Name: payslips payslips_driver_id_invoice_number_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payslips
    ADD CONSTRAINT payslips_driver_id_invoice_number_key UNIQUE (driver_id, invoice_number);


--
-- Name: payslips payslips_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payslips
    ADD CONSTRAINT payslips_pkey PRIMARY KEY (id);


--
-- Name: staff_profiles profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_profiles
    ADD CONSTRAINT profiles_pkey PRIMARY KEY (user_id);


--
-- Name: tenants tenants_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tenants
    ADD CONSTRAINT tenants_pkey PRIMARY KEY (id);


--
-- Name: tour_rates tour_rates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tour_rates
    ADD CONSTRAINT tour_rates_pkey PRIMARY KEY (id);


--
-- Name: tour_rates tour_rates_tenant_tour_effective_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tour_rates
    ADD CONSTRAINT tour_rates_tenant_tour_effective_unique UNIQUE (tenant_id, tour_id, effective_date);


--
-- Name: training_items training_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.training_items
    ADD CONSTRAINT training_items_pkey PRIMARY KEY (id);


--
-- Name: user_roles user_roles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_roles
    ADD CONSTRAINT user_roles_pkey PRIMARY KEY (id);


--
-- Name: user_roles user_roles_user_id_role_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_roles
    ADD CONSTRAINT user_roles_user_id_role_key UNIQUE (user_id, role);


--
-- Name: adjustment_detail_idempotency_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX adjustment_detail_idempotency_idx ON public."ADJUSTMENT_DETAIL" USING btree (invoice_number, adjustment_date, COALESCE(operator_id, ''::text), COALESCE(tour, ''::text), COALESCE(parcel_id, ''::text), adjustment_type, adjustment_amount);


--
-- Name: drivers_operator_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX drivers_operator_id_idx ON public.driver_profiles USING btree (operator_id);


--
-- Name: drivers_user_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX drivers_user_id_idx ON public.driver_profiles USING btree (user_id);


--
-- Name: idx_activity_logs_action_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_activity_logs_action_type ON public.activity_logs USING btree (action_type);


--
-- Name: idx_activity_logs_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_activity_logs_created_at ON public.activity_logs USING btree (created_at DESC);


--
-- Name: idx_activity_logs_resource; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_activity_logs_resource ON public.activity_logs USING btree (resource_type, resource_id);


--
-- Name: idx_activity_logs_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_activity_logs_tenant ON public.activity_logs USING btree (tenant_id);


--
-- Name: idx_activity_logs_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_activity_logs_user_id ON public.activity_logs USING btree (user_id);


--
-- Name: idx_adj_detail_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_adj_detail_tenant ON public."ADJUSTMENT_DETAIL" USING btree (tenant_id);


--
-- Name: idx_adj_summary_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_adj_summary_tenant ON public."ADJUSTMENT_SUMMARY" USING btree (tenant_id);


--
-- Name: idx_daily_pay_qty_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_daily_pay_qty_tenant ON public."DAILY_PAY_QTY" USING btree (tenant_id);


--
-- Name: idx_daily_pay_summary_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_daily_pay_summary_tenant ON public."DAILY_PAY_SUMMARY" USING btree (tenant_id);


--
-- Name: idx_driver_profiles_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_driver_profiles_tenant ON public.driver_profiles USING btree (tenant_id);


--
-- Name: idx_driver_profiles_tenant_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_driver_profiles_tenant_status ON public.driver_profiles USING btree (tenant_id, status);


--
-- Name: idx_driver_rates_driver_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_driver_rates_driver_id ON public.driver_rates USING btree (driver_id);


--
-- Name: idx_driver_rates_effective_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_driver_rates_effective_date ON public.driver_rates USING btree (effective_date);


--
-- Name: idx_driver_rates_operator; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_driver_rates_operator ON public.driver_rates USING btree (operator_id);


--
-- Name: idx_driver_rates_rate_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_driver_rates_rate_id ON public.driver_rates USING btree (rate_id);


--
-- Name: idx_driver_rates_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_driver_rates_tenant ON public.driver_rates USING btree (tenant_id);


--
-- Name: idx_driver_training_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_driver_training_tenant ON public.driver_training_progress USING btree (tenant_id);


--
-- Name: idx_incident_comments_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_incident_comments_created_at ON public.incident_comments USING btree (created_at DESC);


--
-- Name: idx_incident_comments_incident_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_incident_comments_incident_id ON public.incident_comments USING btree (incident_id);


--
-- Name: idx_incident_comments_tenant_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_incident_comments_tenant_id ON public.incident_comments USING btree (tenant_id);


--
-- Name: idx_incidents_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_incidents_tenant ON public.incidents USING btree (tenant_id);


--
-- Name: idx_internal_expenses_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_internal_expenses_date ON public.internal_expenses USING btree (date);


--
-- Name: idx_internal_expenses_reclaimable; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_internal_expenses_reclaimable ON public.internal_expenses USING btree (reclaimable_vat);


--
-- Name: idx_internal_expenses_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_internal_expenses_status ON public.internal_expenses USING btree (status);


--
-- Name: idx_internal_expenses_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_internal_expenses_tenant ON public.internal_expenses USING btree (tenant_id);


--
-- Name: idx_invoices_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_invoices_date ON public.invoices USING btree (invoice_date);


--
-- Name: idx_invoices_number; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_invoices_number ON public.invoices USING btree (invoice_number);


--
-- Name: idx_invoices_period; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_invoices_period ON public.invoices USING btree (period_start, period_end);


--
-- Name: idx_invoices_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_invoices_tenant ON public.invoices USING btree (tenant_id);


--
-- Name: idx_notif_settings_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_notif_settings_tenant ON public.notification_settings USING btree (tenant_id);


--
-- Name: idx_notifications_recipient_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_notifications_recipient_id ON public.notifications USING btree (recipient_id);


--
-- Name: idx_notifications_recipient_unread; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_notifications_recipient_unread ON public.notifications USING btree (recipient_id, read_at) WHERE (read_at IS NULL);


--
-- Name: idx_notifications_sender_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_notifications_sender_id ON public.notifications USING btree (sender_id);


--
-- Name: idx_notifications_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_notifications_tenant ON public.notifications USING btree (tenant_id);


--
-- Name: idx_onboarding_sessions_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_onboarding_sessions_status ON public.onboarding_sessions USING btree (status);


--
-- Name: idx_onboarding_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_onboarding_tenant ON public.onboarding_sessions USING btree (tenant_id);


--
-- Name: idx_payslips_driver; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_payslips_driver ON public.payslips USING btree (driver_id);


--
-- Name: idx_payslips_invoice; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_payslips_invoice ON public.payslips USING btree (invoice_number);


--
-- Name: idx_payslips_period; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_payslips_period ON public.payslips USING btree (period_start, period_end);


--
-- Name: idx_payslips_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_payslips_tenant ON public.payslips USING btree (tenant_id);


--
-- Name: idx_staff_profiles_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_staff_profiles_tenant ON public.staff_profiles USING btree (tenant_id);


--
-- Name: idx_tour_rates_tenant_effective; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_tour_rates_tenant_effective ON public.tour_rates USING btree (tenant_id, effective_date);


--
-- Name: idx_tour_rates_tenant_tour; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_tour_rates_tenant_tour ON public.tour_rates USING btree (tenant_id, tour_id);


--
-- Name: idx_training_items_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_training_items_tenant ON public.training_items USING btree (tenant_id);


--
-- Name: idx_user_roles_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_user_roles_tenant ON public.user_roles USING btree (tenant_id);


--
-- Name: idx_weekly_pay_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_weekly_pay_tenant ON public."WEEKLY_PAY" USING btree (tenant_id);


--
-- Name: profiles_email_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX profiles_email_idx ON public.staff_profiles USING btree (lower(email));


--
-- Name: driver_profiles driver_audit_trigger; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER driver_audit_trigger AFTER INSERT OR UPDATE ON public.driver_profiles FOR EACH ROW EXECUTE FUNCTION public.log_driver_changes();


--
-- Name: driver_profiles driver_role_check; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER driver_role_check BEFORE INSERT OR UPDATE ON public.driver_profiles FOR EACH ROW EXECUTE FUNCTION public.enforce_driver_role();


--
-- Name: user_roles ensure_staff_profile_trigger; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER ensure_staff_profile_trigger AFTER INSERT ON public.user_roles FOR EACH ROW EXECUTE FUNCTION public.ensure_staff_profile_exists();


--
-- Name: onboarding_sessions onboarding_role_check; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER onboarding_role_check BEFORE INSERT OR UPDATE ON public.onboarding_sessions FOR EACH ROW EXECUTE FUNCTION public.enforce_onboarding_role();


--
-- Name: driver_profiles sync_driver_address_trigger; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER sync_driver_address_trigger BEFORE INSERT OR UPDATE OF address_line_1, address_line_2, address_line_3, postcode ON public.driver_profiles FOR EACH ROW EXECUTE FUNCTION public.sync_driver_address();


--
-- Name: driver_profiles sync_driver_profile_status_trigger; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER sync_driver_profile_status_trigger BEFORE INSERT OR UPDATE ON public.driver_profiles FOR EACH ROW EXECUTE FUNCTION public.sync_driver_profile_status();


--
-- Name: driver_profiles update_drivers_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER update_drivers_updated_at BEFORE UPDATE ON public.driver_profiles FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();


--
-- Name: notification_settings update_notification_settings_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER update_notification_settings_updated_at BEFORE UPDATE ON public.notification_settings FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();


--
-- Name: onboarding_sessions update_onboarding_sessions_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER update_onboarding_sessions_updated_at BEFORE UPDATE ON public.onboarding_sessions FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();


--
-- Name: ADJUSTMENT_DETAIL ADJUSTMENT_DETAIL_invoice_number_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ADJUSTMENT_DETAIL"
    ADD CONSTRAINT "ADJUSTMENT_DETAIL_invoice_number_fkey" FOREIGN KEY (invoice_number) REFERENCES public.invoices(invoice_number) ON DELETE CASCADE;


--
-- Name: ADJUSTMENT_DETAIL ADJUSTMENT_DETAIL_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ADJUSTMENT_DETAIL"
    ADD CONSTRAINT "ADJUSTMENT_DETAIL_tenant_id_fkey" FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: ADJUSTMENT_SUMMARY ADJUSTMENT_SUMMARY_invoice_number_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ADJUSTMENT_SUMMARY"
    ADD CONSTRAINT "ADJUSTMENT_SUMMARY_invoice_number_fkey" FOREIGN KEY (invoice_number) REFERENCES public.invoices(invoice_number) ON DELETE CASCADE;


--
-- Name: ADJUSTMENT_SUMMARY ADJUSTMENT_SUMMARY_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ADJUSTMENT_SUMMARY"
    ADD CONSTRAINT "ADJUSTMENT_SUMMARY_tenant_id_fkey" FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: DAILY_PAY_QTY DAILY_PAY_QTY_invoice_number_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DAILY_PAY_QTY"
    ADD CONSTRAINT "DAILY_PAY_QTY_invoice_number_fkey" FOREIGN KEY (invoice_number) REFERENCES public.invoices(invoice_number) ON DELETE CASCADE;


--
-- Name: DAILY_PAY_QTY DAILY_PAY_QTY_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DAILY_PAY_QTY"
    ADD CONSTRAINT "DAILY_PAY_QTY_tenant_id_fkey" FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: DAILY_PAY_SUMMARY DAILY_PAY_SUMMARY_invoice_number_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DAILY_PAY_SUMMARY"
    ADD CONSTRAINT "DAILY_PAY_SUMMARY_invoice_number_fkey" FOREIGN KEY (invoice_number) REFERENCES public.invoices(invoice_number) ON DELETE CASCADE;


--
-- Name: DAILY_PAY_SUMMARY DAILY_PAY_SUMMARY_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DAILY_PAY_SUMMARY"
    ADD CONSTRAINT "DAILY_PAY_SUMMARY_tenant_id_fkey" FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: WEEKLY_PAY WEEKLY_PAY_invoice_number_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."WEEKLY_PAY"
    ADD CONSTRAINT "WEEKLY_PAY_invoice_number_fkey" FOREIGN KEY (invoice_number) REFERENCES public.invoices(invoice_number) ON DELETE CASCADE;


--
-- Name: WEEKLY_PAY WEEKLY_PAY_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."WEEKLY_PAY"
    ADD CONSTRAINT "WEEKLY_PAY_tenant_id_fkey" FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: activity_logs activity_logs_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.activity_logs
    ADD CONSTRAINT activity_logs_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: activity_logs activity_logs_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.activity_logs
    ADD CONSTRAINT activity_logs_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE SET NULL;


--
-- Name: driver_profiles driver_profiles_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.driver_profiles
    ADD CONSTRAINT driver_profiles_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: driver_rates driver_rates_driver_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.driver_rates
    ADD CONSTRAINT driver_rates_driver_id_fkey FOREIGN KEY (driver_id) REFERENCES public.driver_profiles(id) ON DELETE CASCADE;


--
-- Name: driver_rates driver_rates_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.driver_rates
    ADD CONSTRAINT driver_rates_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: driver_training_progress driver_training_progress_driver_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.driver_training_progress
    ADD CONSTRAINT driver_training_progress_driver_id_fkey FOREIGN KEY (driver_id) REFERENCES public.driver_profiles(id) ON DELETE CASCADE;


--
-- Name: driver_training_progress driver_training_progress_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.driver_training_progress
    ADD CONSTRAINT driver_training_progress_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: driver_training_progress driver_training_progress_training_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.driver_training_progress
    ADD CONSTRAINT driver_training_progress_training_item_id_fkey FOREIGN KEY (training_item_id) REFERENCES public.training_items(id) ON DELETE CASCADE;


--
-- Name: driver_profiles drivers_onboarded_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.driver_profiles
    ADD CONSTRAINT drivers_onboarded_by_fkey FOREIGN KEY (onboarded_by) REFERENCES auth.users(id);


--
-- Name: driver_profiles drivers_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.driver_profiles
    ADD CONSTRAINT drivers_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: incident_comments incident_comments_incident_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.incident_comments
    ADD CONSTRAINT incident_comments_incident_id_fkey FOREIGN KEY (incident_id) REFERENCES public.incidents(id) ON DELETE CASCADE;


--
-- Name: incident_comments incident_comments_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.incident_comments
    ADD CONSTRAINT incident_comments_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: incident_comments incident_comments_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.incident_comments
    ADD CONSTRAINT incident_comments_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id);


--
-- Name: incidents incidents_driver_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.incidents
    ADD CONSTRAINT incidents_driver_id_fkey FOREIGN KEY (driver_id) REFERENCES public.driver_profiles(id) ON DELETE CASCADE;


--
-- Name: incidents incidents_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.incidents
    ADD CONSTRAINT incidents_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES auth.users(id);


--
-- Name: incidents incidents_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.incidents
    ADD CONSTRAINT incidents_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: internal_expenses internal_expenses_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.internal_expenses
    ADD CONSTRAINT internal_expenses_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id);


--
-- Name: internal_expenses internal_expenses_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.internal_expenses
    ADD CONSTRAINT internal_expenses_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: invoices invoices_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoices
    ADD CONSTRAINT invoices_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: invoices invoices_uploaded_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoices
    ADD CONSTRAINT invoices_uploaded_by_fkey FOREIGN KEY (uploaded_by) REFERENCES auth.users(id);


--
-- Name: notification_settings notification_settings_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_settings
    ADD CONSTRAINT notification_settings_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: notifications notifications_recipient_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_recipient_id_fkey FOREIGN KEY (recipient_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: notifications notifications_sender_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_sender_id_fkey FOREIGN KEY (sender_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: notifications notifications_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: onboarding_sessions onboarding_sessions_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.onboarding_sessions
    ADD CONSTRAINT onboarding_sessions_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES auth.users(id);


--
-- Name: onboarding_sessions onboarding_sessions_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.onboarding_sessions
    ADD CONSTRAINT onboarding_sessions_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: onboarding_sessions onboarding_sessions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.onboarding_sessions
    ADD CONSTRAINT onboarding_sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: payslips payslips_driver_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payslips
    ADD CONSTRAINT payslips_driver_id_fkey FOREIGN KEY (driver_id) REFERENCES public.driver_profiles(id) ON DELETE CASCADE;


--
-- Name: payslips payslips_generated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payslips
    ADD CONSTRAINT payslips_generated_by_fkey FOREIGN KEY (generated_by) REFERENCES auth.users(id);


--
-- Name: payslips payslips_invoice_number_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payslips
    ADD CONSTRAINT payslips_invoice_number_fkey FOREIGN KEY (invoice_number) REFERENCES public.invoices(invoice_number) ON DELETE CASCADE;


--
-- Name: payslips payslips_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payslips
    ADD CONSTRAINT payslips_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: staff_profiles profiles_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_profiles
    ADD CONSTRAINT profiles_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: staff_profiles staff_profiles_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_profiles
    ADD CONSTRAINT staff_profiles_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: tenants tenants_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tenants
    ADD CONSTRAINT tenants_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id);


--
-- Name: tour_rates tour_rates_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tour_rates
    ADD CONSTRAINT tour_rates_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id);


--
-- Name: tour_rates tour_rates_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tour_rates
    ADD CONSTRAINT tour_rates_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: training_items training_items_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.training_items
    ADD CONSTRAINT training_items_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: user_roles user_roles_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_roles
    ADD CONSTRAINT user_roles_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: user_roles user_roles_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_roles
    ADD CONSTRAINT user_roles_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: ADJUSTMENT_DETAIL; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public."ADJUSTMENT_DETAIL" ENABLE ROW LEVEL SECURITY;

--
-- Name: ADJUSTMENT_SUMMARY; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public."ADJUSTMENT_SUMMARY" ENABLE ROW LEVEL SECURITY;

--
-- Name: DAILY_PAY_QTY; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public."DAILY_PAY_QTY" ENABLE ROW LEVEL SECURITY;

--
-- Name: DAILY_PAY_SUMMARY; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public."DAILY_PAY_SUMMARY" ENABLE ROW LEVEL SECURITY;

--
-- Name: WEEKLY_PAY; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public."WEEKLY_PAY" ENABLE ROW LEVEL SECURITY;

--
-- Name: activity_logs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.activity_logs ENABLE ROW LEVEL SECURITY;

--
-- Name: activity_logs activity_logs_admin_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY activity_logs_admin_read ON public.activity_logs FOR SELECT USING ((public.is_master_admin() OR public.has_role_in_tenant(ARRAY['admin'::public.app_role], tenant_id)));


--
-- Name: activity_logs activity_logs_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY activity_logs_insert ON public.activity_logs FOR INSERT WITH CHECK ((public.is_master_admin() OR (tenant_id = public.get_my_tenant_id())));


--
-- Name: ADJUSTMENT_DETAIL adj_detail_admin_finance; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY adj_detail_admin_finance ON public."ADJUSTMENT_DETAIL" USING ((public.is_master_admin() OR public.has_role_in_tenant(ARRAY['admin'::public.app_role, 'finance'::public.app_role], tenant_id)));


--
-- Name: ADJUSTMENT_DETAIL adj_detail_driver_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY adj_detail_driver_read ON public."ADJUSTMENT_DETAIL" FOR SELECT USING ((public.is_master_admin() OR ((tenant_id = public.get_my_tenant_id()) AND (EXISTS ( SELECT 1
   FROM public.driver_profiles d
  WHERE ((d.user_id = auth.uid()) AND (d.operator_id = "ADJUSTMENT_DETAIL".operator_id)))))));


--
-- Name: ADJUSTMENT_SUMMARY adj_summary_admin_finance; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY adj_summary_admin_finance ON public."ADJUSTMENT_SUMMARY" USING ((public.is_master_admin() OR public.has_role_in_tenant(ARRAY['admin'::public.app_role, 'finance'::public.app_role], tenant_id)));


--
-- Name: DAILY_PAY_QTY daily_pay_qty_admin_finance; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY daily_pay_qty_admin_finance ON public."DAILY_PAY_QTY" USING ((public.is_master_admin() OR public.has_role_in_tenant(ARRAY['admin'::public.app_role, 'finance'::public.app_role], tenant_id)));


--
-- Name: DAILY_PAY_SUMMARY daily_pay_summary_admin_finance; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY daily_pay_summary_admin_finance ON public."DAILY_PAY_SUMMARY" USING ((public.is_master_admin() OR public.has_role_in_tenant(ARRAY['admin'::public.app_role, 'finance'::public.app_role], tenant_id)));


--
-- Name: DAILY_PAY_SUMMARY daily_pay_summary_driver_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY daily_pay_summary_driver_read ON public."DAILY_PAY_SUMMARY" FOR SELECT USING ((public.is_master_admin() OR ((tenant_id = public.get_my_tenant_id()) AND (EXISTS ( SELECT 1
   FROM public.driver_profiles d
  WHERE ((d.user_id = auth.uid()) AND (d.operator_id = "DAILY_PAY_SUMMARY".operator_id)))))));


--
-- Name: driver_profiles dp_admin_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY dp_admin_insert ON public.driver_profiles FOR INSERT WITH CHECK ((public.is_master_admin() OR ((tenant_id = public.get_my_tenant_id()) AND public.has_any_role(ARRAY['admin'::public.app_role, 'hr'::public.app_role]))));


--
-- Name: driver_profiles dp_admin_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY dp_admin_read ON public.driver_profiles FOR SELECT USING ((public.is_master_admin() OR ((tenant_id = public.get_my_tenant_id()) AND public.has_any_role(ARRAY['admin'::public.app_role]))));


--
-- Name: driver_profiles dp_admin_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY dp_admin_update ON public.driver_profiles FOR UPDATE USING (((status <> 'deleted'::text) AND (public.is_master_admin() OR ((tenant_id = public.get_my_tenant_id()) AND public.has_any_role(ARRAY['admin'::public.app_role]))))) WITH CHECK (((status <> 'deleted'::text) AND (public.is_master_admin() OR ((tenant_id = public.get_my_tenant_id()) AND public.has_any_role(ARRAY['admin'::public.app_role])))));


--
-- Name: driver_profiles dp_finance_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY dp_finance_read ON public.driver_profiles FOR SELECT USING ((public.is_master_admin() OR ((tenant_id = public.get_my_tenant_id()) AND public.has_any_role(ARRAY['finance'::public.app_role]))));


--
-- Name: driver_profiles dp_hr_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY dp_hr_read ON public.driver_profiles FOR SELECT USING ((public.is_master_admin() OR ((tenant_id = public.get_my_tenant_id()) AND public.has_any_role(ARRAY['hr'::public.app_role]))));


--
-- Name: driver_profiles dp_hr_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY dp_hr_update ON public.driver_profiles FOR UPDATE USING (((status <> 'deleted'::text) AND (public.is_master_admin() OR ((tenant_id = public.get_my_tenant_id()) AND public.has_any_role(ARRAY['hr'::public.app_role]))))) WITH CHECK (((status <> 'deleted'::text) AND (public.is_master_admin() OR ((tenant_id = public.get_my_tenant_id()) AND public.has_any_role(ARRAY['hr'::public.app_role])))));


--
-- Name: driver_profiles dp_self_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY dp_self_read ON public.driver_profiles FOR SELECT USING ((public.is_master_admin() OR ((tenant_id = public.get_my_tenant_id()) AND (user_id = auth.uid()))));


--
-- Name: driver_profiles dp_self_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY dp_self_update ON public.driver_profiles FOR UPDATE USING (((status <> 'deleted'::text) AND (public.is_master_admin() OR ((tenant_id = public.get_my_tenant_id()) AND (user_id = auth.uid()))))) WITH CHECK (((status <> 'deleted'::text) AND (public.is_master_admin() OR ((tenant_id = public.get_my_tenant_id()) AND (user_id = auth.uid())))));


--
-- Name: driver_profiles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.driver_profiles ENABLE ROW LEVEL SECURITY;

--
-- Name: driver_rates; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.driver_rates ENABLE ROW LEVEL SECURITY;

--
-- Name: driver_rates driver_rates_admin_finance; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY driver_rates_admin_finance ON public.driver_rates USING ((public.is_master_admin() OR public.has_role_in_tenant(ARRAY['admin'::public.app_role, 'finance'::public.app_role], tenant_id)));


--
-- Name: driver_rates driver_rates_driver_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY driver_rates_driver_read ON public.driver_rates FOR SELECT USING ((public.is_master_admin() OR ((tenant_id = public.get_my_tenant_id()) AND (driver_id = ( SELECT driver_profiles.id
   FROM public.driver_profiles
  WHERE (driver_profiles.user_id = auth.uid()))))));


--
-- Name: driver_training_progress; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.driver_training_progress ENABLE ROW LEVEL SECURITY;

--
-- Name: incident_comments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.incident_comments ENABLE ROW LEVEL SECURITY;

--
-- Name: incident_comments incident_comments_admin_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY incident_comments_admin_insert ON public.incident_comments FOR INSERT WITH CHECK ((public.is_master_admin() OR public.has_role_in_tenant(ARRAY['admin'::public.app_role], tenant_id)));


--
-- Name: incident_comments incident_comments_admin_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY incident_comments_admin_read ON public.incident_comments FOR SELECT USING ((public.is_master_admin() OR public.has_role_in_tenant(ARRAY['admin'::public.app_role], tenant_id)));


--
-- Name: incident_comments incident_comments_driver_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY incident_comments_driver_read ON public.incident_comments FOR SELECT USING ((public.is_master_admin() OR ((tenant_id = public.get_my_tenant_id()) AND (EXISTS ( SELECT 1
   FROM (public.incidents i
     JOIN public.driver_profiles dp ON ((dp.id = i.driver_id)))
  WHERE ((i.id = incident_comments.incident_id) AND (dp.user_id = auth.uid())))))));


--
-- Name: incidents; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.incidents ENABLE ROW LEVEL SECURITY;

--
-- Name: incidents incidents_admin_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY incidents_admin_read ON public.incidents FOR SELECT USING ((public.is_master_admin() OR public.has_role_in_tenant(ARRAY['admin'::public.app_role], tenant_id)));


--
-- Name: incidents incidents_admin_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY incidents_admin_update ON public.incidents FOR UPDATE USING ((public.is_master_admin() OR public.has_role_in_tenant(ARRAY['admin'::public.app_role], tenant_id))) WITH CHECK ((public.is_master_admin() OR public.has_role_in_tenant(ARRAY['admin'::public.app_role], tenant_id)));


--
-- Name: incidents incidents_driver_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY incidents_driver_insert ON public.incidents FOR INSERT WITH CHECK ((public.is_master_admin() OR ((tenant_id = public.get_my_tenant_id()) AND (driver_id IN ( SELECT driver_profiles.id
   FROM public.driver_profiles
  WHERE (driver_profiles.user_id = auth.uid()))))));


--
-- Name: incidents incidents_driver_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY incidents_driver_read ON public.incidents FOR SELECT USING ((public.is_master_admin() OR ((tenant_id = public.get_my_tenant_id()) AND (driver_id IN ( SELECT driver_profiles.id
   FROM public.driver_profiles
  WHERE (driver_profiles.user_id = auth.uid()))))));


--
-- Name: internal_expenses; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.internal_expenses ENABLE ROW LEVEL SECURITY;

--
-- Name: internal_expenses internal_expenses_admin_finance; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY internal_expenses_admin_finance ON public.internal_expenses USING ((public.is_master_admin() OR public.has_role_in_tenant(ARRAY['admin'::public.app_role, 'finance'::public.app_role], tenant_id)));


--
-- Name: invoices; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.invoices ENABLE ROW LEVEL SECURITY;

--
-- Name: invoices invoices_admin_finance; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY invoices_admin_finance ON public.invoices USING ((public.is_master_admin() OR public.has_role_in_tenant(ARRAY['admin'::public.app_role, 'finance'::public.app_role], tenant_id)));


--
-- Name: notifications notif_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY notif_delete ON public.notifications FOR DELETE USING ((public.is_master_admin() OR ((tenant_id = public.get_my_tenant_id()) AND (recipient_id = auth.uid()))));


--
-- Name: notifications notif_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY notif_insert ON public.notifications FOR INSERT WITH CHECK ((public.is_master_admin() OR ((tenant_id = public.get_my_tenant_id()) AND (sender_id = auth.uid()))));


--
-- Name: notifications notif_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY notif_read ON public.notifications FOR SELECT USING ((public.is_master_admin() OR ((tenant_id = public.get_my_tenant_id()) AND ((recipient_id = auth.uid()) OR (sender_id = auth.uid())))));


--
-- Name: notification_settings notif_settings_self; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY notif_settings_self ON public.notification_settings USING ((public.is_master_admin() OR ((tenant_id = public.get_my_tenant_id()) AND (user_id = auth.uid())))) WITH CHECK ((public.is_master_admin() OR ((tenant_id = public.get_my_tenant_id()) AND (user_id = auth.uid()))));


--
-- Name: notifications notif_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY notif_update ON public.notifications FOR UPDATE USING ((public.is_master_admin() OR ((tenant_id = public.get_my_tenant_id()) AND (recipient_id = auth.uid()))));


--
-- Name: notification_settings; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.notification_settings ENABLE ROW LEVEL SECURITY;

--
-- Name: notifications; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

--
-- Name: onboarding_sessions onboarding_admin_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY onboarding_admin_read ON public.onboarding_sessions FOR SELECT USING ((public.is_master_admin() OR public.has_role_in_tenant(ARRAY['admin'::public.app_role, 'hr'::public.app_role], COALESCE(tenant_id, public.get_my_tenant_id())) OR ((tenant_id IS NULL) AND public.has_any_role(ARRAY['admin'::public.app_role, 'hr'::public.app_role]))));


--
-- Name: onboarding_sessions onboarding_admin_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY onboarding_admin_update ON public.onboarding_sessions FOR UPDATE USING ((public.is_master_admin() OR public.has_role_in_tenant(ARRAY['admin'::public.app_role, 'hr'::public.app_role], COALESCE(tenant_id, public.get_my_tenant_id())) OR ((tenant_id IS NULL) AND public.has_any_role(ARRAY['admin'::public.app_role, 'hr'::public.app_role]))));


--
-- Name: onboarding_sessions onboarding_self_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY onboarding_self_insert ON public.onboarding_sessions FOR INSERT WITH CHECK (((user_id = auth.uid()) OR public.is_master_admin()));


--
-- Name: onboarding_sessions onboarding_self_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY onboarding_self_read ON public.onboarding_sessions FOR SELECT USING ((user_id = auth.uid()));


--
-- Name: onboarding_sessions onboarding_self_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY onboarding_self_update ON public.onboarding_sessions FOR UPDATE USING ((user_id = auth.uid()));


--
-- Name: onboarding_sessions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.onboarding_sessions ENABLE ROW LEVEL SECURITY;

--
-- Name: payslips; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.payslips ENABLE ROW LEVEL SECURITY;

--
-- Name: payslips payslips_admin_finance; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY payslips_admin_finance ON public.payslips USING ((public.is_master_admin() OR public.has_role_in_tenant(ARRAY['admin'::public.app_role, 'finance'::public.app_role], tenant_id)));


--
-- Name: payslips payslips_driver_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY payslips_driver_read ON public.payslips FOR SELECT USING ((public.is_master_admin() OR ((tenant_id = public.get_my_tenant_id()) AND (driver_id IN ( SELECT driver_profiles.id
   FROM public.driver_profiles
  WHERE (driver_profiles.user_id = auth.uid()))))));


--
-- Name: staff_profiles sp_admin_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY sp_admin_insert ON public.staff_profiles FOR INSERT WITH CHECK ((public.is_master_admin() OR ((tenant_id = public.get_my_tenant_id()) AND public.has_any_role(ARRAY['admin'::public.app_role]))));


--
-- Name: staff_profiles sp_admin_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY sp_admin_read ON public.staff_profiles FOR SELECT USING ((public.is_master_admin() OR ((tenant_id = public.get_my_tenant_id()) AND public.has_any_role(ARRAY['admin'::public.app_role]))));


--
-- Name: staff_profiles sp_admin_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY sp_admin_update ON public.staff_profiles FOR UPDATE USING ((public.is_master_admin() OR ((tenant_id = public.get_my_tenant_id()) AND public.has_any_role(ARRAY['admin'::public.app_role])))) WITH CHECK ((public.is_master_admin() OR ((tenant_id = public.get_my_tenant_id()) AND public.has_any_role(ARRAY['admin'::public.app_role]))));


--
-- Name: staff_profiles sp_driver_read_for_messaging; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY sp_driver_read_for_messaging ON public.staff_profiles FOR SELECT USING ((public.is_master_admin() OR ((tenant_id = public.get_my_tenant_id()) AND public.has_any_role(ARRAY['driver'::public.app_role]) AND public.has_role(user_id, 'admin'::text))));


--
-- Name: staff_profiles sp_hr_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY sp_hr_insert ON public.staff_profiles FOR INSERT WITH CHECK ((public.is_master_admin() OR ((tenant_id = public.get_my_tenant_id()) AND public.has_any_role(ARRAY['hr'::public.app_role]))));


--
-- Name: staff_profiles sp_hr_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY sp_hr_read ON public.staff_profiles FOR SELECT USING ((public.is_master_admin() OR ((tenant_id = public.get_my_tenant_id()) AND public.has_any_role(ARRAY['hr'::public.app_role]))));


--
-- Name: staff_profiles sp_hr_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY sp_hr_update ON public.staff_profiles FOR UPDATE USING ((public.is_master_admin() OR ((tenant_id = public.get_my_tenant_id()) AND public.has_any_role(ARRAY['hr'::public.app_role])))) WITH CHECK ((public.is_master_admin() OR ((tenant_id = public.get_my_tenant_id()) AND public.has_any_role(ARRAY['hr'::public.app_role]))));


--
-- Name: staff_profiles sp_self_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY sp_self_read ON public.staff_profiles FOR SELECT USING ((public.is_master_admin() OR ((tenant_id = public.get_my_tenant_id()) AND (user_id = auth.uid()))));


--
-- Name: staff_profiles sp_self_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY sp_self_update ON public.staff_profiles FOR UPDATE USING ((public.is_master_admin() OR ((tenant_id = public.get_my_tenant_id()) AND (user_id = auth.uid())))) WITH CHECK ((public.is_master_admin() OR ((tenant_id = public.get_my_tenant_id()) AND (user_id = auth.uid()))));


--
-- Name: staff_profiles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.staff_profiles ENABLE ROW LEVEL SECURITY;

--
-- Name: tenants; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.tenants ENABLE ROW LEVEL SECURITY;

--
-- Name: tenants tenants_authenticated_active_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenants_authenticated_active_read ON public.tenants FOR SELECT TO authenticated USING (((status = 'active'::text) AND (access_status = 'active'::text)));


--
-- Name: tenants tenants_master_all; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenants_master_all ON public.tenants USING ((EXISTS ( SELECT 1
   FROM public.user_roles
  WHERE ((user_roles.user_id = auth.uid()) AND (user_roles.role = 'master_admin'::public.app_role))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.user_roles
  WHERE ((user_roles.user_id = auth.uid()) AND (user_roles.role = 'master_admin'::public.app_role)))));


--
-- Name: tenants tenants_own_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenants_own_read ON public.tenants FOR SELECT USING ((id = public.get_my_tenant_id()));


--
-- Name: tenants tenants_own_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenants_own_update ON public.tenants FOR UPDATE USING (((id = public.get_my_tenant_id()) AND public.has_role_in_tenant(ARRAY['admin'::public.app_role], id)));


--
-- Name: tour_rates; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.tour_rates ENABLE ROW LEVEL SECURITY;

--
-- Name: tour_rates tour_rates_admin_finance; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tour_rates_admin_finance ON public.tour_rates USING ((public.is_master_admin() OR public.has_role_in_tenant(ARRAY['admin'::public.app_role, 'finance'::public.app_role], tenant_id))) WITH CHECK ((public.is_master_admin() OR public.has_role_in_tenant(ARRAY['admin'::public.app_role, 'finance'::public.app_role], tenant_id)));


--
-- Name: tour_rates tour_rates_driver_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tour_rates_driver_read ON public.tour_rates FOR SELECT USING ((public.is_master_admin() OR (tenant_id = public.get_my_tenant_id())));


--
-- Name: training_items; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.training_items ENABLE ROW LEVEL SECURITY;

--
-- Name: training_items training_items_admin; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY training_items_admin ON public.training_items USING ((public.is_master_admin() OR public.has_role_in_tenant(ARRAY['admin'::public.app_role], tenant_id)));


--
-- Name: training_items training_items_tenant_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY training_items_tenant_read ON public.training_items FOR SELECT USING ((public.is_master_admin() OR (tenant_id = public.get_my_tenant_id())));


--
-- Name: driver_training_progress training_progress_admin; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY training_progress_admin ON public.driver_training_progress USING ((public.is_master_admin() OR public.has_role_in_tenant(ARRAY['admin'::public.app_role], tenant_id)));


--
-- Name: driver_training_progress training_progress_driver_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY training_progress_driver_read ON public.driver_training_progress FOR SELECT USING ((public.is_master_admin() OR ((tenant_id = public.get_my_tenant_id()) AND (driver_id IN ( SELECT driver_profiles.id
   FROM public.driver_profiles
  WHERE (driver_profiles.user_id = auth.uid()))))));


--
-- Name: user_roles ur_self_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY ur_self_read ON public.user_roles FOR SELECT USING ((public.is_master_admin() OR (user_id = auth.uid())));


--
-- Name: user_roles ur_tenant_admin_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY ur_tenant_admin_delete ON public.user_roles FOR DELETE USING ((public.is_master_admin() OR public.has_role_in_tenant(ARRAY['admin'::public.app_role], tenant_id)));


--
-- Name: user_roles ur_tenant_admin_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY ur_tenant_admin_insert ON public.user_roles FOR INSERT WITH CHECK ((public.is_master_admin() OR public.has_role_in_tenant(ARRAY['admin'::public.app_role], tenant_id)));


--
-- Name: user_roles ur_tenant_admin_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY ur_tenant_admin_read ON public.user_roles FOR SELECT USING ((public.is_master_admin() OR public.has_role_in_tenant(ARRAY['admin'::public.app_role, 'hr'::public.app_role], tenant_id)));


--
-- Name: user_roles ur_tenant_admin_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY ur_tenant_admin_update ON public.user_roles FOR UPDATE USING ((public.is_master_admin() OR public.has_role_in_tenant(ARRAY['admin'::public.app_role], tenant_id)));


--
-- Name: user_roles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;

--
-- Name: WEEKLY_PAY weekly_pay_admin_finance; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY weekly_pay_admin_finance ON public."WEEKLY_PAY" USING ((public.is_master_admin() OR public.has_role_in_tenant(ARRAY['admin'::public.app_role, 'finance'::public.app_role], tenant_id)));


--
-- Name: WEEKLY_PAY weekly_pay_driver_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY weekly_pay_driver_read ON public."WEEKLY_PAY" FOR SELECT USING ((public.is_master_admin() OR ((tenant_id = public.get_my_tenant_id()) AND (EXISTS ( SELECT 1
   FROM public.driver_profiles d
  WHERE ((d.user_id = auth.uid()) AND (d.operator_id = "WEEKLY_PAY".operator_id)))))));


--
-- Disabled companies cannot read or write tenant data.
-- Master admins stay allowed via caller_tenant_is_active().
--

DO $policy$
DECLARE
  rel regclass;
BEGIN
  FOREACH rel IN ARRAY ARRAY[
    'public."ADJUSTMENT_DETAIL"'::regclass,
    'public."ADJUSTMENT_SUMMARY"'::regclass,
    'public."DAILY_PAY_QTY"'::regclass,
    'public."DAILY_PAY_SUMMARY"'::regclass,
    'public."WEEKLY_PAY"'::regclass,
    'public.activity_logs'::regclass,
    'public.driver_profiles'::regclass,
    'public.driver_rates'::regclass,
    'public.driver_training_progress'::regclass,
    'public.incident_comments'::regclass,
    'public.incidents'::regclass,
    'public.internal_expenses'::regclass,
    'public.invoices'::regclass,
    'public.notification_settings'::regclass,
    'public.notifications'::regclass,
    'public.onboarding_sessions'::regclass,
    'public.payslips'::regclass,
    'public.staff_profiles'::regclass,
    'public.tenants'::regclass,
    'public.tour_rates'::regclass,
    'public.training_items'::regclass,
    'public.user_roles'::regclass
  ]
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS tenant_access_active ON %s', rel);
    EXECUTE format(
      'CREATE POLICY tenant_access_active ON %s AS RESTRICTIVE FOR ALL TO authenticated USING ((SELECT public.caller_tenant_is_active())) WITH CHECK ((SELECT public.caller_tenant_is_active()))',
      rel
    );
  END LOOP;
END
$policy$;


--
-- PostgreSQL database dump complete
--

-- \unrestrict hBLTMsgB62sbcccF9uXTsEXb31AJUORyvDVAo51006sdITdygMThtkRddpbbMlt

-- Server-side stash for the temporary admin password collected at paid signup.
-- Keyed by the Stripe Checkout session id. The stripe-webhook function reads
-- this with the service role after checkout.session.completed, creates the
-- admin user, then deletes the row.
--
-- Admin linking uses the existing user_roles and staff_profiles tables.
-- tenants.stripe_customer_id stays nullable so free-plan companies are unchanged.

create table public.checkout_signup_passwords (
  checkout_session_id text primary key,
  password text not null,
  created_at timestamptz not null default now(),
  constraint checkout_signup_passwords_password_len_chk check (char_length(password) >= 8)
);

comment on table public.checkout_signup_passwords is
  'Temporary paid-signup passwords. Service role only. Do not expose to the Data API.';

alter table public.checkout_signup_passwords enable row level security;
alter table public.checkout_signup_passwords force row level security;

revoke all on table public.checkout_signup_passwords from public;
revoke all on table public.checkout_signup_passwords from anon;
revoke all on table public.checkout_signup_passwords from authenticated;

grant select, insert, update, delete on table public.checkout_signup_passwords to service_role;

-- END 01_schema.sql

-- ============================================================================
-- BEGIN 02_seed.sql
-- ============================================================================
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

UPDATE public.driver_profiles
SET status = 'deleted', active = false
WHERE status <> 'deleted'
  AND (
    email ~* '^deleted[0-9]+@dsp\.com$'
    OR email ~* '^deleted-[a-f0-9]+@anonymized\.invalid$'
    OR lower(coalesce(name, '')) = 'deleted user deleted user'
    OR lower(coalesce(first_name, '')) = 'deleted user'
  );

UPDATE public.driver_profiles
SET status = 'inactive'
WHERE status <> 'deleted'
  AND active = false;

UPDATE public.driver_profiles
SET status = 'active', active = true
WHERE status <> 'deleted'
  AND (active IS TRUE OR active IS NULL);

-- No-op so pasting this file into the Supabase SQL editor is not an empty query.
SELECT '02_seed: no tenants seeded'::text AS note;

-- END 02_seed.sql

-- ============================================================================
-- BEGIN 03_storage.sql
-- ============================================================================
-- Storage buckets and object policies.
-- Run after supabase/1 - setup/01_schema.sql. The helpers
-- is_master_admin(), has_any_role(), check_user_role(), and auth.uid()
-- must already exist. This file does not read seed data, so it can run
-- before or after supabase/1 - setup/02_seed.sql.
--
-- It creates two empty buckets and policies on storage.objects.
-- It does not insert files, sample objects, or secrets.
-- Account scripts live in supabase/2 - users and are not part of this file.
--
-- Re-running is safe: bucket rows are upserted, and each policy is
-- dropped and created again. No storage.objects rows are written.
--
-- service_role uploads (upload-hr-driver-document, create-driver-account)
-- bypass these policies. Browser uploads and createSignedUrl do not.

-- ---------------------------------------------------------------------------
-- Row level security on storage.objects
--
-- Hosted Supabase already enables RLS here. Enable it only when the table
-- exists and RLS is off. A missing privilege is reported and skipped.
-- ---------------------------------------------------------------------------

DO $$
BEGIN
  IF to_regclass('storage.objects') IS NULL THEN
    RAISE NOTICE 'storage.objects is not present; skipped enabling RLS';
    RETURN;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'storage'
      AND c.relname = 'objects'
      AND c.relrowsecurity
  ) THEN
    RAISE NOTICE 'storage.objects already has RLS enabled';
    RETURN;
  END IF;

  BEGIN
    EXECUTE 'ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY';
  EXCEPTION
    WHEN insufficient_privilege THEN
      RAISE NOTICE 'Could not enable RLS on storage.objects: %', SQLERRM;
  END;
END
$$;

-- ---------------------------------------------------------------------------
-- Bucket: driver-documents (private)
--
-- Licenses, passports, and photos. The app reads them with
-- createSignedUrl, so the bucket stays private (public = false).
-- Paths used by the app:
--   {auth.uid()}/...                          OnboardingFormOwn
--   {driver_profiles.id}/...                  profile copies and admin
--                                             replacements (signed on
--                                             ProfileScreen)
--   {caller id}/draft-...                     HR edge function, service role
-- ---------------------------------------------------------------------------

INSERT INTO storage.buckets (id, name, public)
VALUES ('driver-documents', 'driver-documents', false)
ON CONFLICT (id) DO UPDATE
SET
  name = EXCLUDED.name,
  public = EXCLUDED.public;

-- master_admin: select, insert, update, delete

DROP POLICY IF EXISTS driver_documents_master_admin_select ON storage.objects;
CREATE POLICY driver_documents_master_admin_select
ON storage.objects
FOR SELECT
TO authenticated
USING (
  bucket_id = 'driver-documents'
  AND (SELECT public.is_master_admin())
);

DROP POLICY IF EXISTS driver_documents_master_admin_insert ON storage.objects;
CREATE POLICY driver_documents_master_admin_insert
ON storage.objects
FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'driver-documents'
  AND (SELECT public.is_master_admin())
);

DROP POLICY IF EXISTS driver_documents_master_admin_update ON storage.objects;
CREATE POLICY driver_documents_master_admin_update
ON storage.objects
FOR UPDATE
TO authenticated
USING (
  bucket_id = 'driver-documents'
  AND (SELECT public.is_master_admin())
)
WITH CHECK (
  bucket_id = 'driver-documents'
  AND (SELECT public.is_master_admin())
);

DROP POLICY IF EXISTS driver_documents_master_admin_delete ON storage.objects;
CREATE POLICY driver_documents_master_admin_delete
ON storage.objects
FOR DELETE
TO authenticated
USING (
  bucket_id = 'driver-documents'
  AND (SELECT public.is_master_admin())
);

-- tenant admin and hr: select, insert, update (DriverManagement,
-- OnboardingApplications). Upsert needs select as well as insert/update.

DROP POLICY IF EXISTS driver_documents_admin_hr_select ON storage.objects;
CREATE POLICY driver_documents_admin_hr_select
ON storage.objects
FOR SELECT
TO authenticated
USING (
  bucket_id = 'driver-documents'
  AND (SELECT public.has_any_role(ARRAY['admin'::public.app_role, 'hr'::public.app_role]))
);

DROP POLICY IF EXISTS driver_documents_admin_hr_insert ON storage.objects;
CREATE POLICY driver_documents_admin_hr_insert
ON storage.objects
FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'driver-documents'
  AND (SELECT public.has_any_role(ARRAY['admin'::public.app_role, 'hr'::public.app_role]))
);

DROP POLICY IF EXISTS driver_documents_admin_hr_update ON storage.objects;
CREATE POLICY driver_documents_admin_hr_update
ON storage.objects
FOR UPDATE
TO authenticated
USING (
  bucket_id = 'driver-documents'
  AND (SELECT public.has_any_role(ARRAY['admin'::public.app_role, 'hr'::public.app_role]))
)
WITH CHECK (
  bucket_id = 'driver-documents'
  AND (SELECT public.has_any_role(ARRAY['admin'::public.app_role, 'hr'::public.app_role]))
);

-- driver and onboarding: own prefix only.
-- Applicants upload before they have the driver role, and that role row
-- has no tenant_id, so has_any_role() does not match them.
-- check_user_role('onboarding') covers OnboardingFormOwn.
-- Drivers keep the same prefix after approval.
-- ProfileScreen also signs files copied under driver_profiles.id;
-- that extra select is limited to the caller's own profile id.

DROP POLICY IF EXISTS driver_documents_driver_select ON storage.objects;
CREATE POLICY driver_documents_driver_select
ON storage.objects
FOR SELECT
TO authenticated
USING (
  bucket_id = 'driver-documents'
  AND (
    (
      (
        (SELECT public.has_any_role(ARRAY['driver'::public.app_role]))
        OR (SELECT public.check_user_role('onboarding'::public.app_role))
      )
      AND (
        (storage.foldername(name))[1] = (SELECT auth.uid())::text
        OR (
          (storage.foldername(name))[1] = 'onboarding-documents'
          AND (storage.foldername(name))[2] = (SELECT auth.uid())::text
        )
      )
    )
    OR (
      (SELECT public.has_any_role(ARRAY['driver'::public.app_role]))
      AND (storage.foldername(name))[1] IN (
        SELECT dp.id::text
        FROM public.driver_profiles dp
        WHERE dp.user_id = (SELECT auth.uid())
      )
    )
  )
);

DROP POLICY IF EXISTS driver_documents_driver_insert ON storage.objects;
CREATE POLICY driver_documents_driver_insert
ON storage.objects
FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'driver-documents'
  AND (
    (SELECT public.has_any_role(ARRAY['driver'::public.app_role]))
    OR (SELECT public.check_user_role('onboarding'::public.app_role))
  )
  AND (
    (storage.foldername(name))[1] = (SELECT auth.uid())::text
    OR (
      (storage.foldername(name))[1] = 'onboarding-documents'
      AND (storage.foldername(name))[2] = (SELECT auth.uid())::text
    )
  )
);

DROP POLICY IF EXISTS driver_documents_driver_update ON storage.objects;
CREATE POLICY driver_documents_driver_update
ON storage.objects
FOR UPDATE
TO authenticated
USING (
  bucket_id = 'driver-documents'
  AND (
    (SELECT public.has_any_role(ARRAY['driver'::public.app_role]))
    OR (SELECT public.check_user_role('onboarding'::public.app_role))
  )
  AND (
    (storage.foldername(name))[1] = (SELECT auth.uid())::text
    OR (
      (storage.foldername(name))[1] = 'onboarding-documents'
      AND (storage.foldername(name))[2] = (SELECT auth.uid())::text
    )
  )
)
WITH CHECK (
  bucket_id = 'driver-documents'
  AND (
    (SELECT public.has_any_role(ARRAY['driver'::public.app_role]))
    OR (SELECT public.check_user_role('onboarding'::public.app_role))
  )
  AND (
    (storage.foldername(name))[1] = (SELECT auth.uid())::text
    OR (
      (storage.foldername(name))[1] = 'onboarding-documents'
      AND (storage.foldername(name))[2] = (SELECT auth.uid())::text
    )
  )
);

-- ---------------------------------------------------------------------------
-- Bucket: delivery-files (public read)
--
-- Invoices, expense receipts, and incident photos.
-- FinanceInvoiceUpload and FinanceExpenses call getPublicUrl. That helper
-- only builds a URL. A private bucket returns 403 for that URL unless a
-- policy allows anon select. This bucket is public = true so those reads
-- succeed. Public does not allow writes. Insert, update, and delete stay
-- on authenticated policies below. No anon write policy is created.
--
-- Paths used by the app:
--   invoices/{invoiceNumber}.ext          FinanceInvoiceUpload (upsert)
--   expenses/{user id}/{timestamp}.ext    FinanceExpenses (upsert)
--   {user id}/{timestamp}.ext             IncidentForm
-- ---------------------------------------------------------------------------

INSERT INTO storage.buckets (id, name, public)
VALUES ('delivery-files', 'delivery-files', true)
ON CONFLICT (id) DO UPDATE
SET
  name = EXCLUDED.name,
  public = EXCLUDED.public;

-- master_admin: full access

DROP POLICY IF EXISTS delivery_files_master_admin_select ON storage.objects;
CREATE POLICY delivery_files_master_admin_select
ON storage.objects
FOR SELECT
TO authenticated
USING (
  bucket_id = 'delivery-files'
  AND (SELECT public.is_master_admin())
);

DROP POLICY IF EXISTS delivery_files_master_admin_insert ON storage.objects;
CREATE POLICY delivery_files_master_admin_insert
ON storage.objects
FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'delivery-files'
  AND (SELECT public.is_master_admin())
);

DROP POLICY IF EXISTS delivery_files_master_admin_update ON storage.objects;
CREATE POLICY delivery_files_master_admin_update
ON storage.objects
FOR UPDATE
TO authenticated
USING (
  bucket_id = 'delivery-files'
  AND (SELECT public.is_master_admin())
)
WITH CHECK (
  bucket_id = 'delivery-files'
  AND (SELECT public.is_master_admin())
);

DROP POLICY IF EXISTS delivery_files_master_admin_delete ON storage.objects;
CREATE POLICY delivery_files_master_admin_delete
ON storage.objects
FOR DELETE
TO authenticated
USING (
  bucket_id = 'delivery-files'
  AND (SELECT public.is_master_admin())
);

-- admin and finance: select, insert, update.
-- Invoice and expense uploads use upsert, which needs all three.

DROP POLICY IF EXISTS delivery_files_admin_finance_select ON storage.objects;
CREATE POLICY delivery_files_admin_finance_select
ON storage.objects
FOR SELECT
TO authenticated
USING (
  bucket_id = 'delivery-files'
  AND (SELECT public.has_any_role(ARRAY['admin'::public.app_role, 'finance'::public.app_role]))
);

DROP POLICY IF EXISTS delivery_files_admin_finance_insert ON storage.objects;
CREATE POLICY delivery_files_admin_finance_insert
ON storage.objects
FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'delivery-files'
  AND (SELECT public.has_any_role(ARRAY['admin'::public.app_role, 'finance'::public.app_role]))
);

DROP POLICY IF EXISTS delivery_files_admin_finance_update ON storage.objects;
CREATE POLICY delivery_files_admin_finance_update
ON storage.objects
FOR UPDATE
TO authenticated
USING (
  bucket_id = 'delivery-files'
  AND (SELECT public.has_any_role(ARRAY['admin'::public.app_role, 'finance'::public.app_role]))
)
WITH CHECK (
  bucket_id = 'delivery-files'
  AND (SELECT public.has_any_role(ARRAY['admin'::public.app_role, 'finance'::public.app_role]))
);

-- driver: insert and select incident photos under their own user-id folder.
-- IncidentForm stores {auth.uid()}/{timestamp}.ext and DriverIncidents
-- signs that path. Write access is not granted on invoices/ or expenses/.

DROP POLICY IF EXISTS delivery_files_driver_select ON storage.objects;
CREATE POLICY delivery_files_driver_select
ON storage.objects
FOR SELECT
TO authenticated
USING (
  bucket_id = 'delivery-files'
  AND (SELECT public.has_any_role(ARRAY['driver'::public.app_role]))
  AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
);

DROP POLICY IF EXISTS delivery_files_driver_insert ON storage.objects;
CREATE POLICY delivery_files_driver_insert
ON storage.objects
FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'delivery-files'
  AND (SELECT public.has_any_role(ARRAY['driver'::public.app_role]))
  AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
);

-- Disabled companies cannot read or write stored files. Master admins stay allowed.
DROP POLICY IF EXISTS tenant_access_active ON storage.objects;
CREATE POLICY tenant_access_active
ON storage.objects
AS RESTRICTIVE
FOR ALL
TO authenticated
USING ((SELECT public.caller_tenant_is_active()))
WITH CHECK ((SELECT public.caller_tenant_is_active()));

-- END 03_storage.sql

-- ============================================================================
-- BEGIN 04_gdpr_requests.sql
-- ============================================================================
-- GDPR data-request table for DSP tenant admins.
-- Apply after 01_schema.sql (needs get_my_tenant_id, has_role_in_tenant, tenants).
-- Intentionally does NOT grant master_admin access via RLS.

CREATE TYPE public.gdpr_request_type AS ENUM (
  'lawful_basis',
  'access',
  'rectification',
  'erasure',
  'restriction',
  'portability',
  'objection',
  'breach_notification'
);

CREATE TYPE public.gdpr_request_status AS ENUM (
  'pending',
  'in_progress',
  'fulfilled',
  'rejected'
);

CREATE TABLE public.gdpr_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  tenant_id uuid NOT NULL REFERENCES public.tenants (id) ON DELETE CASCADE,
  request_type public.gdpr_request_type NOT NULL,
  additional_text text,
  email text NOT NULL,
  email_verified boolean NOT NULL DEFAULT false,
  status public.gdpr_request_status NOT NULL DEFAULT 'pending',
  created_at timestamptz NOT NULL DEFAULT now(),
  fulfilled_at timestamptz,
  fulfilled_by uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  CONSTRAINT gdpr_requests_email_format_chk CHECK (
    email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'
  )
);

CREATE INDEX gdpr_requests_tenant_id_idx ON public.gdpr_requests (tenant_id);
CREATE INDEX gdpr_requests_user_id_idx ON public.gdpr_requests (user_id);
CREATE INDEX gdpr_requests_status_idx ON public.gdpr_requests (status);

ALTER TABLE public.gdpr_requests ENABLE ROW LEVEL SECURITY;

-- Authenticated users insert their own verified requests (must match auth email).
CREATE POLICY gdpr_requests_self_insert
ON public.gdpr_requests
FOR INSERT
TO authenticated
WITH CHECK (
  auth.uid() IS NOT NULL
  AND user_id = auth.uid()
  AND email_verified = true
  AND lower(email) = lower(COALESCE(auth.jwt() ->> 'email', ''))
);

-- Users can read their own rows.
CREATE POLICY gdpr_requests_self_select
ON public.gdpr_requests
FOR SELECT
TO authenticated
USING (user_id = auth.uid());

-- Tenant admins (not master_admin) see/update only their tenant's rows.
CREATE POLICY gdpr_requests_tenant_admin_select
ON public.gdpr_requests
FOR SELECT
TO authenticated
USING (
  public.has_role_in_tenant(ARRAY['admin'::public.app_role], tenant_id)
);

CREATE POLICY gdpr_requests_tenant_admin_update
ON public.gdpr_requests
FOR UPDATE
TO authenticated
USING (
  public.has_role_in_tenant(ARRAY['admin'::public.app_role], tenant_id)
)
WITH CHECK (
  public.has_role_in_tenant(ARRAY['admin'::public.app_role], tenant_id)
);

COMMENT ON TABLE public.gdpr_requests IS
  'GDPR data-subject requests. RLS: self insert/select; tenant admin select/update only. No master_admin policy.';

DROP POLICY IF EXISTS tenant_access_active ON public.gdpr_requests;
CREATE POLICY tenant_access_active
ON public.gdpr_requests
AS RESTRICTIVE
FOR ALL
TO authenticated
USING ((SELECT public.caller_tenant_is_active()))
WITH CHECK ((SELECT public.caller_tenant_is_active()));

-- END 04_gdpr_requests.sql

-- ============================================================================
-- BEGIN 05_gdpr_request_events.sql
-- ============================================================================
-- GDPR request audit / phase log.
-- Apply after 05_gdpr_requests.sql.
-- Every status transition and admin action should leave a row here so evidence PDFs can prove timing.

CREATE TABLE public.gdpr_request_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES public.gdpr_requests (id) ON DELETE CASCADE,
  event_type text NOT NULL,
  action text,
  from_status public.gdpr_request_status,
  to_status public.gdpr_request_status,
  actor_user_id uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  actor_email text,
  detail jsonb,
  recorded boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT gdpr_request_events_event_type_chk CHECK (
    event_type = ANY (ARRAY[
      'submitted'::text,
      'status_change'::text,
      'export'::text,
      'rectify'::text,
      'erase'::text,
      'email_sent'::text,
      'note'::text
    ])
  )
);

CREATE INDEX gdpr_request_events_request_id_created_idx
  ON public.gdpr_request_events (request_id, created_at ASC);

ALTER TABLE public.gdpr_request_events ENABLE ROW LEVEL SECURITY;

-- Requesters see events for their own requests.
CREATE POLICY gdpr_request_events_self_select
ON public.gdpr_request_events
FOR SELECT
TO authenticated
USING (
  EXISTS (
    SELECT 1
    FROM public.gdpr_requests r
    WHERE r.id = request_id
      AND r.user_id = auth.uid()
  )
);

-- Tenant admins see events for their tenant's requests (no master_admin shortcut).
CREATE POLICY gdpr_request_events_tenant_admin_select
ON public.gdpr_request_events
FOR SELECT
TO authenticated
USING (
  EXISTS (
    SELECT 1
    FROM public.gdpr_requests r
    WHERE r.id = request_id
      AND public.has_role_in_tenant(ARRAY['admin'::public.app_role], r.tenant_id)
  )
);

-- Allow requester to insert the initial submitted event for their own row.
CREATE POLICY gdpr_request_events_self_insert_submitted
ON public.gdpr_request_events
FOR INSERT
TO authenticated
WITH CHECK (
  event_type = 'submitted'
  AND actor_user_id = auth.uid()
  AND EXISTS (
    SELECT 1
    FROM public.gdpr_requests r
    WHERE r.id = request_id
      AND r.user_id = auth.uid()
  )
);

-- Auto-log submission when a gdpr_requests row is inserted.
CREATE OR REPLACE FUNCTION public.gdpr_requests_log_submitted()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  INSERT INTO public.gdpr_request_events (
    request_id,
    event_type,
    action,
    from_status,
    to_status,
    actor_user_id,
    actor_email,
    detail,
    recorded
  ) VALUES (
    NEW.id,
    'submitted',
    'submit',
    NULL,
    'pending',
    NEW.user_id,
    NEW.email,
    jsonb_build_object(
      'request_type', NEW.request_type,
      'tenant_id', NEW.tenant_id,
      'additional_text', NEW.additional_text
    ),
    true
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS gdpr_requests_after_insert_log ON public.gdpr_requests;
CREATE TRIGGER gdpr_requests_after_insert_log
AFTER INSERT ON public.gdpr_requests
FOR EACH ROW
EXECUTE FUNCTION public.gdpr_requests_log_submitted();

COMMENT ON TABLE public.gdpr_request_events IS
  'Timestamped phase log for GDPR requests. recorded=true means written at action time (compliance evidence).';

DROP POLICY IF EXISTS tenant_access_active ON public.gdpr_request_events;
CREATE POLICY tenant_access_active
ON public.gdpr_request_events
AS RESTRICTIVE
FOR ALL
TO authenticated
USING ((SELECT public.caller_tenant_is_active()))
WITH CHECK ((SELECT public.caller_tenant_is_active()));

-- END 05_gdpr_request_events.sql

-- ============================================================================
-- BEGIN 06_gdpr_used_access_tokens.sql
-- ============================================================================

-- Consumed GDPR data-request access link tokens (single-use invalidation).
-- Apply after 05_gdpr_request_events.sql.
-- Stores only the SHA-256 hash of the signed token (never raw PII or bearer credentials).

CREATE TABLE IF NOT EXISTS public.gdpr_used_access_tokens (
  token_hash text PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenants (id) ON DELETE CASCADE,
  used_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS gdpr_used_access_tokens_expires_at_idx
  ON public.gdpr_used_access_tokens (expires_at);

ALTER TABLE public.gdpr_used_access_tokens ENABLE ROW LEVEL SECURITY;

-- No anon/authenticated policies: deny-by-default for client roles.
-- Accessed only by Edge Functions using SUPABASE_SERVICE_ROLE_KEY.

COMMENT ON TABLE public.gdpr_used_access_tokens IS
  'SHA-256 hashes of consumed GDPR access-link tokens to enforce single-use invalidation.';

-- END 06_gdpr_used_access_tokens.sql

-- ============================================================================
-- BEGIN migrate_tenant_stripe_fields.sql
-- ============================================================================

ALTER TABLE public.tenants
  ADD COLUMN IF NOT EXISTS stripe_customer_id text,
  ADD COLUMN IF NOT EXISTS stripe_subscription_id text,
  ADD COLUMN IF NOT EXISTS subscription_status text,
  ADD COLUMN IF NOT EXISTS subscription_current_period_end timestamptz;

COMMENT ON COLUMN public.tenants.stripe_customer_id IS 'Stripe Customer id (cus_...) for billing portal and webhooks';
COMMENT ON COLUMN public.tenants.stripe_subscription_id IS 'Stripe Subscription id (sub_...) for the active paid plan';
COMMENT ON COLUMN public.tenants.subscription_status IS 'Stripe subscription status (active, past_due, canceled, etc.) or free';
COMMENT ON COLUMN public.tenants.subscription_current_period_end IS 'When the current Stripe billing period ends (UTC)';

CREATE INDEX IF NOT EXISTS tenants_stripe_customer_id_idx
  ON public.tenants (stripe_customer_id)
  WHERE stripe_customer_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS tenants_stripe_subscription_id_idx
  ON public.tenants (stripe_subscription_id)
  WHERE stripe_subscription_id IS NOT NULL;

-- END migrate_tenant_stripe_fields.sql

-- ============================================================================
-- BEGIN 07_email_credits.sql
-- ============================================================================

-- One-off email credits for bulk driver invite spikes (Brevo).
-- Apply after 01_schema.sql (needs tenants, is_master_admin, has_role_in_tenant).
-- Product: tenant admin requests credits; master admin approves/denies.
-- Approved credits do not roll into the regular monthly quota.

CREATE TYPE public.email_credit_request_status AS ENUM (
  'pending',
  'approved',
  'denied',
  'exhausted',
  'cancelled'
);

CREATE TABLE public.email_credit_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants (id) ON DELETE CASCADE,
  requested_by uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  emails_requested integer NOT NULL CHECK (emails_requested > 0),
  reason text,
  status public.email_credit_request_status NOT NULL DEFAULT 'pending',
  reviewed_by uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  review_note text,
  -- Set when master admin approves; one-off pool for this request only.
  emails_granted integer CHECK (emails_granted IS NULL OR emails_granted > 0),
  emails_used integer NOT NULL DEFAULT 0 CHECK (emails_used >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT email_credit_granted_when_approved CHECK (
    status <> 'approved'::public.email_credit_request_status
    OR (emails_granted IS NOT NULL AND emails_granted > 0)
  ),
  CONSTRAINT email_credit_used_lte_granted CHECK (
    emails_granted IS NULL OR emails_used <= emails_granted
  )
);

CREATE INDEX email_credit_requests_tenant_id_idx
  ON public.email_credit_requests (tenant_id);
CREATE INDEX email_credit_requests_status_idx
  ON public.email_credit_requests (status);
CREATE INDEX email_credit_requests_tenant_status_idx
  ON public.email_credit_requests (tenant_id, status);

COMMENT ON TABLE public.email_credit_requests IS
  'One-off Brevo email credit requests for bulk driver invites. Tenant admin requests; master admin approves/denies. Credits do not merge into monthly quota.';
COMMENT ON COLUMN public.email_credit_requests.emails_granted IS
  'Emails allocated on approval (one-off). Null until approved.';
COMMENT ON COLUMN public.email_credit_requests.emails_used IS
  'Emails consumed from this grant (invite sends).';

ALTER TABLE public.email_credit_requests ENABLE ROW LEVEL SECURITY;

-- Tenant admins: create and read requests for their own tenant.
CREATE POLICY email_credit_requests_tenant_admin_insert
ON public.email_credit_requests
FOR INSERT
TO authenticated
WITH CHECK (
  public.has_role_in_tenant(ARRAY['admin'::public.app_role], tenant_id)
  AND tenant_id = public.get_my_tenant_id()
);

CREATE POLICY email_credit_requests_tenant_admin_select
ON public.email_credit_requests
FOR SELECT
TO authenticated
USING (
  public.has_role_in_tenant(ARRAY['admin'::public.app_role], tenant_id)
);

-- Tenant admins may cancel their own pending requests only.
CREATE POLICY email_credit_requests_tenant_admin_update_pending
ON public.email_credit_requests
FOR UPDATE
TO authenticated
USING (
  public.has_role_in_tenant(ARRAY['admin'::public.app_role], tenant_id)
  AND status = 'pending'::public.email_credit_request_status
)
WITH CHECK (
  public.has_role_in_tenant(ARRAY['admin'::public.app_role], tenant_id)
  AND status = 'cancelled'::public.email_credit_request_status
);

-- Master admin: full access (approve / deny / adjust usage via service or dashboard).
CREATE POLICY email_credit_requests_master_all
ON public.email_credit_requests
FOR ALL
TO authenticated
USING (public.is_master_admin())
WITH CHECK (public.is_master_admin());

DROP POLICY IF EXISTS tenant_access_active ON public.email_credit_requests;
CREATE POLICY tenant_access_active
ON public.email_credit_requests
AS RESTRICTIVE
FOR ALL
TO authenticated
USING ((SELECT public.caller_tenant_is_active()) OR public.is_master_admin())
WITH CHECK ((SELECT public.caller_tenant_is_active()) OR public.is_master_admin());

-- END 07_email_credits.sql
