-- Demo data for screenshots: four months of trading, January - April 2026.
--
-- Run in the Supabase SQL editor after the setup scripts. Insert only.
-- Re-running is safe: fixed ids and ON CONFLICT DO NOTHING mean a second
-- run adds nothing new.
--
-- Target company: set v_tenant below to a tenants.id. Left as NULL, the
-- oldest active tenant is used.
--
-- Driver logins: this script leaves driver_profiles.user_id null. Afterwards
-- run demo_logins.mjs (same folder) from the project root:
--   node "supabase/4 - demo data/demo_logins.mjs"
-- It creates each driver's Auth account through the admin API, adds the
-- driver role in user_roles, then links driver_profiles.user_id.
-- The accounts have no password set.
--
-- What it inserts (all on the target tenant):
--   10 driver_profiles      DX9001-DX9010 on tours WB61-WB70, each with a
--                           National Insurance number and passport number.
--                           No logins (user_id is null), no document uploads.
--   10 tour_rates           driver pay per parcel for each tour.
--   16 invoices             weekly Yodel invoices, weeks starting 5 Jan to
--                           20 Apr 2026 (2026W02-2026W17). net_total is the
--                           line items plus every adjustment; VAT is 20%.
--   DAILY_PAY_SUMMARY       invoice line items: per driver per working day,
--                           split into Regular Delivery, Packet and
--                           AdHoc/Scheduled Collections.
--   DAILY_PAY_QTY           one row per driver per working day (Mon-Sat,
--                           with occasional days off).
--   WEEKLY_PAY              one row per driver per invoice.
--   ADJUSTMENT_DETAIL       driver adjustments (premium payments, late
--                           delivery penalties, KPI deductions, lost parcel
--                           charges) and company adjustments with no
--                           operator (weekly fuel surcharge, a service
--                           credit, a damage recharge, a Q1 volume rebate).
--   ADJUSTMENT_SUMMARY      one row per invoice; post_adj_total = net_total.
--   payslips                one per driver per invoice (160).
--   15 internal_expenses    all VAT-reclaimable at 20%, spread Jan - Apr.
--                           Gross = amount + vat_amount.
--   1 incident              van reversing damage on tour WB65, 12 Feb,
--                           with 3 admin comments. It ties to the damage
--                           recharge on invoice YD-DEMO-2026W08 and the
--                           bodywork repair expense on 3 Mar.
--
-- Invoices carry no payment status; they are for the financial calculations.
-- Quantities come from hashtext(), not random(), so every run produces the
-- same figures.

DO $$
DECLARE
  v_tenant uuid := '21d9cfda-9c1e-458f-a65d-06a41238cb87';
  -- set to a tenants.id, or leave NULL for the oldest active tenant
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
    national_insurance, passport_number,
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
    v.ni,
    v.passport,
    'DX90' || lpad(v.n::text, 2, '0'),
    true,
    TIMESTAMPTZ '2025-12-01 09:00+00' + (v.n || ' days')::interval,
    true,
    v_tenant
  FROM (VALUES
    (1,  'James',  'Okafor',    '14 Wilmslow Road',     'Manchester', 'M14 5TQ', 'AB284617C', '533918274'),
    (2,  'Sophie', 'Hughes',    '8 Ashton Old Road',    'Manchester', 'M12 6LP', 'CE519372A', '547120693'),
    (3,  'Daniel', 'Kowalski',  '22 Stockport Road',    'Manchester', 'M13 0AF', 'HJ736015B', '561834027'),
    (4,  'Aisha',  'Rahman',    '5 Cheetham Hill Road', 'Manchester', 'M8 8EP',  'KL190428D', '528406159'),
    (5,  'Liam',   'Brennan',   '60 Princess Road',     'Manchester', 'M15 5AS', 'MP647283A', '539761842'),
    (6,  'Priya',  'Patel',     '31 Oldham Road',       'Manchester', 'M40 7LD', 'RS308951C', '552018376'),
    (7,  'Marcus', 'Johnson',   '19 Bury New Road',     'Salford',    'M7 4FL',  'TW825164B', '544897213'),
    (8,  'Ewa',    'Nowak',     '3 Eccles New Road',    'Salford',    'M5 4UP',  'WX463097D', '560325481'),
    (9,  'Tom',    'Fletcher',  '47 Chorley Road',      'Swinton',    'M27 4AF', 'EH952310A', '531679054'),
    (10, 'Kwame',  'Mensah',    '12 Hyde Road',         'Manchester', 'M18 7LN', 'PR071846B', '549283617')
  ) AS v(n, fn, sn, a1, town, pc, ni, passport)
  ON CONFLICT (id) DO UPDATE SET
    national_insurance = coalesce(public.driver_profiles.national_insurance, EXCLUDED.national_insurance),
    passport_number    = coalesce(public.driver_profiles.passport_number, EXCLUDED.passport_number);

  -- -------------------------------------------------------------------------
  -- Driver pay per parcel, by tour
  -- -------------------------------------------------------------------------

  INSERT INTO public.tour_rates (tenant_id, tour_id, rate, effective_date)
  SELECT v_tenant, 'WB' || (60 + n), 0.90 + (n % 3) * 0.05, DATE '2025-12-01'
  FROM generate_series(1, 10) AS n
  ON CONFLICT DO NOTHING;

  -- -------------------------------------------------------------------------
  -- Working data: one row per driver per working day
  -- Volumes run high after the Christmas peak, dip through February and
  -- build again through March and April.
  -- Liam Brennan (n = 5) always works 12 Feb, the day of the incident.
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
    80 + abs((w.week_start - DATE '2026-01-05') / 7 - 6) * 2
       + (hashtext(n || 'r' || (w.week_start + dd)) & 2147483647) % 45 AS regular_qty,
    12 + (hashtext(n || 'p' || (w.week_start + dd)) & 2147483647) % 20 AS packet_qty,
    2  + (hashtext(n || 'c' || (w.week_start + dd)) & 2147483647) % 9  AS collection_qty,
    (hashtext(n || 'u' || (w.week_start + dd)) & 2147483647) % 3       AS unpaid_qty
  FROM (
    SELECT gs::date AS week_start
    FROM generate_series(DATE '2026-01-05', DATE '2026-04-20', interval '7 days') AS gs
  ) AS w
  CROSS JOIN generate_series(1, 10) AS n
  CROSS JOIN generate_series(0, 5) AS dd
  WHERE (hashtext(n || 'off' || (w.week_start + dd)) & 2147483647) % 9 <> 0
     OR (n = 5 AND w.week_start + dd = DATE '2026-02-12');

  -- Invoice line items: what Yodel pays the DSP per service group per day.
  DROP TABLE IF EXISTS pg_temp.demo_service;
  CREATE TEMP TABLE demo_service AS
  SELECT
    d.*,
    s.service_group,
    s.qty_total,
    s.qty_unpaid,
    s.qty_total - s.qty_unpaid                      AS qty_paid,
    round((s.qty_total - s.qty_unpaid) * s.rate, 2) AS amount_total
  FROM demo_daily d
  CROSS JOIN LATERAL (VALUES
    ('Regular Delivery',            d.regular_qty,    d.unpaid_qty, 1.18),
    ('Packet',                      d.packet_qty,     0,            0.62),
    ('AdHoc/Scheduled Collections', d.collection_qty, 0,            1.45)
  ) AS s(service_group, qty_total, qty_unpaid, rate);

  DROP TABLE IF EXISTS pg_temp.demo_inv;
  CREATE TEMP TABLE demo_inv AS
  SELECT invoice_number, invoice_date, week_start, period_end,
         sum(amount_total) AS pre
  FROM demo_service
  GROUP BY invoice_number, invoice_date, week_start, period_end;

  -- -------------------------------------------------------------------------
  -- Invoice adjustments
  -- Driver adjustments carry an operator_id and flow through to payslips.
  -- Company adjustments have no operator_id and stay with the DSP.
  -- -------------------------------------------------------------------------

  DROP TABLE IF EXISTS pg_temp.demo_adj;
  CREATE TEMP TABLE demo_adj (
    invoice_number    text,
    invoice_date      date,
    week_start        date,
    period_end        date,
    adjustment_date   date,
    operator_id       text,
    tour              text,
    parcel_id         text,
    adjustment_type   text,
    adjustment_amount numeric,
    description       text
  );

  INSERT INTO demo_adj
  SELECT DISTINCT ON (invoice_number, operator_id, adjustment_type)
    invoice_number, invoice_date, week_start, period_end, working_day,
    operator_id, tour, parcel_id, adjustment_type, adjustment_amount, description
  FROM (
    SELECT d.*, NULL::text AS parcel_id,
           'Premium Operating Payment' AS adjustment_type, 30.00::numeric AS adjustment_amount,
           'Extra drops covering a neighbouring tour' AS description
    FROM demo_daily d
    WHERE (hashtext(d.n || 'pop' || d.invoice_number) & 2147483647) % 5 = 0
    UNION ALL
    SELECT d.*, NULL,
           'Late Delivery Penalty', -12.50,
           'Parcels delivered outside the promised time window'
    FROM demo_daily d
    WHERE (hashtext(d.n || 'late' || d.invoice_number) & 2147483647) % 6 = 0
    UNION ALL
    SELECT d.*, NULL,
           'Failed KPI / Obligations Deduction', -20.00,
           'Missed first-time delivery target'
    FROM demo_daily d
    WHERE (hashtext(d.n || 'kpi' || d.invoice_number) & 2147483647) % 10 = 0
    UNION ALL
    SELECT d.*,
           'JJD000' || lpad((hashtext(d.n || 'pid' || d.invoice_number) & 2147483647)::text, 10, '0'),
           'Lost Parcel Charge',
           -(12.99 + (hashtext(d.n || 'lpv' || d.invoice_number) & 2147483647) % 25),
           'Parcel scanned as delivered, customer reported not received'
    FROM demo_daily d
    WHERE (hashtext(d.n || 'lost' || d.invoice_number) & 2147483647) % 17 = 0
  ) AS a
  ORDER BY invoice_number, operator_id, adjustment_type,
           hashtext(a.n || 'day' || a.working_day);

  -- Weekly fuel surcharge as a percentage of the line items, easing each month.
  INSERT INTO demo_adj
  SELECT i.invoice_number, i.invoice_date, i.week_start, i.period_end, i.period_end,
         NULL, NULL, NULL,
         'Fuel Surcharge',
         round(i.pre * f.pct, 2),
         'Fuel surcharge at ' || to_char(f.pct * 100, 'FM0.0') || '% of delivery and collection charges'
  FROM demo_inv i
  JOIN (VALUES (1, 0.035), (2, 0.032), (3, 0.030), (4, 0.028)) AS f(m, pct)
    ON f.m = extract(month FROM i.week_start);

  -- One-off company adjustments.
  INSERT INTO demo_adj
  SELECT i.invoice_number, i.invoice_date, i.week_start, i.period_end, i.period_end,
         NULL, NULL, NULL,
         o.adjustment_type, o.adjustment_amount, o.description
  FROM demo_inv i
  JOIN (VALUES
    ('YD-DEMO-2026W04', 'Service Credit',                     64.80,
       'Credit for Packet items underpaid on YD-DEMO-2026W03 (rate table error)'),
    ('YD-DEMO-2026W08', 'Customer Property Damage Recharge', -150.00,
       'Gatepost damage, Burton Road M20, tour WB65 (DX9005) on 12 Feb 2026'),
    ('YD-DEMO-2026W13', 'Quarterly Volume Rebate',            275.00,
       'Q1 2026 volume tier rebate')
  ) AS o(invoice_number, adjustment_type, adjustment_amount, description)
    ON o.invoice_number = i.invoice_number;

  -- -------------------------------------------------------------------------
  -- Invoices (parent of every pay table)
  -- net_total = line items + all adjustments; gross = net + 20% VAT.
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
      i.invoice_number, i.invoice_date, i.week_start, i.period_end,
      i.pre + coalesce((SELECT sum(a.adjustment_amount) FROM demo_adj a
                        WHERE a.invoice_number = i.invoice_number), 0) AS net
    FROM demo_inv i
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
  SELECT invoice_number, invoice_date, week_start, period_end, adjustment_date,
         operator_id, tour, parcel_id, adjustment_type, adjustment_amount, description, v_tenant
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
      i.invoice_number, i.invoice_date, i.week_start, i.period_end, i.pre,
      coalesce((SELECT -sum(a.adjustment_amount) FROM demo_adj a
                WHERE a.invoice_number = i.invoice_number AND a.adjustment_amount < 0), 0) AS minus,
      coalesce((SELECT sum(a.adjustment_amount) FROM demo_adj a
                WHERE a.invoice_number = i.invoice_number AND a.adjustment_amount > 0), 0) AS plus
    FROM demo_inv i
  ) AS t
  ON CONFLICT DO NOTHING;

  -- -------------------------------------------------------------------------
  -- Driver payslips: parcels x tour rate, plus the driver's positive
  -- adjustments, minus the driver's negative ones. Company adjustments
  -- (no operator_id) are not passed on to drivers.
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
  -- Company expenses, January - April 2026. All VAT-reclaimable.
  -- amount is the net figure; vat_amount = amount x 20%, as the Expenses
  -- page does; gross = amount + vat_amount.
  -- Jan - Mar went on the Q1 VAT return (Claimed); April is still Submitted.
  -- -------------------------------------------------------------------------

  INSERT INTO public.internal_expenses (
    id, category, amount, description, reclaimable_vat, vat_amount, date, status, tenant_id
  )
  VALUES
    ('e0000000-0000-4000-8000-000000000101', 'Equipment',            142.50, 'Phone mounts and in-van chargers for all 10 vans',                    true,  28.50, DATE '2026-01-12', 'Claimed',   v_tenant),
    ('e0000000-0000-4000-8000-000000000102', 'Software',              96.00, 'Route planning subscription (January)',                               true,  19.20, DATE '2026-01-21', 'Claimed',   v_tenant),
    ('e0000000-0000-4000-8000-000000000103', 'Vehicle Maintenance',  189.00, 'Interim service, van on tour WB62',                                   true,  37.80, DATE '2026-01-27', 'Claimed',   v_tenant),
    ('e0000000-0000-4000-8000-000000000104', 'Driver Fuel',         1410.00, 'Fuel card top-up (January)',                                          true, 282.00, DATE '2026-01-29', 'Claimed',   v_tenant),
    ('e0000000-0000-4000-8000-000000000105', 'Equipment',            318.00, 'Two replacement handheld scanners',                                   true,  63.60, DATE '2026-02-06', 'Claimed',   v_tenant),
    ('e0000000-0000-4000-8000-000000000106', 'Software',              96.00, 'Route planning subscription (February)',                              true,  19.20, DATE '2026-02-18', 'Claimed',   v_tenant),
    ('e0000000-0000-4000-8000-000000000107', 'Driver Fuel',         1380.00, 'Fuel card top-up (February)',                                         true, 276.00, DATE '2026-02-24', 'Claimed',   v_tenant),
    ('e0000000-0000-4000-8000-000000000108', 'Vehicle Maintenance',  412.50, 'Bodywork repair, van on tour WB65: rear bumper and light cluster after the 12 Feb reversing incident', true, 82.50, DATE '2026-03-03', 'Claimed', v_tenant),
    ('e0000000-0000-4000-8000-000000000109', 'Vehicle Maintenance',  344.00, 'Four tyres, van on tour WB68',                                        true,  68.80, DATE '2026-03-11', 'Claimed',   v_tenant),
    ('e0000000-0000-4000-8000-000000000110', 'Software',              96.00, 'Route planning subscription (March)',                                 true,  19.20, DATE '2026-03-18', 'Claimed',   v_tenant),
    ('e0000000-0000-4000-8000-000000000111', 'Driver Fuel',         1295.00, 'Fuel card top-up (March)',                                            true, 259.00, DATE '2026-03-26', 'Claimed',   v_tenant),
    ('e0000000-0000-4000-8000-000000000112', 'Equipment',            226.80, 'Hi-vis jackets and two sack trucks',                                  true,  45.36, DATE '2026-04-08', 'Submitted', v_tenant),
    ('e0000000-0000-4000-8000-000000000113', 'Vehicle Maintenance',  264.00, 'MOT and full service, van on tour WB61',                              true,  52.80, DATE '2026-04-15', 'Submitted', v_tenant),
    ('e0000000-0000-4000-8000-000000000114', 'Software',              96.00, 'Route planning subscription (April)',                                 true,  19.20, DATE '2026-04-20', 'Submitted', v_tenant),
    ('e0000000-0000-4000-8000-000000000115', 'Driver Fuel',         1340.00, 'Fuel card top-up (April)',                                            true, 268.00, DATE '2026-04-28', 'Submitted', v_tenant)
  ON CONFLICT DO NOTHING;

  -- -------------------------------------------------------------------------
  -- Incident: Liam Brennan (DX9005, tour WB65), Thursday 12 Feb 2026.
  -- Yodel recharges the gatepost on invoice YD-DEMO-2026W08; the van repair
  -- is expense ...0108 on 3 Mar.
  -- -------------------------------------------------------------------------

  INSERT INTO public.incidents (
    id, driver_id, description, photo_url, created_at, tenant_id,
    status, reviewed_by, reviewed_at, resolved_at
  )
  VALUES (
    'f0000000-0000-4000-8000-000000000001',
    'd0000000-0000-4000-8000-000000000005',
    'Reversing out of a narrow driveway on Burton Road, Didsbury (M20) the van clipped the customer''s gatepost. '
      || 'Rear nearside bumper and light cluster damaged, gatepost cracked. No injuries. '
      || 'Photos taken and details exchanged with the customer.',
    NULL,
    TIMESTAMPTZ '2026-02-12 14:35+00',
    v_tenant,
    'resolved',
    NULL,
    TIMESTAMPTZ '2026-02-13 09:15+00',
    TIMESTAMPTZ '2026-03-04 16:00+00'
  )
  ON CONFLICT DO NOTHING;

  INSERT INTO public.incident_comments (
    id, incident_id, tenant_id, user_id, commenter_role, comment, created_at
  )
  VALUES
    ('f1000000-0000-4000-8000-000000000001', 'f0000000-0000-4000-8000-000000000001', v_tenant, NULL, 'admin',
     'Acknowledged. Van on WB65 is still roadworthy; bodywork booked with Didsbury Commercials for 3 Mar.',
     TIMESTAMPTZ '2026-02-13 09:20+00'),
    ('f1000000-0000-4000-8000-000000000002', 'f0000000-0000-4000-8000-000000000001', v_tenant, NULL, 'admin',
     'Yodel have recharged the customer''s gatepost repair: -£150.00 on invoice YD-DEMO-2026W08. Absorbed by the company, not deducted from Liam.',
     TIMESTAMPTZ '2026-02-26 11:00+00'),
    ('f1000000-0000-4000-8000-000000000003', 'f0000000-0000-4000-8000-000000000001', v_tenant, NULL, 'admin',
     'Bumper and rear light replaced on 3 Mar, £412.50 + VAT, logged under expenses. Closing this incident.',
     TIMESTAMPTZ '2026-03-04 16:00+00')
  ON CONFLICT DO NOTHING;

  DROP TABLE IF EXISTS pg_temp.demo_adj;
  DROP TABLE IF EXISTS pg_temp.demo_inv;
  DROP TABLE IF EXISTS pg_temp.demo_service;
  DROP TABLE IF EXISTS pg_temp.demo_daily;

  RAISE NOTICE 'Demo data seeded.';
END
$$;
