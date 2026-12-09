-- Add distinct 'deleted' status on driver_profiles (values: active, inactive, deleted)
-- while keeping the existing active boolean strictly in sync (active = false for both
-- inactive and deleted) and enforcing that 'deleted' is terminal (no reactivation path).
-- Apply after 01_schema.sql (and safe to re-run on existing live databases).

-- 1. Add status column + CHECK constraint if missing
ALTER TABLE public.driver_profiles
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'active';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'driver_profiles_status_chk'
      AND conrelid = 'public.driver_profiles'::regclass
  ) THEN
    ALTER TABLE public.driver_profiles
      ADD CONSTRAINT driver_profiles_status_chk
      CHECK (status = ANY (ARRAY['active'::text, 'inactive'::text, 'deleted'::text]));
  END IF;
END
$$;

-- 2. Backfill existing rows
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

CREATE INDEX IF NOT EXISTS idx_driver_profiles_tenant_status
  ON public.driver_profiles USING btree (tenant_id, status);

COMMENT ON COLUMN public.driver_profiles.status IS
  'Lifecycle status: active, inactive, or deleted (GDPR erased; terminal, cannot be reactivated). Kept in sync with active boolean.';

-- 3. Trigger function to keep active boolean in sync with status and enforce terminal 'deleted'
CREATE OR REPLACE FUNCTION public.sync_driver_profile_status()
RETURNS trigger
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

DROP TRIGGER IF EXISTS sync_driver_profile_status_trigger ON public.driver_profiles;
CREATE TRIGGER sync_driver_profile_status_trigger
BEFORE INSERT OR UPDATE ON public.driver_profiles
FOR EACH ROW
EXECUTE FUNCTION public.sync_driver_profile_status();

-- 4. RLS hardening: prevent non-service-role clients (admin/hr/self) from updating deleted driver profiles
DROP POLICY IF EXISTS dp_admin_update ON public.driver_profiles;
CREATE POLICY dp_admin_update ON public.driver_profiles
FOR UPDATE
USING (
  status <> 'deleted'
  AND (
    public.is_master_admin()
    OR ((tenant_id = public.get_my_tenant_id()) AND public.has_any_role(ARRAY['admin'::public.app_role]))
  )
)
WITH CHECK (
  status <> 'deleted'
  AND (
    public.is_master_admin()
    OR ((tenant_id = public.get_my_tenant_id()) AND public.has_any_role(ARRAY['admin'::public.app_role]))
  )
);

DROP POLICY IF EXISTS dp_hr_update ON public.driver_profiles;
CREATE POLICY dp_hr_update ON public.driver_profiles
FOR UPDATE
USING (
  status <> 'deleted'
  AND (
    public.is_master_admin()
    OR ((tenant_id = public.get_my_tenant_id()) AND public.has_any_role(ARRAY['hr'::public.app_role]))
  )
)
WITH CHECK (
  status <> 'deleted'
  AND (
    public.is_master_admin()
    OR ((tenant_id = public.get_my_tenant_id()) AND public.has_any_role(ARRAY['hr'::public.app_role]))
  )
);

DROP POLICY IF EXISTS dp_self_update ON public.driver_profiles;
CREATE POLICY dp_self_update ON public.driver_profiles
FOR UPDATE
USING (
  status <> 'deleted'
  AND (
    public.is_master_admin()
    OR ((tenant_id = public.get_my_tenant_id()) AND (user_id = auth.uid()))
  )
)
WITH CHECK (
  status <> 'deleted'
  AND (
    public.is_master_admin()
    OR ((tenant_id = public.get_my_tenant_id()) AND (user_id = auth.uid()))
  )
);
