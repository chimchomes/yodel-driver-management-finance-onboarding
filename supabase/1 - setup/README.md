# Manual Supabase settings

The SQL scripts in this folder build the database, but they do not configure
Supabase Auth, email delivery, or edge function secrets. Set everything below by
hand in the Supabase dashboard for every new project, or the onboarding flow
will not work end to end.

## Project

| Item | Value |
| --- | --- |
| Project reference | `hutwbhuablkmymytwjkp` |
| Project URL | `https://hutwbhuablkmymytwjkp.supabase.co` |
| Where the app reads it | `VITE_SUPABASE_URL` in `.env` (with `VITE_SUPABASE_PUBLISHABLE_KEY`) |

For a new project, use its own reference and URL, and update `.env` to match.
Never commit `.env` or any key.

## Fresh deploy checklist

Database

- [ ] Run `01_schema.sql`, then `02_seed.sql`, then `03_storage.sql` in the SQL Editor.
- [ ] Skip `../2 - users/04`–`07` for a deploy with no user data. They create demo accounts with known passwords.
- [ ] Replace the demo company "Sample Company" from `02_seed.sql` with the real company. It appears in the onboarding company dropdown.
- [ ] Create a `master_admin` (or admin/HR) account separately, so someone can review applications.

Sign-in providers (Authentication → Sign In / Providers)

- [ ] **Email** provider: enabled.
- [ ] **Confirm email**: on. Onboarding login refuses accounts whose email is not confirmed.
- [ ] **Email OTP length**: `8`. The verify screen accepts exactly eight digits. Supabase defaults to 6.
- [ ] Other providers (Google, phone and so on): off. The app does not use them.

Email sender (Authentication → Emails → SMTP Settings)

- [ ] **Custom SMTP**: enabled, with the same provider the other apps use (for example Resend, SendGrid or Postmark).
- [ ] Sender address on a domain verified with that provider.
- [ ] If the provider has a test mode or sandbox that only sends to approved addresses, take it out of that mode.
- [ ] **Rate limits** (Authentication → Rate Limits): raise the email limit to suit expected signups.

Email templates (Authentication → Emails → Templates)

- [ ] **Confirm signup**: includes `{{ .Token }}`, so the email shows the eight-digit code. A link-only template does not work with the verify screen.
- [ ] **Reset password**: keeps `{{ .ConfirmationURL }}`. The app sends users back to `/reset-password`.

URLs (Authentication → URL Configuration)

- [ ] **Site URL**: the deployed app URL.
- [ ] **Redirect URLs**: add `https://<app domain>/reset-password` and, for local development, `http://localhost:8082/reset-password`. Password reset is the only flow that redirects. Signup confirmation uses the code, so `/create-account`, `/verify-onboarding-email`, `/onboarding-login` and `/onboarding` need no redirect entry.

Edge functions (Edge Functions → Secrets)

- [ ] Set `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` and `SUPABASE_ANON_KEY`.
- [ ] Deploy the functions as described in `deploy-edge-functions.md`. Onboarding needs `create-onboarding-account`, `upsert-onboarding-session` and `list-active-tenants`.

App

- [ ] Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` in the app's environment.
- [ ] Regenerate `src/integrations/supabase/types.ts` after setup. It currently contains an install prompt instead of types.

## Why custom SMTP matters

Without custom SMTP, Supabase's built-in sender only delivers to members of the
Supabase organisation that owns the project, and only a few emails per hour.
Supabase treats a plus address as a separate address, so
`devsta7+testdsp@gmail.com` is not the same as `devsta7@gmail.com`.

This is why `admin@devsta7.com` and `devsta7+testdsp@gmail.com` received no
codes or reset emails while team members' addresses did. Neither address is
invalid: the app and the database both accept plus addresses and custom domains.

To check a failed delivery, open Logs → Auth, filter on the address, and look
for "email address not authorized" or an SMTP error. For custom-domain
addresses, also check the mail server's spam or quarantine.

## Quick test after setup

1. Create an onboarding account with an address outside the Supabase team, such as a plus address.
2. Confirm the eight-digit code arrives and is accepted.
3. Log in with the password you chose, and check the form shows the name and email you signed up with.
4. Request a password reset and confirm the link opens `/reset-password`.
