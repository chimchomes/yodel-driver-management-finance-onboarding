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
