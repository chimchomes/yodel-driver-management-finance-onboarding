-- Demo data for screenshots.
--
-- Run in the Supabase SQL editor after the setup scripts. Insert only.
-- Re-running is safe: fixed ids and ON CONFLICT DO NOTHING mean a second
-- run adds nothing new.
--
-- Target company: set v_tenant below to a tenants.id. Left as NULL, the
-- oldest active tenant is used.
--
-- What it inserts (all on the target tenant):
--   10 driver_profiles      DX9001-DX9010 on tours WB61-WB70. No logins
--                           (user_id is null) and no document uploads.
--   10 tour_rates           driver pay per parcel for each tour.
--   17 invoices             weekly Yodel invoices, 3 Aug - 29 Nov 2026,
--                           net, 20% VAT and gross filled in.
--   WEEKLY_PAY              one row per driver per invoice.
--   DAILY_PAY_QTY           one row per driver per working day (Mon-Sat,
--                           with occasional days off).
--   DAILY_PAY_SUMMARY       per working day, split into Regular Delivery,
--                           Packet and AdHoc/Scheduled Collections.
--   ADJUSTMENT_DETAIL       Premium Operating Payments (+) and Failed KPI
--                           deductions (-) for some drivers each week.
--   ADJUSTMENT_SUMMARY      one row per invoice.
--   payslips                one per driver per invoice.
--   8 internal_expenses     4 without reclaimable VAT, 4 with 20% VAT.
--
-- Quantities come from hashtext(), not random(), so every run produces the
-- same figures.

DO $$
DECLARE
  v_tenant uuid := NULL;  -- set to a tenants.id, or leave NULL for the oldest active tenant
BEGIN
  IF v_tenant IS NULL THEN
    SELECT id INTO v_tenant
    FROM public.tenants
    WHERE status = 'active'
    ORDER BY created_at
    LIMIT 1;
  END IF;

  IF v_tenant IS NULL THEN
    RAISE EXCEPTION 'No tenant found. Set v_tenant at the top of this script.';
  END IF;

  RAISE NOTICE 'Seeding demo data into tenant %', v_tenant;

  -- -------------------------------------------------------------------------
  -- Drivers
  -- -------------------------------------------------------------------------

  INSERT INTO public.driver_profiles (
    id, name, first_name, surname, email, contact_phone,
    address_line_1, address_line_2, postcode,
    operator_id, active, onboarded_at, dbs_check, tenant_id
  )
  SELECT
    ('d0000000-0000-4000-8000-' || lpad(v.n::text, 12, '0'))::uuid,
    v.fn || ' ' || v.sn,
    v.fn,
    v.sn,
    lower(v.fn || '.' || v.sn) || '@demo-dsp.example',
    '0770090' || lpad((100 + v.n)::text, 4, '0'),
    v.a1,
    v.town,
    v.pc,
    'DX90' || lpad(v.n::text, 2, '0'),
    true,
    TIMESTAMPTZ '2026-07-01 09:00+00' + (v.n || ' days')::interval,
    true,
    v_tenant
  FROM (VALUES
    (1,  'James',  'Okafor',    '14 Wilmslow Road',     'Manchester', 'M14 5TQ'),
    (2,  'Sophie', 'Hughes',    '8 Ashton Old Road',    'Manchester', 'M12 6LP'),
    (3,  'Daniel', 'Kowalski',  '22 Stockport Road',    'Manchester', 'M13 0AF'),
    (4,  'Aisha',  'Rahman',    '5 Cheetham Hill Road', 'Manchester', 'M8 8EP'),
    (5,  'Liam',   'Brennan',   '60 Princess Road',     'Manchester', 'M15 5AS'),
    (6,  'Priya',  'Patel',     '31 Oldham Road',       'Manchester', 'M40 7LD'),
    (7,  'Marcus', 'Johnson',   '19 Bury New Road',     'Salford',    'M7 4FL'),
    (8,  'Ewa',    'Nowak',     '3 Eccles New Road',    'Salford',    'M5 4UP'),
    (9,  'Tom',    'Fletcher',  '47 Chorley Road',      'Swinton',    'M27 4AF'),
    (10, 'Kwame',  'Mensah',    '12 Hyde Road',         'Manchester', 'M18 7LN')
  ) AS v(n, fn, sn, a1, town, pc)
  ON CONFLICT DO NOTHING;

  -- -------------------------------------------------------------------------
  -- Driver pay per parcel, by tour
  -- -------------------------------------------------------------------------

  INSERT INTO public.tour_rates (tenant_id, tour_id, rate, effective_date)
  SELECT v_tenant, 'WB' || (60 + n), 0.90 + (n % 3) * 0.05, DATE '2026-07-01'
  FROM generate_series(1, 10) AS n
  ON CONFLICT DO NOTHING;

  -- -------------------------------------------------------------------------
  -- Working data: one row per driver per working day
  -- -------------------------------------------------------------------------

  DROP TABLE IF EXISTS pg_temp.demo_daily;
  CREATE TEMP TABLE demo_daily AS
  SELECT
    w.week_start,
    w.week_start + 6                                       AS period_end,
    w.week_start + 10                                      AS invoice_date,
    'YD-DEMO-' || to_char(w.week_start, 'IYYY"W"IW')       AS invoice_number,
    n,
    ('d0000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid AS driver_id,
    'DX90' || lpad(n::text, 2, '0')                        AS operator_id,
    'WB' || (60 + n)                                       AS tour,
    w.week_start + dd                                      AS working_day,
    85 + (w.week_start - DATE '2026-08-03') / 7 * 2
       + (hashtext(n || 'r' || (w.week_start + dd)) & 2147483647) % 45 AS regular_qty,
    12 + (hashtext(n || 'p' || (w.week_start + dd)) & 2147483647) % 20 AS packet_qty,
    2  + (hashtext(n || 'c' || (w.week_start + dd)) & 2147483647) % 9  AS collection_qty,
    (hashtext(n || 'u' || (w.week_start + dd)) & 2147483647) % 3       AS unpaid_qty
  FROM (
    SELECT gs::date AS week_start
    FROM generate_series(DATE '2026-08-03', DATE '2026-11-23', interval '7 days') AS gs
  ) AS w
  CROSS JOIN generate_series(1, 10) AS n
  CROSS JOIN generate_series(0, 5) AS dd
  WHERE (hashtext(n || 'off' || (w.week_start + dd)) & 2147483647) % 9 <> 0;

  DROP TABLE IF EXISTS pg_temp.demo_service;
  CREATE TEMP TABLE demo_service AS
  SELECT
    d.*,
    s.service_group,
    s.qty_total,
    s.qty_unpaid,
    s.qty_total - s.qty_unpaid                    AS qty_paid,
    round((s.qty_total - s.qty_unpaid) * s.rate, 2) AS amount_total
  FROM demo_daily d
  CROSS JOIN LATERAL (VALUES
    ('Regular Delivery',            d.regular_qty,    d.unpaid_qty, 1.18),
    ('Packet',                      d.packet_qty,     0,            0.62),
    ('AdHoc/Scheduled Collections', d.collection_qty, 0,            1.45)
  ) AS s(service_group, qty_total, qty_unpaid, rate);

  DROP TABLE IF EXISTS pg_temp.demo_adj;
  CREATE TEMP TABLE demo_adj AS
  SELECT DISTINCT ON (invoice_number, operator_id, adjustment_type)
    invoice_number, invoice_date, week_start, period_end, n, driver_id, operator_id, tour,
    adjustment_type, adjustment_amount, description
  FROM (
    SELECT d.*, 'Premium Operating Payment' AS adjustment_type, 30.00::numeric AS adjustment_amount,
           'Peak week support payment' AS description
    FROM demo_daily d
    WHERE (hashtext(d.n || 'pop' || d.invoice_number) & 2147483647) % 4 = 0
    UNION ALL
    SELECT d.*, 'Failed KPI / Obligations Deduction', -20.00,
           'Missed first-time delivery target'
    FROM demo_daily d
    WHERE (hashtext(d.n || 'kpi' || d.invoice_number) & 2147483647) % 6 = 0
  ) AS a
  ORDER BY invoice_number, operator_id, adjustment_type, working_day;

  -- -------------------------------------------------------------------------
  -- Invoices (parent of every pay table)
  -- -------------------------------------------------------------------------

  INSERT INTO public.invoices (
    invoice_number, invoice_date, period_start, period_end,
    supplier_id, provider, net_total, vat, gross_total, tenant_id
  )
  SELECT
    t.invoice_number, t.invoice_date, t.week_start, t.period_end,
    'DSP4471', 'YODEL',
    t.net, round(t.net * 0.20, 2), t.net + round(t.net * 0.20, 2),
    v_tenant
  FROM (
    SELECT
      s.invoice_number, s.invoice_date, s.week_start, s.period_end,
      sum(s.amount_total)
        + coalesce((SELECT sum(a.adjustment_amount) FROM demo_adj a
                    WHERE a.invoice_number = s.invoice_number), 0) AS net
    FROM demo_service s
    GROUP BY s.invoice_number, s.invoice_date, s.week_start, s.period_end
  ) AS t
  ON CONFLICT DO NOTHING;

  -- -------------------------------------------------------------------------
  -- Yodel pay tables
  -- -------------------------------------------------------------------------

  INSERT INTO public."DAILY_PAY_SUMMARY" (
    invoice_number, invoice_date, working_day, operator_id, tour, service_group,
    qty_paid, qty_unpaid, qty_total, amount_total, tenant_id
  )
  SELECT invoice_number, invoice_date, working_day, operator_id, tour, service_group,
         qty_paid, qty_unpaid, qty_total, amount_total, v_tenant
  FROM demo_service
  ON CONFLICT DO NOTHING;

  INSERT INTO public."DAILY_PAY_QTY" (
    invoice_number, invoice_date, working_day, operator_id, tour,
    adhoc_scheduled_collections_qty, packet_qty, regular_delivery_qty,
    locker_parcel_delivery_qty, yodel_store_collection_qty, yodel_store_delivery_qty,
    total_qty, tenant_id
  )
  SELECT invoice_number, invoice_date, working_day, operator_id, tour,
         collection_qty, packet_qty, regular_qty,
         0, 0, 0,
         collection_qty + packet_qty + regular_qty, v_tenant
  FROM demo_daily
  ON CONFLICT DO NOTHING;

  INSERT INTO public."WEEKLY_PAY" (
    invoice_number, invoice_date, period_start, period_end, operator_id, tour,
    delivered_qty, collected_qty, sacks_qty, packets_qty, total_qty,
    yodel_weekly_amount, tenant_id
  )
  SELECT
    d.invoice_number, d.invoice_date, d.week_start, d.period_end, d.operator_id, d.tour,
    sum(d.regular_qty + d.packet_qty),
    sum(d.collection_qty),
    0,
    sum(d.packet_qty),
    sum(d.regular_qty + d.packet_qty + d.collection_qty),
    (SELECT sum(s.amount_total) FROM demo_service s
     WHERE s.invoice_number = d.invoice_number AND s.operator_id = d.operator_id),
    v_tenant
  FROM demo_daily d
  GROUP BY d.invoice_number, d.invoice_date, d.week_start, d.period_end, d.operator_id, d.tour
  ON CONFLICT DO NOTHING;

  INSERT INTO public."ADJUSTMENT_DETAIL" (
    invoice_number, invoice_date, period_start, period_end, adjustment_date,
    operator_id, tour, parcel_id, adjustment_type, adjustment_amount, description, tenant_id
  )
  SELECT invoice_number, invoice_date, week_start, period_end, period_end,
         operator_id, tour, NULL, adjustment_type, adjustment_amount, description, v_tenant
  FROM demo_adj
  ON CONFLICT DO NOTHING;

  INSERT INTO public."ADJUSTMENT_SUMMARY" (
    invoice_number, invoice_date, period_start, period_end,
    pre_adj_total, manual_adj_minus, manual_adj_plus, post_adj_total, tenant_id
  )
  SELECT
    t.invoice_number, t.invoice_date, t.week_start, t.period_end,
    t.pre, t.minus, t.plus, t.pre - t.minus + t.plus, v_tenant
  FROM (
    SELECT
      s.invoice_number, s.invoice_date, s.week_start, s.period_end,
      sum(s.amount_total) AS pre,
      coalesce((SELECT -sum(a.adjustment_amount) FROM demo_adj a
                WHERE a.invoice_number = s.invoice_number AND a.adjustment_amount < 0), 0) AS minus,
      coalesce((SELECT sum(a.adjustment_amount) FROM demo_adj a
                WHERE a.invoice_number = s.invoice_number AND a.adjustment_amount > 0), 0) AS plus
    FROM demo_service s
    GROUP BY s.invoice_number, s.invoice_date, s.week_start, s.period_end
  ) AS t
  ON CONFLICT DO NOTHING;

  -- -------------------------------------------------------------------------
  -- Driver payslips: parcels x tour rate, plus bonuses, minus deductions
  -- -------------------------------------------------------------------------

  INSERT INTO public.payslips (
    driver_id, invoice_number, invoice_date, period_start, period_end, operator_id,
    gross_pay, deductions, net_pay, generated_at, tenant_id
  )
  SELECT
    p.driver_id, p.invoice_number, p.invoice_date, p.week_start, p.period_end, p.operator_id,
    p.gross, p.ded, p.gross - p.ded,
    p.invoice_date + TIME '10:00',
    v_tenant
  FROM (
    SELECT
      d.driver_id, d.invoice_number, d.invoice_date, d.week_start, d.period_end, d.operator_id,
      round(sum(d.regular_qty + d.packet_qty + d.collection_qty) * (0.90 + (d.n % 3) * 0.05), 2)
        + coalesce((SELECT sum(a.adjustment_amount) FROM demo_adj a
                    WHERE a.invoice_number = d.invoice_number AND a.operator_id = d.operator_id
                      AND a.adjustment_amount > 0), 0) AS gross,
      coalesce((SELECT -sum(a.adjustment_amount) FROM demo_adj a
                WHERE a.invoice_number = d.invoice_number AND a.operator_id = d.operator_id
                  AND a.adjustment_amount < 0), 0) AS ded
    FROM demo_daily d
    GROUP BY d.driver_id, d.invoice_number, d.invoice_date, d.week_start, d.period_end,
             d.operator_id, d.n
  ) AS p
  ON CONFLICT DO NOTHING;

  -- -------------------------------------------------------------------------
  -- Company expenses: 4 without reclaimable VAT, 4 with 20% VAT
  -- amount is the net figure; vat_amount = amount x 20%, as the Expenses page does.
  -- -------------------------------------------------------------------------

  INSERT INTO public.internal_expenses (
    id, category, amount, description, reclaimable_vat, vat_amount, date, status, tenant_id
  )
  VALUES
    ('e0000000-0000-4000-8000-000000000001', 'Insurance',           1850.00, 'Fleet goods-in-transit insurance (quarterly)', false,   0.00, DATE '2026-08-05', 'Claimed',   v_tenant),
    ('e0000000-0000-4000-8000-000000000002', 'Rent',                 950.00, 'Depot parking bay rental',                     false,   0.00, DATE '2026-09-01', 'Claimed',   v_tenant),
    ('e0000000-0000-4000-8000-000000000003', 'Travel',               186.40, 'Rail fares for depot meetings',                false,   0.00, DATE '2026-10-14', 'Submitted', v_tenant),
    ('e0000000-0000-4000-8000-000000000004', 'Legal',                420.00, 'Contract review (VAT-exempt adviser)',         false,   0.00, DATE '2026-11-07', 'Submitted', v_tenant),
    ('e0000000-0000-4000-8000-000000000005', 'Driver Fuel',          640.00, 'Fuel cards top-up',                            true,  128.00, DATE '2026-08-22', 'Claimed',   v_tenant),
    ('e0000000-0000-4000-8000-000000000006', 'Vehicle Maintenance',  385.00, 'Van service and two tyres',                    true,   77.00, DATE '2026-09-18', 'Claimed',   v_tenant),
    ('e0000000-0000-4000-8000-000000000007', 'Equipment',            240.00, 'Handheld scanner replacement',                 true,   48.00, DATE '2026-10-09', 'Submitted', v_tenant),
    ('e0000000-0000-4000-8000-000000000008', 'Software',              96.00, 'Route planning subscription',                  true,   19.20, DATE '2026-11-03', 'Submitted', v_tenant)
  ON CONFLICT DO NOTHING;

  DROP TABLE IF EXISTS pg_temp.demo_adj;
  DROP TABLE IF EXISTS pg_temp.demo_service;
  DROP TABLE IF EXISTS pg_temp.demo_daily;

  RAISE NOTICE 'Demo data seeded.';
END
$$;
