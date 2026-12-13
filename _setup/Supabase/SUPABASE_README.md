# Supabase seed order

Apply these files in this order. The schema (the `app_role` enum, tenant statuses, and the rest of the default app structure) must already exist before any user script. There is no `roles` table to seed, and `02_seed.sql` does not insert role rows.

Run the SQL as a role that can write `auth.users` and bypass RLS. Do not use the anon key. `auth.users` columns are GoTrue columns and can differ by Supabase version.

Change the passwords below before any live project. Do not commit real production passwords. Each account sets `requires_password_change` to true, so the first login may prompt for a new password.

## Run order

1. `supabase/1 - setup/01_schema.sql` — schema dump. Apply this before anything else. It defines `app_role` (`admin`, `dispatcher`, `driver`, `onboarding`, `finance`, `hr`, `inactive`, `route-admin`, `master_admin`), tenant `status` (`active`, `suspended`, `onboarding`, `cancelled`), and tenant `access_status` (`active`, `disabled`, default `active`). `access_status` controls whether the company can use the app. `disabled` blocks login and tenant data. It is separate from `status`. Includes the five quoted-uppercase finance SOT tables (`ADJUSTMENT_*`, `DAILY_PAY_*`, `WEEKLY_PAY`) — do not rename them.
2. `supabase/1 - setup/02_seed.sql` — app defaults and operational data. This file intentionally seeds **no** tenants (first company is created by master admin in-app). It does not insert users, identities, roles, or profiles.
3. `supabase/1 - setup/03_storage.sql` — empty buckets and storage policies. It creates driver-documents (private) and delivery-files (public read), plus storage policies. Run it after the schema (helpers must exist).
4. `supabase/1 - setup/04_gdpr_requests.sql` (+ later GDPR files as needed) — GDPR request tables.
5. `supabase/1 - setup/07_email_credits.sql` — one-off Brevo email credit requests (tenant requests; master admin approves/denies). For existing DBs use `migrate_email_credits.sql`.
6. `supabase/1 - setup/08_invoice_provider_field_maps.sql` — `invoice_providers` + `invoice_provider_field_maps` (field-driven multi-provider maps into the SOT finance tables). For existing DBs use `migrate_invoice_provider_field_maps.sql`.
7. `supabase/1 - setup/09_seed_invoice_providers.sql` — seeds the `yodel` provider and starter field-map rows.
8. `supabase/2 - users/` account seeds (master admin, admin, HR, driver) — see table below.

Parked product notes for these features: `1 - setup/PARKED_DECISIONS.md`.

User account steps depend on schema helpers existing. After schema + optional seeds they are independent of each other.

## What each account script inserts

Each user script inserts a confirmed auth user, an email identity, a `user_roles` row, and a `staff_profiles` row. `07_seed_driver.sql` also inserts `driver_profiles`.

| File | Email | Password | Role |
| --- | --- | --- | --- |
| `04_seed_master_admin.sql` | master.admin@example.com | ChangeMe-Master-1 | master_admin |
| `05_seed_admin.sql` | admin@example.com | ChangeMe-Admin-1 | admin |
| `06_seed_hr.sql` | hr@example.com | ChangeMe-HR-1 | hr |
| `07_seed_driver.sql` | driver@example.com | ChangeMe-Driver-1 | driver, plus a driver profile |
