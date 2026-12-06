// Login accounts for the ten demo drivers in demo_seed.sql.
//
// Run after demo_seed.sql, from the project root:
//   node "supabase/4 - demo data/demo_logins.mjs"
//
// Needs VITE_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.
// Set DEMO_TENANT_ID to override the tenant used by the seed.
//
// For each driver, in this order (the driver_role_check trigger rejects a
// driver_profiles.user_id unless that user already has the driver role):
//   1. Create the Auth account through the admin API (or reuse it if the
//      email already exists), email pre-confirmed and with no password.
//      To sign in as a driver, set a password or send a reset link from
//      the Supabase dashboard first.
//   2. Add the driver role for the tenant in user_roles.
//   3. Set driver_profiles.user_id to the new account.
// Safe to re-run.

import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { createClient } from "@supabase/supabase-js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
dotenv.config({ path: join(root, ".env") });

const TENANT_ID = process.env.DEMO_TENANT_ID || "21d9cfda-9c1e-458f-a65d-06a41238cb87";

const DRIVERS = [
  [1, "James", "Okafor"],
  [2, "Sophie", "Hughes"],
  [3, "Daniel", "Kowalski"],
  [4, "Aisha", "Rahman"],
  [5, "Liam", "Brennan"],
  [6, "Priya", "Patel"],
  [7, "Marcus", "Johnson"],
  [8, "Ewa", "Nowak"],
  [9, "Tom", "Fletcher"],
  [10, "Kwame", "Mensah"],
];

const url = process.env.VITE_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !serviceKey) {
  console.error("VITE_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set in .env");
  process.exit(1);
}

const supabase = createClient(url, serviceKey, {
  auth: { autoRefreshToken: false, persistSession: false },
  global: { headers: { "User-Agent": "dsp-admin-cleanup" } },
});

async function findUserByEmail(email) {
  for (let page = 1; ; page++) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    const match = data.users.find((u) => u.email?.toLowerCase() === email);
    if (match) return match;
    if (data.users.length < 1000) return null;
  }
}

async function ensureAuthUser(email, firstName, surname) {
  const { data, error } = await supabase.auth.admin.createUser({
    email,
    email_confirm: true,
    user_metadata: { first_name: firstName, surname, full_name: `${firstName} ${surname}` },
  });
  if (!error) return { user: data.user, created: true };

  const existing = await findUserByEmail(email);
  if (!existing) throw error;
  return { user: existing, created: false };
}

let failures = 0;

for (const [n, firstName, surname] of DRIVERS) {
  const email = `${firstName}.${surname}@demo-dsp.example`.toLowerCase();
  const driverId = `d0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

  try {
    const { user, created } = await ensureAuthUser(email, firstName, surname);

    const { error: roleError } = await supabase
      .from("user_roles")
      .upsert(
        { user_id: user.id, role: "driver", tenant_id: TENANT_ID },
        { onConflict: "user_id,role", ignoreDuplicates: true },
      );
    if (roleError) throw roleError;

    const { data: linked, error: linkError } = await supabase
      .from("driver_profiles")
      .update({ user_id: user.id })
      .eq("id", driverId)
      .eq("tenant_id", TENANT_ID)
      .select("id");
    if (linkError) throw linkError;
    if (!linked?.length) throw new Error(`driver_profiles ${driverId} not found; run demo_seed.sql first`);

    console.log(`${email}: ${created ? "created" : "already existed"}, driver role set, profile linked`);
  } catch (err) {
    failures++;
    console.error(`${email}: ${err.message ?? err}`);
  }
}

process.exit(failures ? 1 : 0);
