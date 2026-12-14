-- Server-side stash for the temporary admin password collected at paid signup.
-- Keyed by the Stripe Checkout session id. The stripe-webhook function reads
-- this with the service role after checkout.session.completed, creates the
-- admin user, then deletes the row.
--
-- Admin linking uses the existing user_roles and staff_profiles tables.
-- tenants.stripe_customer_id stays nullable so free-plan companies are unchanged.

create table public.checkout_signup_passwords (
  checkout_session_id text primary key,
  password text not null,
  created_at timestamptz not null default now(),
  constraint checkout_signup_passwords_password_len_chk check (char_length(password) >= 8)
);

comment on table public.checkout_signup_passwords is
  'Temporary paid-signup passwords. Service role only. Do not expose to the Data API.';

alter table public.checkout_signup_passwords enable row level security;
alter table public.checkout_signup_passwords force row level security;

revoke all on table public.checkout_signup_passwords from public;
revoke all on table public.checkout_signup_passwords from anon;
revoke all on table public.checkout_signup_passwords from authenticated;

grant select, insert, update, delete on table public.checkout_signup_passwords to service_role;
