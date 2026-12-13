# Deploy Edge Functions with GitHub Actions

Use this when you are working in GitHub (the website, or a cloud editor such as GitHub Codespaces) and you have not downloaded the project to your own computer. You add one workflow file and two GitHub Actions secrets. GitHub then deploys the Edge Functions that are already in this repo.

Linking this GitHub repo to Supabase is not required. The workflow does not run `supabase link`, and it does not need a `supabase/config.toml` on your machine. The Supabase CLI in the workflow deploys with a project ref and an access token.

The function source must already be committed on `main`, the branch this workflow runs.

## 1. Prerequisites

You need all of the following:

- A Supabase project.
- This project in a GitHub repository.
- Permission to manage GitHub Actions secrets on that repository (a repository admin, or another role that can manage Actions secrets).

The functions to deploy already live in `supabase/functions/`. Each deployed function is its own directory:

- `create-onboarding-account`
- `create-driver-account`
- `create-staff-account`
- `list-active-tenants`
- `send-notification`
- `upload-hr-driver-document`
- `upsert-onboarding-session`
- `send-gdpr-completion-email`
- `send-gdpr-lawful-basis-report` (requires Edge Function secret `BREVO_API_KEY`)
- `send-gdpr-access-package` (requires Edge Function secret `BREVO_API_KEY`)
- `lookup-gdpr-profile`
- `submit-gdpr-rectification` (requires Edge Function secret `BREVO_API_KEY`)
- `submit-gdpr-erasure`
- `execute-gdpr-erasure` (requires Edge Function secret `BREVO_API_KEY`)
- `send-gdpr-restriction-response` (requires Edge Function secret `BREVO_API_KEY`)
- `send-gdpr-portability-export` (requires Edge Function secret `BREVO_API_KEY`)
- `send-gdpr-objection-response` (requires Edge Function secret `BREVO_API_KEY`)
- `send-gdpr-breach-response` (requires Edge Function secret `BREVO_API_KEY`)
- `gdpr-request-access-link` (requires Edge Function secret `BREVO_API_KEY`)
- `fulfill-gdpr-request`
- `create-free-tenant`
- `create-checkout-session` (requires `STRIPE_SECRET_KEY`, `STRIPE_PRICE_TIER2`, `STRIPE_PRICE_TIER3`, plus `JWT_SECRET` = project JWT secret to mint the short-lived checkout JWT)
- `complete-paid-signup` (requires `STRIPE_SECRET_KEY`; `verify_jwt = true`; SubscribeSuccess sends the short-lived token minted by `create-checkout-session`)
- `create-billing-portal` (requires `STRIPE_SECRET_KEY`)
- `change-subscription` (requires `STRIPE_SECRET_KEY`, price secrets)
- `stripe-webhook` (requires `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`; deployed with `verify_jwt = false` so Stripe can POST without a Supabase JWT)

`supabase/functions/_shared` is shared code used by those functions. It is not a function entrypoint and is not deployed as its own function.

## 2. Where to put the workflow file

Create this file at the repository root:

`.github/workflows/deploy-supabase-functions.yml`

On GitHub’s website:

1. Open the repository.
2. Use **Add file**, then **Create new file**.
3. In the name box, type the full path: `.github/workflows/deploy-supabase-functions.yml`.

GitHub creates the `.github` and `workflows` folders when you include them in the path. Commit the file to `main`. To start the first run by hand instead, see section 6.

## 3. Workflow file

Paste this into `.github/workflows/deploy-supabase-functions.yml`. It runs on every push to `main`, and you can also start it by hand.

```yaml
name: Deploy Supabase Edge Functions

on:
  push:
    branches:
      - main
  workflow_dispatch:

jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - name: Check out repository
        uses: actions/checkout@v4

      - name: Install Supabase CLI
        uses: supabase/setup-cli@v1

      - name: Deploy Edge Functions
        env:
          SUPABASE_ACCESS_TOKEN: ${{ secrets.SUPABASE_ACCESS_TOKEN }}
          SUPABASE_PROJECT_REF: ${{ secrets.SUPABASE_PROJECT_REF }}
        run: supabase functions deploy --project-ref "$SUPABASE_PROJECT_REF"
```

`supabase functions deploy` with no function name deploys every function under `supabase/functions`. `_shared` is not deployed as a function. This workflow does not build anything else and does not deploy the database schema.

Add the two secrets in the next section before you expect a run to succeed. If you commit this file to `main` first, that push starts a run that will fail until the secrets exist. You can re-run it after the secrets are saved.

## 4. GitHub Actions secrets

Do not commit the access token or the project ref. GitHub stores Actions secrets in encrypted form. After you save a secret, GitHub will not show the value again. You can replace it later by saving a new value under the same name.

In the GitHub repository:

1. Open **Settings**.
2. Open **Secrets and variables**, then **Actions**.
3. Choose **New repository secret**.

Create these two secrets.

### `SUPABASE_ACCESS_TOKEN`

1. Open [Supabase account tokens](https://supabase.com/dashboard/account/tokens).
2. Generate a personal access token and copy it once.
3. In GitHub, set the secret name to `SUPABASE_ACCESS_TOKEN` and paste the token as the value.

This is your Supabase account access token. It is not the anon key and not the service role key.

### `SUPABASE_PROJECT_REF`

The CLI flag `--project-ref` needs the project reference id, not the full `https://` URL.

The project URL looks like:

`https://abcdefghijklmnopqrst.supabase.co`

The project ref is the part before `.supabase.co` (in that example, `abcdefghijklmnopqrst`).

You can copy the same id from the Supabase dashboard: open the project, then **Project Settings**, then **General**, and copy the **Reference ID**. The dashboard project URL `https://supabase.com/dashboard/project/<ref>` uses that same `<ref>`.

In GitHub, set the secret name to `SUPABASE_PROJECT_REF` and paste only the reference id.

## 5. What the workflow does

On each run, in this order:

1. GitHub starts the workflow because someone pushed to `main`, or because someone chose **Run workflow**.
2. GitHub provides a fresh Ubuntu runner.
3. The runner checks out the commit from this repository, including `supabase/functions/`.
4. The runner installs the Supabase CLI with the official `supabase/setup-cli` action.
5. The CLI uses `SUPABASE_ACCESS_TOKEN` and deploys every function in `supabase/functions` to the project identified by `SUPABASE_PROJECT_REF`.

## 6. Run it the first time

Either of these starts a deploy:

- Push the workflow file (and the functions) to `main`.
- Or open the **Actions** tab, select **Deploy Supabase Edge Functions**, choose **Run workflow**, and run it on `main`.

The functions must be on `main`. A manual run uses the code already on the branch you select.

### If a function deploy fails

1. Open the **Actions** tab.
2. Open the failed run of **Deploy Supabase Edge Functions**.
3. Open the **Deploy Edge Functions** step.
4. Read the log from the top. The CLI names each function as it uploads it. The failing function is the one named just before the error. Auth errors and a wrong project ref usually fail before any function is uploaded.

Common causes:

- `SUPABASE_ACCESS_TOKEN` or `SUPABASE_PROJECT_REF` is missing, mistyped, or the token was revoked.
- `SUPABASE_PROJECT_REF` was set to the full `https://....supabase.co` URL instead of the reference id.
- The function directories are not on the branch that ran.

Fix the secret or the function code, then use **Re-run jobs** on that workflow run, or push again to `main`.

## 7. Function secrets stay in Supabase

Set these secrets in the Supabase dashboard under Edge Function secrets. Name the project URL `SUPABASE_URL`, the service role key `SUPABASE_SERVICE_ROLE_KEY`, and the anon key `SUPABASE_ANON_KEY`. For GDPR lawful-basis and access-package emails set `BREVO_API_KEY` (and optionally `BREVO_FROM_EMAIL` for a verified sender address). For Stripe subscriptions set `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_TIER2`, `STRIPE_PRICE_TIER3`, `JWT_SECRET` (project JWT secret from API / JWT settings — used to mint post-checkout tokens; do not use a `SUPABASE_` name, that prefix is reserved), and optionally `SITE_URL`.

Set them once at the project level. Core secrets are shared by every Edge Function. They are not set per function.

In the dashboard, open **Edge Functions**, then **Secrets**.

They are not GitHub Actions secrets, they are not part of the GitHub Actions workflow, and they must not be committed.
