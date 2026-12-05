-- Driver storage footprint
--
-- Run these in the Supabase SQL editor (Dashboard > SQL Editor). They are
-- read-only SELECTs. Run each query on its own.
--
-- Placeholder: replace PASTE-DRIVER-ID-HERE with a driver_profiles.id
-- (use find and replace; it appears in queries 2, 3 and 4). Query 1 needs no
-- placeholder and helps you pick a driver with all documents uploaded.
--
-- There are 4 queries:
--   1. Candidate drivers: every driver with their file count and total file
--      size, most complete first.
--   2. Database rows: row count and estimated bytes per table for one driver,
--      plus a TOTAL row.
--   3. Uploaded files: every file stored for one driver, with its size.
--   4. File totals: file count and bytes per bucket for one driver, plus a
--      TOTAL row.
--
-- Driver footprint = TOTAL bytes from query 2 + TOTAL bytes from query 4.
--
-- Row bytes come from pg_column_size(row), which measures the stored row data.
-- It does not include index space or per-page overhead, so treat it as a
-- lower bound. File bytes come from storage.objects.metadata->>'size'.
--
-- How rows link to a driver:
--   driver_profiles.id        driver_rates, driver_training_progress,
--                             incidents (and their incident_comments), payslips
--   driver_profiles.user_id   auth.users, onboarding_sessions, user_roles,
--                             notification_settings, notifications,
--                             activity_logs
--   driver_profiles.operator_id   WEEKLY_PAY, DAILY_PAY_QTY,
--                             DAILY_PAY_SUMMARY, ADJUSTMENT_DETAIL
--
-- How files link to a driver:
--   driver-documents/{user_id}/...   onboarding uploads (licence, passport, photo)
--   driver-documents/{driver id}/... profile copies and admin replacements
--   delivery-files/{user_id}/...     incident photos


-- ---------------------------------------------------------------------------
-- 1. Candidate drivers
-- ---------------------------------------------------------------------------

SELECT
  dp.id AS driver_id,
  dp.name,
  dp.email,
  count(o.id) AS file_count,
  coalesce(sum((o.metadata->>'size')::bigint), 0) AS file_bytes,
  pg_size_pretty(coalesce(sum((o.metadata->>'size')::bigint), 0)) AS file_size
FROM public.driver_profiles dp
LEFT JOIN storage.objects o
  ON (
       o.bucket_id = 'driver-documents'
       AND (o.name LIKE dp.user_id::text || '/%' OR o.name LIKE dp.id::text || '/%')
     )
  OR (
       o.bucket_id = 'delivery-files'
       AND o.name LIKE dp.user_id::text || '/%'
     )
GROUP BY dp.id, dp.name, dp.email
ORDER BY file_count DESC, file_bytes DESC;


-- ---------------------------------------------------------------------------
-- 2. Database rows for one driver
-- ---------------------------------------------------------------------------

WITH d AS (
  SELECT id, user_id, operator_id
  FROM public.driver_profiles
  WHERE id = 'PASTE-DRIVER-ID-HERE'::uuid
),
driver_rows AS (
  SELECT 'public.driver_profiles' AS table_name, pg_column_size(t.*) AS bytes
  FROM public.driver_profiles t JOIN d ON t.id = d.id

  UNION ALL
  SELECT 'auth.users', pg_column_size(t.*)
  FROM auth.users t JOIN d ON t.id = d.user_id

  UNION ALL
  SELECT 'public.onboarding_sessions', pg_column_size(t.*)
  FROM public.onboarding_sessions t JOIN d ON t.user_id = d.user_id

  UNION ALL
  SELECT 'public.user_roles', pg_column_size(t.*)
  FROM public.user_roles t JOIN d ON t.user_id = d.user_id

  UNION ALL
  SELECT 'public.notification_settings', pg_column_size(t.*)
  FROM public.notification_settings t JOIN d ON t.user_id = d.user_id

  UNION ALL
  SELECT 'public.notifications', pg_column_size(t.*)
  FROM public.notifications t JOIN d ON d.user_id IN (t.recipient_id, t.sender_id)

  UNION ALL
  SELECT 'public.activity_logs', pg_column_size(t.*)
  FROM public.activity_logs t JOIN d ON t.user_id = d.user_id

  UNION ALL
  SELECT 'public.driver_rates', pg_column_size(t.*)
  FROM public.driver_rates t JOIN d ON t.driver_id = d.id

  UNION ALL
  SELECT 'public.driver_training_progress', pg_column_size(t.*)
  FROM public.driver_training_progress t JOIN d ON t.driver_id = d.id

  UNION ALL
  SELECT 'public.incidents', pg_column_size(t.*)
  FROM public.incidents t JOIN d ON t.driver_id = d.id

  UNION ALL
  SELECT 'public.incident_comments', pg_column_size(c.*)
  FROM public.incident_comments c
  JOIN public.incidents i ON i.id = c.incident_id
  JOIN d ON i.driver_id = d.id

  UNION ALL
  SELECT 'public.payslips', pg_column_size(t.*)
  FROM public.payslips t JOIN d ON t.driver_id = d.id

  UNION ALL
  SELECT 'public.WEEKLY_PAY', pg_column_size(t.*)
  FROM public."WEEKLY_PAY" t JOIN d ON t.operator_id = d.operator_id

  UNION ALL
  SELECT 'public.DAILY_PAY_QTY', pg_column_size(t.*)
  FROM public."DAILY_PAY_QTY" t JOIN d ON t.operator_id = d.operator_id

  UNION ALL
  SELECT 'public.DAILY_PAY_SUMMARY', pg_column_size(t.*)
  FROM public."DAILY_PAY_SUMMARY" t JOIN d ON t.operator_id = d.operator_id

  UNION ALL
  SELECT 'public.ADJUSTMENT_DETAIL', pg_column_size(t.*)
  FROM public."ADJUSTMENT_DETAIL" t JOIN d ON t.operator_id = d.operator_id
)
SELECT
  coalesce(table_name, 'TOTAL') AS table_name,
  count(*) AS row_count,
  sum(bytes) AS bytes,
  pg_size_pretty(sum(bytes)) AS size
FROM driver_rows
GROUP BY GROUPING SETS ((table_name), ())
ORDER BY (table_name IS NULL), sum(bytes) DESC;


-- ---------------------------------------------------------------------------
-- 3. Uploaded files for one driver
-- ---------------------------------------------------------------------------

WITH d AS (
  SELECT id, user_id
  FROM public.driver_profiles
  WHERE id = 'PASTE-DRIVER-ID-HERE'::uuid
)
SELECT
  o.bucket_id,
  o.name,
  o.metadata->>'mimetype' AS mime_type,
  (o.metadata->>'size')::bigint AS bytes,
  pg_size_pretty((o.metadata->>'size')::bigint) AS size,
  o.created_at
FROM storage.objects o
JOIN d
  ON (
       o.bucket_id = 'driver-documents'
       AND (o.name LIKE d.user_id::text || '/%' OR o.name LIKE d.id::text || '/%')
     )
  OR (
       o.bucket_id = 'delivery-files'
       AND o.name LIKE d.user_id::text || '/%'
     )
ORDER BY o.bucket_id, o.name;


-- ---------------------------------------------------------------------------
-- 4. File totals for one driver
-- ---------------------------------------------------------------------------

WITH d AS (
  SELECT id, user_id
  FROM public.driver_profiles
  WHERE id = 'PASTE-DRIVER-ID-HERE'::uuid
),
files AS (
  SELECT o.bucket_id, (o.metadata->>'size')::bigint AS bytes
  FROM storage.objects o
  JOIN d
    ON (
         o.bucket_id = 'driver-documents'
         AND (o.name LIKE d.user_id::text || '/%' OR o.name LIKE d.id::text || '/%')
       )
    OR (
         o.bucket_id = 'delivery-files'
         AND o.name LIKE d.user_id::text || '/%'
       )
)
SELECT
  coalesce(bucket_id, 'TOTAL') AS bucket_id,
  count(*) AS file_count,
  coalesce(sum(bytes), 0) AS bytes,
  pg_size_pretty(coalesce(sum(bytes), 0)) AS size
FROM files
GROUP BY GROUPING SETS ((bucket_id), ())
ORDER BY (bucket_id IS NULL), bucket_id;
