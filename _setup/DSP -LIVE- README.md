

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

	Option B — Run the individual scripts in order:
		1) _setup\Supabase\1 - setup\01_schema.sql
		2) _setup\Supabase\1 - setup\02_seed.sql
		3) _setup\Supabase\1 - setup\03_storage.sql
		4) _setup\Supabase\1 - setup\04_gdpr_requests.sql
		5) _setup\Supabase\1 - setup\05_gdpr_request_events.sql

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
		8) supabase\functions\submit-gdpr-request\index.ts
		9) supabase\functions\fulfill-gdpr-request\index.ts
		10) supabase\functions\lookup-gdpr-profile\index.ts
		11) supabase\functions\submit-gdpr-rectification\index.ts
		12) supabase\functions\submit-gdpr-erasure\index.ts
		13) supabase\functions\execute-gdpr-erasure\index.ts
		14) supabase\functions\send-gdpr-lawful-basis-report\index.ts
		15) supabase\functions\send-gdpr-access-package\index.ts
		16) supabase\functions\send-gdpr-restriction-response\index.ts
		17) supabase\functions\send-gdpr-portability-export\index.ts
		18) supabase\functions\send-gdpr-objection-response\index.ts
		19) supabase\functions\send-gdpr-breach-response\index.ts
		20) supabase\functions\send-gdpr-completion-email\index.ts

4) Add Supabase secrets
	1) SUPABASE_ANON_KEY
	2) SUPABASE_SERVICE_ROLE_KEY
	3) SUPABASE_URL
	4) BREVO_API_KEY (for GDPR emails)
	5) BREVO_FROM_EMAIL (optional verified sender address; defaults to noreply@example.com)
	
5) Email setup 
	1) Free Brevo account - https://login.brevo.com/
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
Invoice Upload is ready
