# Supabase seed order

Apply these files in this order. The schema (the `app_role` enum, tenant statuses, and the rest of the default app structure) must already exist before any user script. There is no `roles` table to seed, and `02_seed.sql` does not insert role rows.

Run the SQL as a role that can write `auth.users` and bypass RLS. Do not use the anon key. `auth.users` columns are GoTrue columns and can differ by Supabase version.

Change the passwords below before any live project. Do not commit real production passwords. Each account sets `requires_password_change` to true, so the first login may prompt for a new password.

## Run order

1. `schema_2026-11-24_2028.sql` — schema dump. Apply this before anything else. It defines `app_role` (`admin`, `dispatcher`, `driver`, `onboarding`, `finance`, `hr`, `inactive`, `route-admin`, `master_admin`) and tenant `status` (`active`, `suspended`, `onboarding`, `cancelled`).
2. `02_seed.sql` — app defaults and operational data. This is where real tenant and app default data lives. Today it inserts only the Sample Company tenant (`22222222-2222-4222-8222-222222222222`, status `active`). The account scripts attach to that tenant. It does not insert users, identities, roles, or profiles.
3. `03_seed_master_admin.sql` — master admin account.
4. `04_seed_admin.sql` — admin account.
5. `05_seed_hr.sql` — HR account.
6. `06_seed_driver.sql` — driver account.

Steps 3–6 depend on the tenant id from step 2. After step 2 they are independent of each other, so any one of them can be run without the others.

## What each account script inserts

Each user script inserts a confirmed auth user, an email identity, a `user_roles` row, and a `staff_profiles` row. `06_seed_driver.sql` also inserts `driver_profiles`.

| File | Email | Password | Role |
| --- | --- | --- | --- |
| `03_seed_master_admin.sql` | master.admin@example.com | ChangeMe-Master-1 | master_admin |
| `04_seed_admin.sql` | admin@example.com | ChangeMe-Admin-1 | admin |
| `05_seed_hr.sql` | hr@example.com | ChangeMe-HR-1 | hr |
| `06_seed_driver.sql` | driver@example.com | ChangeMe-Driver-1 | driver, plus a driver profile |
