-- Standalone migration: invoice provider + field maps (existing databases).
-- Safe to re-run. Does not alter the uppercase SOT finance tables.

BEGIN;

COMMENT ON TABLE public."ADJUSTMENT_DETAIL" IS
  'SOT: Manual adjustment lines from provider invoices. Quoted uppercase name from original DB dump (Yodel-style section). Do not rename.';
COMMENT ON TABLE public."ADJUSTMENT_SUMMARY" IS
  'SOT: Adjustment totals per invoice. Quoted uppercase name from original DB dump. Do not rename.';
COMMENT ON TABLE public."DAILY_PAY_QTY" IS
  'SOT: Daily quantity breakdown by operator/tour. Quoted uppercase name from original DB dump (Yodel-style). Do not rename.';
COMMENT ON TABLE public."DAILY_PAY_SUMMARY" IS
  'SOT: Daily pay amounts by service group. Quoted uppercase name from original DB dump. Do not rename.';
COMMENT ON TABLE public."WEEKLY_PAY" IS
  'SOT: Week summary pay rows. Quoted uppercase name from original DB dump (Yodel Week Summary). Do not rename.';

CREATE TABLE IF NOT EXISTS public.invoice_providers (
  id text PRIMARY KEY,
  display_name text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.invoice_provider_field_maps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id text NOT NULL REFERENCES public.invoice_providers (id) ON DELETE CASCADE,
  target_table text NOT NULL,
  target_column text NOT NULL,
  source_label text,
  source_pattern text,
  transform text,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT invoice_provider_field_maps_unique
    UNIQUE (provider_id, target_table, target_column)
);

CREATE INDEX IF NOT EXISTS invoice_provider_field_maps_provider_id_idx
  ON public.invoice_provider_field_maps (provider_id);
CREATE INDEX IF NOT EXISTS invoice_provider_field_maps_target_idx
  ON public.invoice_provider_field_maps (target_table, target_column);

COMMENT ON TABLE public.invoice_providers IS
  'Invoice/pay providers (Yodel, DPD, etc.). Field maps reference these ids.';
COMMENT ON TABLE public.invoice_provider_field_maps IS
  'Per-provider mapping from PDF/export fields into SOT finance table columns. Core schema and calculations stay on the existing tables.';

ALTER TABLE public.invoice_providers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoice_provider_field_maps ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS invoice_providers_authenticated_select ON public.invoice_providers;
CREATE POLICY invoice_providers_authenticated_select
ON public.invoice_providers
FOR SELECT
TO authenticated
USING (true);

DROP POLICY IF EXISTS invoice_provider_field_maps_authenticated_select ON public.invoice_provider_field_maps;
CREATE POLICY invoice_provider_field_maps_authenticated_select
ON public.invoice_provider_field_maps
FOR SELECT
TO authenticated
USING (true);

DROP POLICY IF EXISTS invoice_providers_master_all ON public.invoice_providers;
CREATE POLICY invoice_providers_master_all
ON public.invoice_providers
FOR ALL
TO authenticated
USING (public.is_master_admin())
WITH CHECK (public.is_master_admin());

DROP POLICY IF EXISTS invoice_provider_field_maps_master_all ON public.invoice_provider_field_maps;
CREATE POLICY invoice_provider_field_maps_master_all
ON public.invoice_provider_field_maps
FOR ALL
TO authenticated
USING (public.is_master_admin())
WITH CHECK (public.is_master_admin());

COMMIT;
