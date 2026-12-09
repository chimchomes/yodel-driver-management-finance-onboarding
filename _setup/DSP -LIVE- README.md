

Database setup

1) Create Supabase account 
	1) project name: 
	2) VITE_SUPABASE_URL:
	3) VITE_SUPABASE_PUBLISHABLE_KEY:
	4) SUPABASE_SERVICE_ROLE_KEY:
	5) SUPABASE_ACCESS_TOKEN
	6) SUPABASE_PROJECT_REF

2) Run Setup scripts in Supabase
	1) _setup\Supabase\1 - setup\01_schema.sql
	2) _setup\Supabase\1 - setup\02_seed.sql
	3) _setup\Supabase\1 - setup\03_storage.sql
	4) _setup\Supabase\1 - setup\05_gdpr_requests.sql
	5) _setup\Supabase\1 - setup\06_gdpr_request_events.sql
	6) _setup\Supabase\1 - setup\07_driver_profile_status.sql

3) Deploy Edge Functions in Supabase
	1) supabase\functions\create-driver-account\index.ts
	2) supabase\functions\create-onboarding-account\index.ts
	3) supabase\functions\create-staff-account\index.ts
	4) supabase\functions\list-active-tenants\index.ts
	5) supabase\functions\send-notification\index.ts
	6) supabase\functions\upload-hr-driver-document\index.ts
	7) supabase\functions\upsert-onboarding-session\index.ts

4) Add Supabase secrets
	1) SUPABASE_ANON_KEY
	2) SUPABASE_SERVICE_ROLE_KEY
	3) SUPABASE_URL
	4) BREVO_API_KEY (for GDPR emails via send-gdpr-lawful-basis-report and send-gdpr-access-package)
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
	2) Replace Email templates - Supabase\1 - setup\Email templates.txt  
	3) Confirm email toggle: turn OFF (Authentication → Sign In / Providers → Email).
	4) One-time code / token is eight digits. Set Email OTP length to 8 (Supabase default is 6).


7) Vercel Setup + Hosting
	1) set up a free Vercel account  - https://vercel.com/login
	2) Connect to your GIT hgUB PROJECT
	3) ADD ENVIREONMENT VARIABLES
		1) VITE_SUPABASE_URL:
		2) VITE_SUPABASE_PUBLISHABLE_KEY:
		3) SUPABASE_SERVICE_ROLE_KEY:
	4) Run deployment
	5) male note of your URL - https://YOUR-URL.com


8) Supabase Redirects
	1) Site URL: 
	https://YOUR-URL.com
	
	2) Redirect URL's: 
	https://YOUR-URL.com/reset-password
	 https://YOUR-URL.com/reset-password?from=onboarding
	 https://YOUR-URL.com/*

8) Login
	1) _setup\Supabase\2 - users\04_seed_master_admin.sql

Before running: find-and-replace the placeholder email REPLACE_WITH_YOUR_REAL_EMAIL@example.com in both places (lines 91 and 136). The email and password both need to be set for your install — the password is ChangeMe-Master-1 in the script (change it there if you do not want that default).

The script sets up the master admin with a password that you must change straight away when you first log in. 

The username is: - SET IN SCRIPT
The password is  - SET IN SCRIPT (ChangeMe-Master-1)


----> https://YOUR-URL.com <----

Try to log in with the credentials you set 
you will be prompted to change the password. 
Log in with the new password 
you're now able to create a tenant with an admin
that admin can create the rest of the staff. 
user Onboarding is ready
Invoice Upload is ready


