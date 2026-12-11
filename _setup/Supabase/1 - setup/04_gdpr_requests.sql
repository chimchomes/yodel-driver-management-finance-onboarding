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
