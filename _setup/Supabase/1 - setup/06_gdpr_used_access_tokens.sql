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
