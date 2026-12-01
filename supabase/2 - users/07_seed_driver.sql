-- Local/dev seed: one driver user, end to end.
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
--   1. One confirmed auth user (driver).
--   2. One email identity for that user, so password login can work.
--   3. One public.user_roles row: driver on the sample tenant.
--   4. One public.staff_profiles row for that user.
--   5. One public.driver_profiles row for that user.
--
-- driver_profiles is required for the driver account to function.
-- It is inserted after user_roles because enforce_driver_role rejects a
-- driver profile unless that user already has the driver role.
-- ensure_staff_profile_exists does not fire for the driver role, so the
-- staff_profiles row comes only from this script.
--
-- Fixed ids:
--   driver user       77777777-7777-4777-8777-777777777771
--   driver identity   77777777-7777-4777-8777-777777777772
--   user_roles        77777777-7777-4777-8777-777777777773
--   driver_profiles   77777777-7777-4777-8777-777777777774
--
-- Run this as a role that bypasses RLS and can write the auth schema.
-- Do not run it as anon or authenticated.
--
-- Auth insert follows the GoTrue pattern in supabase/2 - users/04_seed_master_admin.sql:
-- extensions.crypt / gen_salt('bf'), email_confirmed_at set, confirmed_at
-- and auth.identities.email not written (generated on current GoTrue).
-- auth.users.role is the JWT role 'authenticated', not the app role.
-- instance_id 00000000-0000-0000-0000-000000000000 is the local GoTrue
-- instance. requires_password_change is true so the first sign-in prompts
-- for a new password.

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
    '77777777-7777-4777-8777-777777777771',
    'authenticated',
    'authenticated',
    'driver@example.com',
    extensions.crypt('ChangeMe-Driver-1', extensions.gen_salt('bf')),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    jsonb_build_object(
        'full_name', 'Sample Driver',
        'first_name', 'Sample',
        'surname', 'Driver',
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
    WHERE id = '77777777-7777-4777-8777-777777777771'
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
    '77777777-7777-4777-8777-777777777772',
    '77777777-7777-4777-8777-777777777771',
    '77777777-7777-4777-8777-777777777771',
    jsonb_build_object(
        'sub', '77777777-7777-4777-8777-777777777771',
        'email', 'driver@example.com',
        'email_verified', true,
        'phone_verified', false
    ),
    'email',
    now(),
    now()
WHERE NOT EXISTS (
    SELECT 1
    FROM auth.identities
    WHERE user_id = '77777777-7777-4777-8777-777777777771'
      AND provider = 'email'
);

-- ---------------------------------------------------------------------------
-- Role on the sample tenant, then staff profile.
--
-- staff_profiles.user_id is the primary key (profiles_pkey). tenant_id is
-- NOT NULL and is set explicitly: its default, get_my_tenant_id(), is null
-- when this script runs with no authenticated user. contact_phone and
-- postcode stay null.
-- ---------------------------------------------------------------------------

INSERT INTO public.user_roles (id, user_id, role, tenant_id)
VALUES (
    '77777777-7777-4777-8777-777777777773',
    '77777777-7777-4777-8777-777777777771',
    'driver'::public.app_role,
    '22222222-2222-4222-8222-222222222222'
)
ON CONFLICT (user_id, role) DO NOTHING;

INSERT INTO public.staff_profiles (
    user_id,
    email,
    first_name,
    surname,
    full_name,
    tenant_id
)
VALUES (
    '77777777-7777-4777-8777-777777777771',
    'driver@example.com',
    'Sample',
    'Driver',
    'Sample Driver',
    '22222222-2222-4222-8222-222222222222'
)
ON CONFLICT (user_id) DO NOTHING;

-- ---------------------------------------------------------------------------
-- Driver profile. Required for the driver account to function.
--
-- Inserted after the driver user_roles row. enforce_driver_role raises if
-- user_id is set and that user has no driver role.
--
-- NOT NULL columns with no usable default here are name, email, and
-- tenant_id. tenant_id is set explicitly because get_my_tenant_id() is null
-- in this script. user_id is nullable in the schema and is set so the
-- profile belongs to this auth user (unique key drivers_user_id_unique).
-- id is the primary key, fixed so a re-run targets the same row.
-- Phone, postcode, licence, and operator_id stay null.
-- ---------------------------------------------------------------------------

INSERT INTO public.driver_profiles (
    id,
    user_id,
    name,
    email,
    tenant_id
)
VALUES (
    '77777777-7777-4777-8777-777777777774',
    '77777777-7777-4777-8777-777777777771',
    'Sample Driver',
    'driver@example.com',
    '22222222-2222-4222-8222-222222222222'
)
ON CONFLICT (user_id) DO NOTHING;
