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
