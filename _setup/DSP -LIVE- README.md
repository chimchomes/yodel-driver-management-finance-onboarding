

Database setup

1) Create Supabase account 
	1) project name: 
	2) VITE_SUPABASE_URL:
	3) VITE_SUPABASE_PUBLISHABLE_KEY:
	4) SUPABASE_SERVICE_ROLE_KEY:
	5) SUPABASE_ACCESS_TOKEN
	6) SUPABASE_PROJECT_REF

2) Run Setup scripts in Supabase (SQL Editor)

	Option A — One-shot combined script (recommended for a fresh install):
		_setup\Supabase\1 - setup\one_script_setup.sql
		(Combines scripts 01 through 05 below in numeric order.)
		Then run the additive scripts 07 → 08 → 09 below (not yet folded into one_script_setup.sql).

	Option B — Run the individual scripts in order:
		1) _setup\Supabase\1 - setup\01_schema.sql
		2) _setup\Supabase\1 - setup\02_seed.sql
		3) _setup\Supabase\1 - setup\03_storage.sql
		4) _setup\Supabase\1 - setup\04_gdpr_requests.sql
		5) _setup\Supabase\1 - setup\05_gdpr_request_events.sql
		6) _setup\Supabase\1 - setup\06_gdpr_used_access_tokens.sql (if present / needed for GDPR access links)

	Additive schema (after 01–06, fresh or existing projects):
		7) _setup\Supabase\1 - setup\07_email_credits.sql
			- Creates email_credit_requests (+ status enum) for one-off Brevo email credits.
			- Tenant admin requests credits; master admin approves/denies.
			- Approved credits do not roll into the regular monthly Brevo quota.
			- Existing DBs: use migrate_email_credits.sql instead (safe to re-run).
		8) _setup\Supabase\1 - setup\08_invoice_provider_field_maps.sql
			- Creates invoice_providers and invoice_provider_field_maps.
			- Documents that the five uppercase finance tables remain the SOT (no rename):
			  ADJUSTMENT_DETAIL, ADJUSTMENT_SUMMARY, DAILY_PAY_QTY, DAILY_PAY_SUMMARY, WEEKLY_PAY.
			- Existing DBs: use migrate_invoice_provider_field_maps.sql instead (safe to re-run).
		9) _setup\Supabase\1 - setup\09_seed_invoice_providers.sql
			- Seeds the yodel provider and starter field-map rows into the SOT columns.
			- Run after 08 (or after migrate_invoice_provider_field_maps.sql).

	Parked product notes (no extra SQL to run):
		_setup\Supabase\1 - setup\PARKED_DECISIONS.md
		- Bulk invite email credits (master-admin controlled one-off pool).
		- Field-driven multi-provider invoice extraction (maps → existing SOT tables).
		- Uppercase finance table names: leave as-is.
		Note: schema/seed above prepares the database; dashboard UI and invite-send wiring for credits, and the field-driven parser, are future app work.

	Existing live projects (already past 01–06): run only the migrate_* files then the seed:
		1) migrate_email_credits.sql
		2) migrate_invoice_provider_field_maps.sql
		3) 09_seed_invoice_providers.sql

3) Deploy Edge Functions in Supabase
	Note: Pushing to main triggers .github\workflows\deploy-supabase-functions.yml, which deploys all functions automatically (requires GitHub repo secrets SUPABASE_ACCESS_TOKEN and SUPABASE_PROJECT_REF). See _setup\deploy-edge-functions.md for details.

	Core functions:
		1) supabase\functions\create-driver-account\index.ts
		2) supabase\functions\create-onboarding-account\index.ts
		3) supabase\functions\create-staff-account\index.ts
		4) supabase\functions\list-active-tenants\index.ts
		5) supabase\functions\send-notification\index.ts
		6) supabase\functions\upload-hr-driver-document\index.ts
		7) supabase\functions\upsert-onboarding-session\index.ts

	GDPR functions:
		8) supabase\functions\gdpr-request-access-link\index.ts
		9) supabase\functions\submit-gdpr-request\index.ts
		10) supabase\functions\fulfill-gdpr-request\index.ts
		11) supabase\functions\lookup-gdpr-profile\index.ts
		12) supabase\functions\submit-gdpr-rectification\index.ts
		13) supabase\functions\submit-gdpr-erasure\index.ts
		14) supabase\functions\execute-gdpr-erasure\index.ts
		15) supabase\functions\send-gdpr-lawful-basis-report\index.ts
		16) supabase\functions\send-gdpr-access-package\index.ts
		17) supabase\functions\send-gdpr-restriction-response\index.ts
		18) supabase\functions\send-gdpr-portability-export\index.ts
		19) supabase\functions\send-gdpr-objection-response\index.ts
		20) supabase\functions\send-gdpr-breach-response\index.ts
		21) supabase\functions\send-gdpr-completion-email\index.ts

	Stripe / subscription functions:
		22) supabase\functions\create-free-tenant\index.ts
		23) supabase\functions\create-checkout-session\index.ts
		24) supabase\functions\complete-paid-signup\index.ts
		25) supabase\functions\create-billing-portal\index.ts
		26) supabase\functions\change-subscription\index.ts
		27) supabase\functions\stripe-webhook\index.ts

4) Add Supabase secrets
	1) SUPABASE_ANON_KEY
	2) SUPABASE_SERVICE_ROLE_KEY
	3) SUPABASE_URL
	4) BREVO_API_KEY (for GDPR emails and future bulk-invite sends)
	5) BREVO_FROM_EMAIL (optional verified sender address; defaults to noreply@example.com)
	6) STRIPE_SECRET_KEY
	7) STRIPE_WEBHOOK_SECRET
	8) STRIPE_PRICE_TIER2 (Stripe Price id price_… for £9.99/year)
	9) STRIPE_PRICE_TIER3 (Stripe Price id price_… for £24.99/year)
	10) SITE_URL (optional; app origin used in checkout success/cancel links)
	11) JWT_SECRET (project JWT secret from Supabase API / JWT settings — required for paid subscribe checkout to mint the short-lived complete-paid-signup token. Do not name it SUPABASE_JWT_SECRET; the SUPABASE_ prefix is reserved for Edge Function secrets.)
	
5) Email setup 
	1) Free Brevo account - https://login.brevo.com/
		- Free plan ~300 emails/month — enough for day-to-day auth/GDPR, not for a 50-driver bulk invite spike.
		- One-off email credits (schema in step 2 / scripts 07) are meant to cover that spike after master-admin approval; app UI to request/approve is future work.
	2) Sender email address:
	3) Sender name:
	4) Host:
	5) Port number: 
	6) Username:
	7) Password:
	
6) Supabase UI - Email
	1) turn custom email on and enter your SMTP details. 
	2) Replace Email templates - _setup\Supabase\1 - setup\_Email templates.txt  
	3) Confirm email toggle: turn OFF (Authentication → Sign In / Providers → Email).
	4) One-time code / token is eight digits. Set Email OTP length to 8 (Supabase default is 6).

7) Vercel Setup + Hosting
	1) set up a free Vercel account - https://vercel.com/login
	2) Connect to your GitHub project
	3) ADD ENVIRONMENT VARIABLES
		1) VITE_SUPABASE_URL:
		2) VITE_SUPABASE_PUBLISHABLE_KEY:
		3) SUPABASE_SERVICE_ROLE_KEY:
		4) VITE_STRIPE_PUBLISHABLE_KEY:
	4) Run deployment
	5) make note of your URL - https://YOUR-URL.com

8) Supabase Redirects
	1) Site URL: 
	https://YOUR-URL.com
	
	2) Redirect URLs: 
	https://YOUR-URL.com/reset-password
	https://YOUR-URL.com/reset-password?from=onboarding
	https://YOUR-URL.com/*

9) Login (seed Master Admin)
	1) _setup\Supabase\2 - users\06_seed_master_admin.sql

Before running: find-and-replace the placeholder email REPLACE_WITH_YOUR_REAL_EMAIL@example.com in both places (lines 91 and 136). The email and password both need to be set for your install — the password is ChangeMe-Master-1 in the script (change it there if you do not want that default).

The script sets up the master admin with a password that you must change straight away when you first log in. 

The username is: - SET IN SCRIPT
The password is: - SET IN SCRIPT (ChangeMe-Master-1)


----> https://YOUR-URL.com <----

Try to log in with the credentials you set 
you will be prompted to change the password. 
Log in with the new password 
you're now able to create a tenant with an admin
that admin can create the rest of the staff. 
user Onboarding is ready
Invoice Upload is ready (Yodel hard-coded parser today; provider field maps are seeded for a future field-driven extractor — SOT tables unchanged)

10) Stripe subscriptions (tiers)
	1) Run SQL (existing DBs): _setup\Supabase\1 - setup\migrate_tenant_stripe_fields.sql
	2) Public subscribe page: https://YOUR-URL.com/subscribe
		- Free (3 drivers): create-free-tenant — no Stripe
		- Tier 2 (20) / Tier 3 (80): create-checkout-session → Stripe Checkout → /subscribe/success
		- After paid Checkout: complete-paid-signup (verify_jwt on) — SubscribeSuccess sends the short-lived JWT minted at checkout; sets admin password from Subscribe
		- First admin login: requires_password_change forces PasswordChangePrompt before app access
		- Webhook creates the company only (not the admin password); URL: https://YOUR-PROJECT-REF.supabase.co/functions/v1/stripe-webhook
		- Events: checkout.session.completed, customer.subscription.created, customer.subscription.updated, customer.subscription.deleted, invoice.paid, invoice.payment_failed
		- Edge secret JWT_SECRET must be set (see step 4) or create-checkout-session cannot mint the access token
	3) Logged-in admin manage page: /subscription (plan cards are display-only; upgrades/downgrades/cancellations via Stripe portal only)
	4) Driver seats: create-driver-account + onboarding approve + reactivate all respect max_users
	5) Master Admin can disable tenant access; subscription expiry shown on tenant list

11) GDPR Data Request Access Gate
	1) Public entry page: https://YOUR-URL.com/data-request (src\pages\DataRequestGate.tsx)
		- User picks their company and enters their email.
		- Calls supabase\functions\gdpr-request-access-link\index.ts (mode: "request").
		- Checks driver_profiles for that company and email (NOT auth.users).
		- If no match: shows "We don't have this email on file for the selected company." and sends nothing.
		- If match: emails a signed 30-minute link via Brevo (BREVO_API_KEY / BREVO_FROM_EMAIL) pointing to https://YOUR-URL.com/data-request/form?token=...
	2) Tokenized form page: https://YOUR-URL.com/data-request/form (src\pages\DataRequest.tsx)
		- Verifies the signed token via gdpr-request-access-link (mode: "verify") before rendering the form.
		- Direct visits without a valid token are redirected back to /data-request.
		- Once opened with a valid link, company and email are locked to the verified driver and the rest of the GDPR request flow works as normal.
