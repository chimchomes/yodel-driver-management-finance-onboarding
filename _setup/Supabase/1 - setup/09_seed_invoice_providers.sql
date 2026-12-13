-- Seed default invoice providers + starter Yodel field-map rows.
-- Apply after 08_invoice_provider_field_maps.sql (or migrate_invoice_provider_field_maps.sql).
-- Maps point at SOT uppercase tables; they do not replace hard-coded parsers yet.

INSERT INTO public.invoice_providers (id, display_name, active, notes)
VALUES
  (
    'yodel',
    'Yodel',
    true,
    'Default provider. Extraction currently hard-coded in FinanceInvoiceUpload; maps document the SOT targets for a future field-driven parser.'
  )
ON CONFLICT (id) DO UPDATE
SET
  display_name = EXCLUDED.display_name,
  active = EXCLUDED.active,
  notes = EXCLUDED.notes;

-- Starter maps: enough to document the SOT column targets for Yodel Week Summary / Daily / Adjustments.
INSERT INTO public.invoice_provider_field_maps (
  provider_id, target_table, target_column, source_label, source_pattern, transform, sort_order
)
VALUES
  ('yodel', 'WEEKLY_PAY', 'operator_id', 'Operator / Driver ID', NULL, NULL, 10),
  ('yodel', 'WEEKLY_PAY', 'tour', 'Tour / Route', NULL, NULL, 20),
  ('yodel', 'WEEKLY_PAY', 'total_qty', 'Total quantity', NULL, 'integer', 30),
  ('yodel', 'WEEKLY_PAY', 'yodel_weekly_amount', 'Weekly amount', NULL, 'money_gbp', 40),
  ('yodel', 'DAILY_PAY_QTY', 'working_day', 'Working day', NULL, 'date_uk', 10),
  ('yodel', 'DAILY_PAY_QTY', 'operator_id', 'Operator / Driver ID', NULL, NULL, 20),
  ('yodel', 'DAILY_PAY_QTY', 'tour', 'Tour / Route', NULL, NULL, 30),
  ('yodel', 'DAILY_PAY_QTY', 'yodel_store_collection_qty', 'Yodel Store Collection', NULL, 'integer', 40),
  ('yodel', 'DAILY_PAY_QTY', 'yodel_store_delivery_qty', 'Yodel Store Delivery', NULL, 'integer', 50),
  ('yodel', 'DAILY_PAY_SUMMARY', 'service_group', 'Service group', NULL, NULL, 10),
  ('yodel', 'DAILY_PAY_SUMMARY', 'qty_paid', 'Qty paid', NULL, 'integer', 20),
  ('yodel', 'DAILY_PAY_SUMMARY', 'amount_total', 'Amount total', NULL, 'money_gbp', 30),
  ('yodel', 'ADJUSTMENT_DETAIL', 'adjustment_type', 'Adjustment type', NULL, NULL, 10),
  ('yodel', 'ADJUSTMENT_DETAIL', 'adjustment_amount', 'Adjustment amount', NULL, 'money_gbp', 20),
  ('yodel', 'ADJUSTMENT_DETAIL', 'description', 'Description', NULL, NULL, 30),
  ('yodel', 'ADJUSTMENT_SUMMARY', 'pre_adj_total', 'Pre-adjustment total', NULL, 'money_gbp', 10),
  ('yodel', 'ADJUSTMENT_SUMMARY', 'post_adj_total', 'Post-adjustment total', NULL, 'money_gbp', 20)
ON CONFLICT (provider_id, target_table, target_column) DO UPDATE
SET
  source_label = EXCLUDED.source_label,
  source_pattern = EXCLUDED.source_pattern,
  transform = EXCLUDED.transform,
  sort_order = EXCLUDED.sort_order;

SELECT '09_seed_invoice_providers: yodel provider + starter field maps'::text AS note;
