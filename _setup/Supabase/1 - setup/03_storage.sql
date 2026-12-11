-- Storage buckets and object policies.
-- Run after supabase/1 - setup/01_schema.sql. The helpers
-- is_master_admin(), has_any_role(), check_user_role(), and auth.uid()
-- must already exist. This file does not read seed data, so it can run
-- before or after supabase/1 - setup/02_seed.sql.
--
-- It creates two empty buckets and policies on storage.objects.
-- It does not insert files, sample objects, or secrets.
-- Account scripts live in supabase/2 - users and are not part of this file.
--
-- Re-running is safe: bucket rows are upserted, and each policy is
-- dropped and created again. No storage.objects rows are written.
--
-- service_role uploads (upload-hr-driver-document, create-driver-account)
-- bypass these policies. Browser uploads and createSignedUrl do not.

-- ---------------------------------------------------------------------------
-- Row level security on storage.objects
--
-- Hosted Supabase already enables RLS here. Enable it only when the table
-- exists and RLS is off. A missing privilege is reported and skipped.
-- ---------------------------------------------------------------------------

DO $$
BEGIN
  IF to_regclass('storage.objects') IS NULL THEN
    RAISE NOTICE 'storage.objects is not present; skipped enabling RLS';
    RETURN;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'storage'
      AND c.relname = 'objects'
      AND c.relrowsecurity
  ) THEN
    RAISE NOTICE 'storage.objects already has RLS enabled';
    RETURN;
  END IF;

  BEGIN
    EXECUTE 'ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY';
  EXCEPTION
    WHEN insufficient_privilege THEN
      RAISE NOTICE 'Could not enable RLS on storage.objects: %', SQLERRM;
  END;
END
$$;

-- ---------------------------------------------------------------------------
-- Bucket: driver-documents (private)
--
-- Licenses, passports, and photos. The app reads them with
-- createSignedUrl, so the bucket stays private (public = false).
-- Paths used by the app:
--   {auth.uid()}/...                          OnboardingFormOwn
--   {driver_profiles.id}/...                  profile copies and admin
--                                             replacements (signed on
--                                             ProfileScreen)
--   {caller id}/draft-...                     HR edge function, service role
-- ---------------------------------------------------------------------------

INSERT INTO storage.buckets (id, name, public)
VALUES ('driver-documents', 'driver-documents', false)
ON CONFLICT (id) DO UPDATE
SET
  name = EXCLUDED.name,
  public = EXCLUDED.public;

-- master_admin: select, insert, update, delete

DROP POLICY IF EXISTS driver_documents_master_admin_select ON storage.objects;
CREATE POLICY driver_documents_master_admin_select
ON storage.objects
FOR SELECT
TO authenticated
USING (
  bucket_id = 'driver-documents'
  AND (SELECT public.is_master_admin())
);

DROP POLICY IF EXISTS driver_documents_master_admin_insert ON storage.objects;
CREATE POLICY driver_documents_master_admin_insert
ON storage.objects
FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'driver-documents'
  AND (SELECT public.is_master_admin())
);

DROP POLICY IF EXISTS driver_documents_master_admin_update ON storage.objects;
CREATE POLICY driver_documents_master_admin_update
ON storage.objects
FOR UPDATE
TO authenticated
USING (
  bucket_id = 'driver-documents'
  AND (SELECT public.is_master_admin())
)
WITH CHECK (
  bucket_id = 'driver-documents'
  AND (SELECT public.is_master_admin())
);

DROP POLICY IF EXISTS driver_documents_master_admin_delete ON storage.objects;
CREATE POLICY driver_documents_master_admin_delete
ON storage.objects
FOR DELETE
TO authenticated
USING (
  bucket_id = 'driver-documents'
  AND (SELECT public.is_master_admin())
);

-- tenant admin and hr: select, insert, update (DriverManagement,
-- OnboardingApplications). Upsert needs select as well as insert/update.

DROP POLICY IF EXISTS driver_documents_admin_hr_select ON storage.objects;
CREATE POLICY driver_documents_admin_hr_select
ON storage.objects
FOR SELECT
TO authenticated
USING (
  bucket_id = 'driver-documents'
  AND (SELECT public.has_any_role(ARRAY['admin'::public.app_role, 'hr'::public.app_role]))
);

DROP POLICY IF EXISTS driver_documents_admin_hr_insert ON storage.objects;
CREATE POLICY driver_documents_admin_hr_insert
ON storage.objects
FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'driver-documents'
  AND (SELECT public.has_any_role(ARRAY['admin'::public.app_role, 'hr'::public.app_role]))
);

DROP POLICY IF EXISTS driver_documents_admin_hr_update ON storage.objects;
CREATE POLICY driver_documents_admin_hr_update
ON storage.objects
FOR UPDATE
TO authenticated
USING (
  bucket_id = 'driver-documents'
  AND (SELECT public.has_any_role(ARRAY['admin'::public.app_role, 'hr'::public.app_role]))
)
WITH CHECK (
  bucket_id = 'driver-documents'
  AND (SELECT public.has_any_role(ARRAY['admin'::public.app_role, 'hr'::public.app_role]))
);

-- driver and onboarding: own prefix only.
-- Applicants upload before they have the driver role, and that role row
-- has no tenant_id, so has_any_role() does not match them.
-- check_user_role('onboarding') covers OnboardingFormOwn.
-- Drivers keep the same prefix after approval.
-- ProfileScreen also signs files copied under driver_profiles.id;
-- that extra select is limited to the caller's own profile id.

DROP POLICY IF EXISTS driver_documents_driver_select ON storage.objects;
CREATE POLICY driver_documents_driver_select
ON storage.objects
FOR SELECT
TO authenticated
USING (
  bucket_id = 'driver-documents'
  AND (
    (
      (
        (SELECT public.has_any_role(ARRAY['driver'::public.app_role]))
        OR (SELECT public.check_user_role('onboarding'::public.app_role))
      )
      AND (
        (storage.foldername(name))[1] = (SELECT auth.uid())::text
        OR (
          (storage.foldername(name))[1] = 'onboarding-documents'
          AND (storage.foldername(name))[2] = (SELECT auth.uid())::text
        )
      )
    )
    OR (
      (SELECT public.has_any_role(ARRAY['driver'::public.app_role]))
      AND (storage.foldername(name))[1] IN (
        SELECT dp.id::text
        FROM public.driver_profiles dp
        WHERE dp.user_id = (SELECT auth.uid())
      )
    )
  )
);

DROP POLICY IF EXISTS driver_documents_driver_insert ON storage.objects;
CREATE POLICY driver_documents_driver_insert
ON storage.objects
FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'driver-documents'
  AND (
    (SELECT public.has_any_role(ARRAY['driver'::public.app_role]))
    OR (SELECT public.check_user_role('onboarding'::public.app_role))
  )
  AND (
    (storage.foldername(name))[1] = (SELECT auth.uid())::text
    OR (
      (storage.foldername(name))[1] = 'onboarding-documents'
      AND (storage.foldername(name))[2] = (SELECT auth.uid())::text
    )
  )
);

DROP POLICY IF EXISTS driver_documents_driver_update ON storage.objects;
CREATE POLICY driver_documents_driver_update
ON storage.objects
FOR UPDATE
TO authenticated
USING (
  bucket_id = 'driver-documents'
  AND (
    (SELECT public.has_any_role(ARRAY['driver'::public.app_role]))
    OR (SELECT public.check_user_role('onboarding'::public.app_role))
  )
  AND (
    (storage.foldername(name))[1] = (SELECT auth.uid())::text
    OR (
      (storage.foldername(name))[1] = 'onboarding-documents'
      AND (storage.foldername(name))[2] = (SELECT auth.uid())::text
    )
  )
)
WITH CHECK (
  bucket_id = 'driver-documents'
  AND (
    (SELECT public.has_any_role(ARRAY['driver'::public.app_role]))
    OR (SELECT public.check_user_role('onboarding'::public.app_role))
  )
  AND (
    (storage.foldername(name))[1] = (SELECT auth.uid())::text
    OR (
      (storage.foldername(name))[1] = 'onboarding-documents'
      AND (storage.foldername(name))[2] = (SELECT auth.uid())::text
    )
  )
);

-- ---------------------------------------------------------------------------
-- Bucket: delivery-files (public read)
--
-- Invoices, expense receipts, and incident photos.
-- FinanceInvoiceUpload and FinanceExpenses call getPublicUrl. That helper
-- only builds a URL. A private bucket returns 403 for that URL unless a
-- policy allows anon select. This bucket is public = true so those reads
-- succeed. Public does not allow writes. Insert, update, and delete stay
-- on authenticated policies below. No anon write policy is created.
--
-- Paths used by the app:
--   invoices/{invoiceNumber}.ext          FinanceInvoiceUpload (upsert)
--   expenses/{user id}/{timestamp}.ext    FinanceExpenses (upsert)
--   {user id}/{timestamp}.ext             IncidentForm
-- ---------------------------------------------------------------------------

INSERT INTO storage.buckets (id, name, public)
VALUES ('delivery-files', 'delivery-files', true)
ON CONFLICT (id) DO UPDATE
SET
  name = EXCLUDED.name,
  public = EXCLUDED.public;

-- master_admin: full access

DROP POLICY IF EXISTS delivery_files_master_admin_select ON storage.objects;
CREATE POLICY delivery_files_master_admin_select
ON storage.objects
FOR SELECT
TO authenticated
USING (
  bucket_id = 'delivery-files'
  AND (SELECT public.is_master_admin())
);

DROP POLICY IF EXISTS delivery_files_master_admin_insert ON storage.objects;
CREATE POLICY delivery_files_master_admin_insert
ON storage.objects
FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'delivery-files'
  AND (SELECT public.is_master_admin())
);

DROP POLICY IF EXISTS delivery_files_master_admin_update ON storage.objects;
CREATE POLICY delivery_files_master_admin_update
ON storage.objects
FOR UPDATE
TO authenticated
USING (
  bucket_id = 'delivery-files'
  AND (SELECT public.is_master_admin())
)
WITH CHECK (
  bucket_id = 'delivery-files'
  AND (SELECT public.is_master_admin())
);

DROP POLICY IF EXISTS delivery_files_master_admin_delete ON storage.objects;
CREATE POLICY delivery_files_master_admin_delete
ON storage.objects
FOR DELETE
TO authenticated
USING (
  bucket_id = 'delivery-files'
  AND (SELECT public.is_master_admin())
);

-- admin and finance: select, insert, update.
-- Invoice and expense uploads use upsert, which needs all three.

DROP POLICY IF EXISTS delivery_files_admin_finance_select ON storage.objects;
CREATE POLICY delivery_files_admin_finance_select
ON storage.objects
FOR SELECT
TO authenticated
USING (
  bucket_id = 'delivery-files'
  AND (SELECT public.has_any_role(ARRAY['admin'::public.app_role, 'finance'::public.app_role]))
);

DROP POLICY IF EXISTS delivery_files_admin_finance_insert ON storage.objects;
CREATE POLICY delivery_files_admin_finance_insert
ON storage.objects
FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'delivery-files'
  AND (SELECT public.has_any_role(ARRAY['admin'::public.app_role, 'finance'::public.app_role]))
);

DROP POLICY IF EXISTS delivery_files_admin_finance_update ON storage.objects;
CREATE POLICY delivery_files_admin_finance_update
ON storage.objects
FOR UPDATE
TO authenticated
USING (
  bucket_id = 'delivery-files'
  AND (SELECT public.has_any_role(ARRAY['admin'::public.app_role, 'finance'::public.app_role]))
)
WITH CHECK (
  bucket_id = 'delivery-files'
  AND (SELECT public.has_any_role(ARRAY['admin'::public.app_role, 'finance'::public.app_role]))
);

-- driver: insert and select incident photos under their own user-id folder.
-- IncidentForm stores {auth.uid()}/{timestamp}.ext and DriverIncidents
-- signs that path. Write access is not granted on invoices/ or expenses/.

DROP POLICY IF EXISTS delivery_files_driver_select ON storage.objects;
CREATE POLICY delivery_files_driver_select
ON storage.objects
FOR SELECT
TO authenticated
USING (
  bucket_id = 'delivery-files'
  AND (SELECT public.has_any_role(ARRAY['driver'::public.app_role]))
  AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
);

DROP POLICY IF EXISTS delivery_files_driver_insert ON storage.objects;
CREATE POLICY delivery_files_driver_insert
ON storage.objects
FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'delivery-files'
  AND (SELECT public.has_any_role(ARRAY['driver'::public.app_role]))
  AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
);

-- Disabled companies cannot read or write stored files. Master admins stay allowed.
DROP POLICY IF EXISTS tenant_access_active ON storage.objects;
CREATE POLICY tenant_access_active
ON storage.objects
AS RESTRICTIVE
FOR ALL
TO authenticated
USING ((SELECT public.caller_tenant_is_active()))
WITH CHECK ((SELECT public.caller_tenant_is_active()));
