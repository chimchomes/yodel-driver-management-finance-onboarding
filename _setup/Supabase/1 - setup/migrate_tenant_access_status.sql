-- Standalone, idempotent migration: tenant access_status.
-- Run this in the Supabase SQL Editor on the live database.
-- Existing companies stay active. Disabled companies cannot sign in or
-- read or write tenant data. Master admins can still manage them.
-- Do not deploy edge functions from this script.

BEGIN;

SET LOCAL check_function_bodies = false;

ALTER TABLE public.tenants
  ADD COLUMN IF NOT EXISTS access_status text;

UPDATE public.tenants
SET access_status = 'active'
WHERE access_status IS NULL;

ALTER TABLE public.tenants
  ALTER COLUMN access_status SET DEFAULT 'active';

ALTER TABLE public.tenants
  ALTER COLUMN access_status SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'tenants_access_status_check'
      AND conrelid = 'public.tenants'::regclass
  ) THEN
    ALTER TABLE public.tenants
      ADD CONSTRAINT tenants_access_status_check
      CHECK (access_status = ANY (ARRAY['active'::text, 'disabled'::text]));
  END IF;
END $$;

COMMENT ON COLUMN public.tenants.access_status IS
  'Whether this company can use the app: active (default) or disabled. Disabled blocks login and tenant data access. Separate from status (active, suspended, onboarding, cancelled).';

CREATE OR REPLACE FUNCTION public.my_tenant_access_status() RETURNS text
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

CREATE OR REPLACE FUNCTION public.caller_tenant_is_active() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT COALESCE(public.my_tenant_access_status(), 'active') IS DISTINCT FROM 'disabled';
$$;

REVOKE ALL ON FUNCTION public.my_tenant_access_status() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.caller_tenant_is_active() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.my_tenant_access_status() TO authenticated;
GRANT EXECUTE ON FUNCTION public.caller_tenant_is_active() TO authenticated;

CREATE OR REPLACE FUNCTION public.assign_user_role(p_user_id uuid, p_role public.app_role) RETURNS void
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

CREATE OR REPLACE FUNCTION public.backfill_missing_driver_records() RETURNS void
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

CREATE OR REPLACE FUNCTION public.complete_onboarding(p_session_id uuid) RETURNS void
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

CREATE OR REPLACE FUNCTION public.get_users_with_roles() RETURNS TABLE(id uuid, email text, created_at timestamp with time zone, roles text[])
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

CREATE OR REPLACE FUNCTION public.log_activity(p_action_type text, p_resource_type text DEFAULT NULL::text, p_resource_id uuid DEFAULT NULL::uuid, p_action_details jsonb DEFAULT NULL::jsonb) RETURNS uuid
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

CREATE OR REPLACE FUNCTION public.remove_user_role(p_user_id uuid, p_role public.app_role) RETURNS void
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

CREATE OR REPLACE FUNCTION public.resolve_rate(p_tenant_id uuid, p_driver_id uuid, p_operator_id text, p_tour_id text, p_as_of_date date) RETURNS TABLE(applied_rate numeric, rate_source text, matched_key text)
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

DROP POLICY IF EXISTS tenants_authenticated_active_read ON public.tenants;
CREATE POLICY tenants_authenticated_active_read
ON public.tenants
FOR SELECT
TO authenticated
USING (((status = 'active'::text) AND (access_status = 'active'::text)));

DO $policy$
DECLARE
  rel regclass;
  relname text;
BEGIN
  FOREACH relname IN ARRAY ARRAY[
    'public."ADJUSTMENT_DETAIL"',
    'public."ADJUSTMENT_SUMMARY"',
    'public."DAILY_PAY_QTY"',
    'public."DAILY_PAY_SUMMARY"',
    'public."WEEKLY_PAY"',
    'public.activity_logs',
    'public.driver_profiles',
    'public.driver_rates',
    'public.driver_training_progress',
    'public.incident_comments',
    'public.incidents',
    'public.internal_expenses',
    'public.invoices',
    'public.notification_settings',
    'public.notifications',
    'public.onboarding_sessions',
    'public.payslips',
    'public.staff_profiles',
    'public.tenants',
    'public.tour_rates',
    'public.training_items',
    'public.user_roles',
    'public.gdpr_requests',
    'public.gdpr_request_events',
    'storage.objects'
  ]
  LOOP
    rel := to_regclass(relname);
    IF rel IS NULL THEN
      CONTINUE;
    END IF;
    EXECUTE format('DROP POLICY IF EXISTS tenant_access_active ON %s', rel);
    EXECUTE format(
      'CREATE POLICY tenant_access_active ON %s AS RESTRICTIVE FOR ALL TO authenticated USING ((SELECT public.caller_tenant_is_active())) WITH CHECK ((SELECT public.caller_tenant_is_active()))',
      rel
    );
  END LOOP;
END
$policy$;

CREATE OR REPLACE VIEW public.role_profiles AS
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

COMMIT;