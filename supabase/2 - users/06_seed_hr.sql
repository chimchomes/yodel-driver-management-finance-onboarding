-- Local/dev seed: one hr user, end to end.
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
--   1. One confirmed auth user (hr).
--   2. One email identity for that user, so password login can work.
--   3. One public.user_roles row: hr on the sample tenant.
--   4. One public.staff_profiles row for that user.
--
-- Fixed ids:
--   hr user      66666666-6666-4666-8666-666666666661
--   hr identity  66666666-6666-4666-8666-666666666662
--   user_roles   66666666-6666-4666-8666-666666666663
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
    '66666666-6666-4666-8666-666666666661',
    'authenticated',
    'authenticated',
    'hr@example.com',
    extensions.crypt('ChangeMe-HR-1', extensions.gen_salt('bf')),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    jsonb_build_object(
        'full_name', 'Sample HR',
        'first_name', 'Sample',
        'surname', 'HR',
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
    WHERE id = '66666666-6666-4666-8666-666666666661'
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
    '66666666-6666-4666-8666-666666666662',
    '66666666-6666-4666-8666-666666666661',
    '66666666-6666-4666-8666-666666666661',
    jsonb_build_object(
        'sub', '66666666-6666-4666-8666-666666666661',
        'email', 'hr@example.com',
        'email_verified', true,
        'phone_verified', false
    ),
    'email',
    now(),
    now()
WHERE NOT EXISTS (
    SELECT 1
    FROM auth.identities
    WHERE user_id = '66666666-6666-4666-8666-666666666661'
      AND provider = 'email'
);

-- ---------------------------------------------------------------------------
-- Role on the sample tenant, then the staff profile.
--
-- ensure_staff_profile_trigger fires after this user_roles insert because
-- the role is hr, and it may insert staff_profiles from auth metadata.
-- The explicit insert below does not rely on that trigger. user_id is the
-- primary key (profiles_pkey), so ON CONFLICT (user_id) DO NOTHING is safe
-- when the trigger already wrote the row.
-- tenant_id is set explicitly. The column is NOT NULL and its default,
-- get_my_tenant_id(), is null when this script runs with no authenticated
-- user. contact_phone and postcode stay null.
-- ---------------------------------------------------------------------------

INSERT INTO public.user_roles (id, user_id, role, tenant_id)
VALUES (
    '66666666-6666-4666-8666-666666666663',
    '66666666-6666-4666-8666-666666666661',
    'hr'::public.app_role,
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
    '66666666-6666-4666-8666-666666666661',
    'hr@example.com',
    'Sample',
    'HR',
    'Sample HR',
    '22222222-2222-4222-8222-222222222222'
)
ON CONFLICT (user_id) DO NOTHING;
