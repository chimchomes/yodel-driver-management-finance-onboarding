-- Standalone migration: one-off email credit requests (existing databases).
-- Safe to re-run. Apply in Supabase SQL Editor after 01_schema helpers exist.

BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_type t
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = 'public' AND t.typname = 'email_credit_request_status'
  ) THEN
    CREATE TYPE public.email_credit_request_status AS ENUM (
      'pending',
      'approved',
      'denied',
      'exhausted',
      'cancelled'
    );
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.email_credit_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants (id) ON DELETE CASCADE,
  requested_by uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  emails_requested integer NOT NULL CHECK (emails_requested > 0),
  reason text,
  status public.email_credit_request_status NOT NULL DEFAULT 'pending',
  reviewed_by uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  review_note text,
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

CREATE INDEX IF NOT EXISTS email_credit_requests_tenant_id_idx
  ON public.email_credit_requests (tenant_id);
CREATE INDEX IF NOT EXISTS email_credit_requests_status_idx
  ON public.email_credit_requests (status);
CREATE INDEX IF NOT EXISTS email_credit_requests_tenant_status_idx
  ON public.email_credit_requests (tenant_id, status);

COMMENT ON TABLE public.email_credit_requests IS
  'One-off Brevo email credit requests for bulk driver invites. Tenant admin requests; master admin approves/denies. Credits do not merge into monthly quota.';

ALTER TABLE public.email_credit_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS email_credit_requests_tenant_admin_insert ON public.email_credit_requests;
CREATE POLICY email_credit_requests_tenant_admin_insert
ON public.email_credit_requests
FOR INSERT
TO authenticated
WITH CHECK (
  public.has_role_in_tenant(ARRAY['admin'::public.app_role], tenant_id)
  AND tenant_id = public.get_my_tenant_id()
);

DROP POLICY IF EXISTS email_credit_requests_tenant_admin_select ON public.email_credit_requests;
CREATE POLICY email_credit_requests_tenant_admin_select
ON public.email_credit_requests
FOR SELECT
TO authenticated
USING (
  public.has_role_in_tenant(ARRAY['admin'::public.app_role], tenant_id)
);

DROP POLICY IF EXISTS email_credit_requests_tenant_admin_update_pending ON public.email_credit_requests;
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

DROP POLICY IF EXISTS email_credit_requests_master_all ON public.email_credit_requests;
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

COMMIT;
