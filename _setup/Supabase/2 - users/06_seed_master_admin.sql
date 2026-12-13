-- Local/dev seed: one master admin login only. No tenants.
--
-- Edit the four values in the DECLARE block below, then run this whole file.
-- Those variables are used for the auth user, the email identity, and metadata.
--
-- Intended flow:
--   1. Apply 01_schema.sql, then 02_seed.sql (no tenants), then this file.
--   2. Set master_admin_email (and name / password if you want) in DECLARE.
--   3. Log in with that email and master_admin_password.
--   4. First login forces a password change (requires_password_change).
--   5. After that, create the first tenant through the app.
--
-- This file does NOT create a tenant, does NOT link the user to a tenant,
-- and does NOT insert staff_profiles (that table requires a tenant_id).
--
-- Idempotent: auth rows use WHERE NOT EXISTS; the role row uses
-- ON CONFLICT DO NOTHING. A second run does not overwrite an existing
-- password, identity, or role.
--
-- What this file inserts, in order:
--   1. One confirmed auth user (master admin).
--   2. One email identity for that user, so password login can work.
--   3. One public.user_roles row: master_admin with tenant_id null.
--
-- Fixed ids (also declared below; do not change after the first successful run):
--   master admin user      11111111-1111-4111-8111-111111111111
--   master admin identity  44444444-4444-4444-8444-444444444444
--   user_roles master_admin 33333333-3333-4333-8333-333333333331
--
-- Run this as a role that bypasses RLS and can write the auth schema.
-- Do not run it as anon or authenticated.
--
-- auth.users and auth.identities are Supabase GoTrue tables. Column names
-- and which columns are generated can differ by Supabase / GoTrue version.
--
-- This insert matches the outcome of supabase auth.admin.createUser with
-- email_confirm: true: a confirmed email, a bcrypt password, and user
-- metadata. confirmed_at on auth.users is generated from email_confirmed_at
-- on current GoTrue, so it is not written here. auth.identities.email is
-- generated from identity_data->>'email' on current GoTrue, so it is not
-- written here either.
--
-- pgcrypto is installed in the extensions schema on Supabase. If
-- extensions.crypt does not exist, call crypt() / gen_salt('bf') from the
-- schema where pgcrypto is installed.
--
-- instance_id 00000000-0000-0000-0000-000000000000 is the local GoTrue
-- instance. If an auth.instances foreign key rejects it, use the id already
-- present in auth.instances.
--
-- auth.users.role here is the JWT role 'authenticated'. It is not an
-- app_role. The application role goes in public.user_roles below.
--
-- First-login password change (do not remove):
--   raw_user_meta_data.requires_password_change is true.
--   src/pages/Login.tsx reads that flag and opens PasswordChangePrompt
--   before continuing. After a successful change the app clears the flag.

DO $$
DECLARE
  -- >>> Edit these once. They are used everywhere below. <<<
  master_admin_email text := 'REPLACE_WITH_YOUR_REAL_EMAIL@example.com';
  master_admin_password text := 'ChangeMe-Master-1';
  master_admin_first_name text := 'Master';
  master_admin_surname text := 'Admin';

  master_admin_user_id uuid := '11111111-1111-4111-8111-111111111111';
  master_admin_identity_id uuid := '44444444-4444-4444-8444-444444444444';
  master_admin_role_id uuid := '33333333-3333-4333-8333-333333333331';
  master_admin_full_name text;
BEGIN
  master_admin_full_name := trim(both ' ' FROM master_admin_first_name || ' ' || master_admin_surname);

  INSERT INTO auth.users (
      instance_id,
      id,
      aud,
      role,
      email,
      encrypted_password,
      email_confirmed_at,
      raw_app_meta_data,
      raw_user_meta_data,
      created_at,
      updated_at,
      confirmation_token,
      recovery_token,
      email_change_token_current,
      email_change_token_new,
      email_change,
      phone_change,
      phone_change_token,
      reauthentication_token,
      email_change_confirm_status,
      is_sso_user,
      is_anonymous
  )
  SELECT
      '00000000-0000-0000-0000-000000000000',
      master_admin_user_id,
      'authenticated',
      'authenticated',
      master_admin_email,
      extensions.crypt(master_admin_password, extensions.gen_salt('bf')),
      now(),
      '{"provider":"email","providers":["email"]}'::jsonb,
      jsonb_build_object(
          'full_name', master_admin_full_name,
          'first_name', master_admin_first_name,
          'surname', master_admin_surname,
          'requires_password_change', true
      ),
      now(),
      now(),
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      0,
      false,
      false
  WHERE NOT EXISTS (
      SELECT 1
      FROM auth.users
      WHERE id = master_admin_user_id
  );

  INSERT INTO auth.identities (
      id,
      user_id,
      provider_id,
      identity_data,
      provider,
      created_at,
      updated_at
  )
  SELECT
      master_admin_identity_id,
      master_admin_user_id,
      master_admin_user_id::text,
      jsonb_build_object(
          'sub', master_admin_user_id::text,
          'email', master_admin_email,
          'email_verified', true,
          'phone_verified', false
      ),
      'email',
      now(),
      now()
  WHERE NOT EXISTS (
      SELECT 1
      FROM auth.identities
      WHERE user_id = master_admin_user_id
        AND provider = 'email'
  );

  -- role master_admin with tenant_id null. is_master_admin() only checks the
  -- role, so the master admin can sign in before any company exists.
  INSERT INTO public.user_roles (id, user_id, role, tenant_id)
  VALUES (
      master_admin_role_id,
      master_admin_user_id,
      'master_admin'::public.app_role,
      NULL
  )
  ON CONFLICT (user_id, role) DO NOTHING;
END $$;
