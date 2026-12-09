-- Standalone, idempotent migration to add public.gdpr_used_access_tokens
-- for single-use GDPR access-link token invalidation.
-- Run this directly in the Supabase SQL Editor on existing databases.

BEGIN;

CREATE TABLE IF NOT EXISTS public.gdpr_used_access_tokens (
  token_hash text PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenants (id) ON DELETE CASCADE,
  used_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS gdpr_used_access_tokens_expires_at_idx
  ON public.gdpr_used_access_tokens (expires_at);

ALTER TABLE public.gdpr_used_access_tokens ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE public.gdpr_used_access_tokens IS
  'SHA-256 hashes of consumed GDPR access-link tokens to enforce single-use invalidation.';

COMMIT;
