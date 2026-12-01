# DSP Driver App

Web client for the DSP driver and operations platform (React + Vite + Supabase).

## Getting started

Database setup is in the `supabase/` folder. Create a Supabase project, then in the Supabase SQL editor (or equivalent), as a role that can write the database, run these files in order:

1. `supabase/1 - setup/01_schema.sql`
2. `supabase/1 - setup/02_seed.sql`
3. `supabase/1 - setup/03_storage.sql`
4. `supabase/2 - users/04_seed_master_admin.sql`
5. `supabase/2 - users/05_seed_admin.sql`
6. `supabase/2 - users/06_seed_hr.sql`
7. `supabase/2 - users/07_seed_driver.sql`

`supabase/README.md` describes what each file inserts and lists the placeholder account emails and passwords.

The database does not depend on Node. `install-prereqs.bat` is an optional alternative to the manual Node.js and `npm install` steps below. Double-click it, or run it from a terminal in this folder. Then copy `.env.example` to `.env` and fill in your Supabase URL and anon key. The script does not create `.env` and does not run the SQL files above. Then run `npm run dev` (port 8082).

`index.html` is missing from the project root and must be created before Vite can run. A standard Vite + React entry needs a root element with `id="root"` and a module script tag whose `src` is `/src/main.tsx`:

```html
<!DOCTYPE html>
<html>
  <head></head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
```

Manual prerequisites and setup are in the sections below.

## Prerequisites

- Install **Node.js LTS** (includes npm): https://nodejs.org/

## Setup

1. Open a terminal in this folder (`DSP driver app`).
2. Install dependencies:

   ```bash
   npm install
   ```

   This creates a local `node_modules` directory. **Do not commit `node_modules`** — it is listed in `.gitignore`.

3. Copy **`.env.example`** to **`.env`** in this folder and replace placeholders with your Supabase project values (Dashboard → **Project Settings** → **API**). `.env` is gitignored and must not be committed.

## Secrets

- **Service role key**: Set only in **Supabase Edge Function secrets** (or other server-side tooling). Never commit it, and never expose it in frontend code or `VITE_*` variables.
- Do not commit `.env`, `.env.local`, or build output.

## Development

```bash
npm run dev
```

The dev server runs on **port 8082** (see `package.json`).

## Build

```bash
npm run build
```

Output is written to `dist/`. **Do not commit `dist`** — it is gitignored.

## Supabase

This repo has no `supabase/migrations` folder and no `supabase/config.toml`.

Schema reference (documentation and recovery only):

- `supabase/1 - setup/01_schema.sql`

Edge Functions live under `supabase/functions/`:

- `create-onboarding-account`
- `create-driver-account`
- `create-staff-account`
- `list-active-tenants`
- `send-notification`
- `upload-hr-driver-document`
- `upsert-onboarding-session`

`supabase/functions/_shared/ukValidation.ts` is a shared helper, not a separate function.

Deploy those functions with the [Supabase CLI](https://supabase.com/docs/guides/cli) against your project. The schema file is a reference dump, not a migration history.