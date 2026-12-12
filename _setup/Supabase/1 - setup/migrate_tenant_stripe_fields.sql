-- Standalone migration: Stripe / subscription fields on public.tenants
-- Run in Supabase SQL Editor on existing databases.
-- Safe to re-run (IF NOT EXISTS / additive columns).

BEGIN;

ALTER TABLE public.tenants
  ADD COLUMN IF NOT EXISTS stripe_customer_id text,
  ADD COLUMN IF NOT EXISTS stripe_subscription_id text,
  ADD COLUMN IF NOT EXISTS subscription_status text,
  ADD COLUMN IF NOT EXISTS subscription_current_period_end timestamptz;

COMMENT ON COLUMN public.tenants.stripe_customer_id IS 'Stripe Customer id (cus_...) for billing portal and webhooks';
COMMENT ON COLUMN public.tenants.stripe_subscription_id IS 'Stripe Subscription id (sub_...) for the active paid plan';
COMMENT ON COLUMN public.tenants.subscription_status IS 'Stripe subscription status (active, past_due, canceled, etc.) or free';
COMMENT ON COLUMN public.tenants.subscription_current_period_end IS 'When the current Stripe billing period ends (UTC)';
COMMENT ON COLUMN public.tenants.subscription_plan IS 'Plan key: free | tier2 | tier3 (legacy: standard)';
COMMENT ON COLUMN public.tenants.max_users IS 'Max active drivers for this tenant (tier cap)';

CREATE INDEX IF NOT EXISTS tenants_stripe_customer_id_idx
  ON public.tenants (stripe_customer_id)
  WHERE stripe_customer_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS tenants_stripe_subscription_id_idx
  ON public.tenants (stripe_subscription_id)
  WHERE stripe_subscription_id IS NOT NULL;

COMMIT;
