-- Local/dev seed: one master admin, end to end.
-- Change the email and password below before you run this file.
-- Do not run these values on a live or production project.
-- The password is stored only in this file.
--
-- Apply supabase/schema_2026-11-24_2028.sql first, then supabase/02_seed.sql,
-- then this user script.
-- The sample tenant 22222222-2222-4222-8222-222222222222 must exist.
--
-- Idempotent: auth rows use WHERE NOT EXISTS; public rows use
-- ON CONFLICT DO NOTHING. A second run does not overwrite an existing
-- password, identity, role, or profile.
--
-- What this file inserts, in order:
--   1. One confirmed auth user (master admin).
--   2. One email identity for that user, so password login can work.
--   3. One public.user_roles row: master_admin on the sample tenant.
--   4. One public.staff_profiles row for that user.
--
-- Fixed ids:
--   master admin user      11111111-1111-4111-8111-111111111111
--   master admin identity  44444444-4444-4444-8444-444444444444
--   user_roles master_admin 33333333-3333-4333-8333-333333333331
--
-- Run this as a role that bypasses RLS and can write the auth schema.
-- Do not run it as anon or authenticated.

-- ---------------------------------------------------------------------------
-- Auth user and identity
--
-- auth.users and auth.identities are Supabase GoTrue tables. Their columns
-- are NOT listed in supabase/schema_2026-11-24_2028.sql (that dump is the
-- public schema and only references auth.users). Column names and which
-- columns are generated can differ by Supabase / GoTrue version.
--
-- This insert matches the outcome of supabase auth.admin.createUser with
-- email_confirm: true: a confirmed email, a bcrypt password, and user
-- metadata. confirmed_at on auth.users is generated from email_confirmed_at
-- on current GoTrue, so it is not written here. auth.identities.email is
-- generated from identity_data->>'email' on current GoTrue, so it is not
-- written here either. On an older GoTrue build where identities.email is a
-- normal NOT NULL column, add that column to the identity insert.
--
-- pgcrypto is installed in the extensions schema on Supabase. If
-- extensions.crypt does not exist, pgcrypto is in another schema: call
-- crypt() / gen_salt('bf') from that schema instead.
--
-- instance_id 00000000-0000-0000-0000-000000000000 is the local GoTrue
-- instance. If an auth.instances foreign key rejects it, use the id already
-- present in auth.instances.
--
-- auth.users.role here is the JWT role 'authenticated'. It is not an
-- app_role. The application role goes in public.user_roles below.
--
-- raw_user_meta_data.requires_password_change is true, matching
-- create-staff-account. src/pages/Login.tsx reads that flag and prompts for
-- a new password on first sign-in.
-- ---------------------------------------------------------------------------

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
    '11111111-1111-4111-8111-111111111111',
    'authenticated',
    'authenticated',
    'master.admin@example.com',
    extensions.crypt('ChangeMe-Master-1', extensions.gen_salt('bf')),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    jsonb_build_object(
        'full_name', 'Master Admin',
        'first_name', 'Master',
        'surname', 'Admin',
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
    WHERE id = '11111111-1111-4111-8111-111111111111'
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
    '44444444-4444-4444-8444-444444444444',
    '11111111-1111-4111-8111-111111111111',
    '11111111-1111-4111-8111-111111111111',
    jsonb_build_object(
        'sub', '11111111-1111-4111-8111-111111111111',
        'email', 'master.admin@example.com',
        'email_verified', true,
        'phone_verified', false
    ),
    'email',
    now(),
    now()
WHERE NOT EXISTS (
    SELECT 1
    FROM auth.identities
    WHERE user_id = '11111111-1111-4111-8111-111111111111'
      AND provider = 'email'
);

-- ---------------------------------------------------------------------------
-- Role on the sample tenant
--
-- role master_admin. tenant_id is the sample tenant from supabase/02_seed.sql
-- (not null), so get_my_tenant_id() resolves that tenant for this user.
-- is_master_admin() checks this role.
--
-- app_role already contains master_admin. There is no roles table.
-- Do not insert into roles_list and do not ALTER TYPE.
--
-- ensure_staff_profile_exists runs only for admin, hr, and finance. It does
-- not fire for master_admin, so the staff_profiles insert below is required.
-- ---------------------------------------------------------------------------

INSERT INTO public.user_roles (id, user_id, role, tenant_id)
VALUES (
    '33333333-3333-4333-8333-333333333331',
    '11111111-1111-4111-8111-111111111111',
    'master_admin'::public.app_role,
    '22222222-2222-4222-8222-222222222222'
)
ON CONFLICT (user_id, role) DO NOTHING;

-- ---------------------------------------------------------------------------
-- Staff profile
--
-- public.staff_profiles columns used here exist in the schema dump.
-- user_id is the primary key (profiles_pkey). tenant_id is NOT NULL and is
-- set explicitly: its default, get_my_tenant_id(), is null when this script
-- runs with no authenticated user. contact_phone and postcode stay null.
-- ---------------------------------------------------------------------------

INSERT INTO public.staff_profiles (
    user_id,
    email,
    first_name,
    surname,
    full_name,
    tenant_id
)
VALUES (
    '11111111-1111-4111-8111-111111111111',
    'master.admin@example.com',
    'Master',
    'Admin',
    'Master Admin',
    '22222222-2222-4222-8222-222222222222'
)
ON CONFLICT (user_id) DO NOTHING;
