-- Field-driven invoice extraction maps (multi-provider).
-- Apply after 01_schema.sql.
--
-- The five uppercase finance tables remain the single source of truth for
-- stored pay/adjustment rows and calculations:
--   "ADJUSTMENT_DETAIL", "ADJUSTMENT_SUMMARY",
--   "DAILY_PAY_QTY", "DAILY_PAY_SUMMARY", "WEEKLY_PAY"
-- Provider maps only describe how to fill those columns from a provider PDF/export.
-- Do not rename the uppercase tables.

-- Document origin of the SOT tables (from existing DB dump / Yodel invoice sections).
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

CREATE TABLE public.invoice_providers (
  id text PRIMARY KEY,
  display_name text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.invoice_providers IS
  'Invoice/pay providers (Yodel, DPD, etc.). Field maps reference these ids.';

CREATE TABLE public.invoice_provider_field_maps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id text NOT NULL REFERENCES public.invoice_providers (id) ON DELETE CASCADE,
  -- Must match an SOT table name (including uppercase finance tables).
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

CREATE INDEX invoice_provider_field_maps_provider_id_idx
  ON public.invoice_provider_field_maps (provider_id);
CREATE INDEX invoice_provider_field_maps_target_idx
  ON public.invoice_provider_field_maps (target_table, target_column);

COMMENT ON TABLE public.invoice_provider_field_maps IS
  'Per-provider mapping from PDF/export fields into SOT finance table columns. Core schema and calculations stay on the existing tables.';
COMMENT ON COLUMN public.invoice_provider_field_maps.target_table IS
  'Destination SOT table, e.g. WEEKLY_PAY, DAILY_PAY_QTY, ADJUSTMENT_DETAIL.';
COMMENT ON COLUMN public.invoice_provider_field_maps.source_label IS
  'Human label / header as it appears in the provider document.';
COMMENT ON COLUMN public.invoice_provider_field_maps.source_pattern IS
  'Optional regex or parse hint for extraction.';
COMMENT ON COLUMN public.invoice_provider_field_maps.transform IS
  'Optional transform key (e.g. date_uk, money_gbp, integer).';

ALTER TABLE public.invoice_providers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoice_provider_field_maps ENABLE ROW LEVEL SECURITY;

-- Readable by authenticated tenant users (finance/admin need maps; keep write to master/admin later via app).
CREATE POLICY invoice_providers_authenticated_select
ON public.invoice_providers
FOR SELECT
TO authenticated
USING (true);

CREATE POLICY invoice_provider_field_maps_authenticated_select
ON public.invoice_provider_field_maps
FOR SELECT
TO authenticated
USING (true);

-- Master admin maintains providers and maps.
CREATE POLICY invoice_providers_master_all
ON public.invoice_providers
FOR ALL
TO authenticated
USING (public.is_master_admin())
WITH CHECK (public.is_master_admin());

CREATE POLICY invoice_provider_field_maps_master_all
ON public.invoice_provider_field_maps
FOR ALL
TO authenticated
USING (public.is_master_admin())
WITH CHECK (public.is_master_admin());
