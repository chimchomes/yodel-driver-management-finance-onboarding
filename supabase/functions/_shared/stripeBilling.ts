import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.39.3";
import {
  TIER_DRIVER_LIMITS,
  type SubscriptionTier,
  normalizePlan,
} from "./subscriptionTiers.ts";

export type CompanySignupPayload = {
  company_name: string;
  trading_name?: string | null;
  company_number?: string | null;
  vat_registration_number?: string | null;
  primary_email: string;
  primary_phone?: string | null;
  website?: string | null;
  address_line_1?: string | null;
  address_line_2?: string | null;
  address_line_3?: string | null;
  address_line_4?: string | null;
  city?: string | null;
  county?: string | null;
  postcode?: string | null;
  country?: string | null;
  admin_first_name: string;
  admin_surname: string;
  admin_email: string;
  admin_password?: string | null;
};

export function cleanStr(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

export function parseCompanySignup(body: Record<string, unknown>): CompanySignupPayload | { error: string } {
  const company_name = cleanStr(body.company_name);
  const primary_email = cleanStr(body.primary_email).toLowerCase();
  const admin_first_name = cleanStr(body.admin_first_name);
  const admin_surname = cleanStr(body.admin_surname);
  const admin_email = cleanStr(body.admin_email).toLowerCase();
  const admin_password = cleanStr(body.admin_password) || null;

  if (!company_name || !primary_email) {
    return { error: "Company name and primary email are required." };
  }
  if (!admin_first_name || !admin_surname || !admin_email) {
    return { error: "Admin first name, surname, and email are required." };
  }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(primary_email) || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(admin_email)) {
    return { error: "Enter valid email addresses." };
  }

  return {
    company_name,
    trading_name: cleanStr(body.trading_name) || null,
    company_number: cleanStr(body.company_number) || null,
    vat_registration_number: cleanStr(body.vat_registration_number) || null,
    primary_email,
    primary_phone: cleanStr(body.primary_phone) || null,
    website: cleanStr(body.website) || null,
    address_line_1: cleanStr(body.address_line_1) || null,
    address_line_2: cleanStr(body.address_line_2) || null,
    address_line_3: cleanStr(body.address_line_3) || null,
    address_line_4: cleanStr(body.address_line_4) || null,
    city: cleanStr(body.city) || null,
    county: cleanStr(body.county) || null,
    postcode: cleanStr(body.postcode) || null,
    country: cleanStr(body.country) || "United Kingdom",
    admin_first_name,
    admin_surname,
    admin_email,
    admin_password,
  };
}

export function signupFromStripeMetadata(meta: Record<string, string>): CompanySignupPayload | null {
  const signup = parseCompanySignup({
    company_name: meta.company_name,
    trading_name: meta.trading_name,
    company_number: meta.company_number,
    vat_registration_number: meta.vat_registration_number,
    primary_email: meta.primary_email || meta.admin_email,
    primary_phone: meta.primary_phone,
    website: meta.website,
    address_line_1: meta.address_line_1,
    address_line_2: meta.address_line_2,
    city: meta.city,
    county: meta.county,
    postcode: meta.postcode,
    country: meta.country || "United Kingdom",
    admin_first_name: meta.admin_first_name,
    admin_surname: meta.admin_surname,
    admin_email: meta.admin_email,
  });
  if ("error" in signup) return null;
  return signup;
}

export async function createTenant(
  supabase: SupabaseClient,
  opts: {
    signup: CompanySignupPayload;
    plan: SubscriptionTier;
    stripeCustomerId?: string | null;
    stripeSubscriptionId?: string | null;
    subscriptionStatus?: string | null;
    subscriptionCurrentPeriodEnd?: string | null;
  },
): Promise<{ tenantId: string }> {
  const plan = normalizePlan(opts.plan);
  const maxUsers = TIER_DRIVER_LIMITS[plan];

  if (opts.stripeSubscriptionId) {
    const { data: existing } = await supabase
      .from("tenants")
      .select("id, stripe_customer_id, stripe_subscription_id, subscription_status")
      .eq("stripe_subscription_id", opts.stripeSubscriptionId)
      .maybeSingle();
    if (existing?.id) {
      // Backfill if webhook/complete raced and one side had empty customer/sub fields.
      const patch: Record<string, unknown> = {};
      if (!existing.stripe_customer_id && opts.stripeCustomerId) {
        patch.stripe_customer_id = opts.stripeCustomerId;
      }
      if (!existing.stripe_subscription_id && opts.stripeSubscriptionId) {
        patch.stripe_subscription_id = opts.stripeSubscriptionId;
      }
      if (!existing.subscription_status && opts.subscriptionStatus) {
        patch.subscription_status = opts.subscriptionStatus;
      }
      if (Object.keys(patch).length > 0) {
        patch.updated_at = new Date().toISOString();
        await supabase.from("tenants").update(patch).eq("id", existing.id);
      }
      return { tenantId: existing.id };
    }
  }

  const { data: tenant, error: tenantError } = await supabase
    .from("tenants")
    .insert({
      company_name: opts.signup.company_name,
      trading_name: opts.signup.trading_name,
      company_number: opts.signup.company_number,
      vat_registration_number: opts.signup.vat_registration_number,
      primary_email: opts.signup.primary_email,
      primary_phone: opts.signup.primary_phone,
      website: opts.signup.website,
      address_line_1: opts.signup.address_line_1,
      address_line_2: opts.signup.address_line_2,
      address_line_3: opts.signup.address_line_3,
      address_line_4: opts.signup.address_line_4,
      city: opts.signup.city,
      county: opts.signup.county,
      postcode: opts.signup.postcode,
      country: opts.signup.country || "United Kingdom",
      status: "active",
      access_status: "active",
      subscription_plan: plan,
      max_users: maxUsers,
      stripe_customer_id: opts.stripeCustomerId ?? null,
      stripe_subscription_id: opts.stripeSubscriptionId ?? null,
      subscription_status: opts.subscriptionStatus ?? (plan === "free" ? "free" : "active"),
      subscription_current_period_end: opts.subscriptionCurrentPeriodEnd ?? null,
    })
    .select("id")
    .single();

  if (tenantError || !tenant) {
    throw new Error(tenantError?.message || "Could not create company.");
  }

  return { tenantId: tenant.id };
}

async function findAuthUserByEmail(
  supabase: SupabaseClient,
  email: string,
): Promise<{ id: string } | null> {
  const target = email.trim().toLowerCase();
  for (let page = 1; page <= 20; page += 1) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw new Error(error.message || "Could not look up existing admin email.");
    const found = (data?.users || []).find((u) => (u.email || "").toLowerCase() === target);
    if (found?.id) return { id: found.id };
    if ((data?.users || []).length < 200) return null;
  }
  return null;
}

/** Creates the admin auth user with the given password and requires_password_change. */
export async function createAdminForTenant(
  supabase: SupabaseClient,
  opts: {
    tenantId: string;
    signup: CompanySignupPayload;
    password: string;
  },
): Promise<{ adminUserId: string; alreadyExists: boolean }> {
  if (!opts.password || opts.password.length < 8) {
    throw new Error("Admin password must be at least 8 characters.");
  }

  const { data: existingRole } = await supabase
    .from("user_roles")
    .select("user_id")
    .eq("tenant_id", opts.tenantId)
    .eq("role", "admin")
    .limit(1)
    .maybeSingle();

  const fullName = `${opts.signup.admin_first_name} ${opts.signup.admin_surname}`.trim();
  const meta = {
    full_name: fullName,
    first_name: opts.signup.admin_first_name,
    surname: opts.signup.admin_surname,
    requires_password_change: true,
  };

  if (existingRole?.user_id) {
    const { error: updErr } = await supabase.auth.admin.updateUserById(existingRole.user_id, {
      password: opts.password,
      user_metadata: meta,
    });
    if (updErr) throw new Error(updErr.message || "Could not update admin password.");
    return { adminUserId: existingRole.user_id, alreadyExists: true };
  }

  const { data: created, error: createErr } = await supabase.auth.admin.createUser({
    email: opts.signup.admin_email,
    password: opts.password,
    email_confirm: true,
    user_metadata: meta,
  });

  let adminUserId = created?.user?.id || "";
  let alreadyExists = false;

  if (createErr || !adminUserId) {
    // Email may already exist from a prior signup attempt — reuse that auth user.
    const existing = await findAuthUserByEmail(supabase, opts.signup.admin_email);
    if (!existing?.id) {
      throw new Error(createErr?.message || "Could not create admin account.");
    }
    adminUserId = existing.id;
    alreadyExists = true;
    const { error: updErr } = await supabase.auth.admin.updateUserById(adminUserId, {
      password: opts.password,
      email_confirm: true,
      user_metadata: meta,
    });
    if (updErr) throw new Error(updErr.message || "Could not update existing admin account.");
  }

  const { data: roleRow } = await supabase
    .from("user_roles")
    .select("id")
    .eq("user_id", adminUserId)
    .eq("tenant_id", opts.tenantId)
    .eq("role", "admin")
    .maybeSingle();
  if (!roleRow) {
    const { error: roleErr } = await supabase.from("user_roles").insert({
      user_id: adminUserId,
      role: "admin",
      tenant_id: opts.tenantId,
    });
    if (roleErr) throw new Error(roleErr.message);
  }

  const { data: profileRow } = await supabase
    .from("staff_profiles")
    .select("user_id")
    .eq("user_id", adminUserId)
    .eq("tenant_id", opts.tenantId)
    .maybeSingle();
  if (!profileRow) {
    const { error: profileErr } = await supabase.from("staff_profiles").insert({
      user_id: adminUserId,
      tenant_id: opts.tenantId,
      email: opts.signup.admin_email,
      first_name: opts.signup.admin_first_name,
      surname: opts.signup.admin_surname,
      full_name: fullName,
    });
    if (profileErr) throw new Error(profileErr.message);
  }

  return { adminUserId, alreadyExists };
}

const CHECKOUT_PASSWORD_TABLE = "checkout_signup_passwords";

/** Persist the temporary password server-side, keyed by the Stripe Checkout session id. */
export async function stashCheckoutPassword(
  supabase: SupabaseClient,
  sessionId: string,
  password: string,
): Promise<void> {
  const { error } = await supabase.from(CHECKOUT_PASSWORD_TABLE).insert({
    checkout_session_id: sessionId,
    password,
  });
  if (error) {
    console.error("checkout password stash insert failed", error.code || "unknown");
    throw new Error("Could not store the temporary password for this checkout.");
  }
}

/**
 * Create the admin auth user from the stashed checkout password.
 * Does not invent a password. Consumes the stash only after the user exists.
 */
export async function createAdminFromCheckoutStash(
  supabase: SupabaseClient,
  opts: {
    tenantId: string;
    signup: CompanySignupPayload;
    sessionId: string;
  },
): Promise<"created" | "already_linked" | "missing_password"> {
  const { data: existingAdmin, error: roleLookupError } = await supabase
    .from("user_roles")
    .select("user_id")
    .eq("tenant_id", opts.tenantId)
    .eq("role", "admin")
    .limit(1)
    .maybeSingle();
  if (roleLookupError) {
    throw new Error(roleLookupError.message || "Could not look up company admin.");
  }

  if (existingAdmin?.user_id) {
    if (opts.sessionId) {
      await supabase.from(CHECKOUT_PASSWORD_TABLE).delete().eq("checkout_session_id", opts.sessionId);
    }
    return "already_linked";
  }

  if (!opts.sessionId) return "missing_password";

  const { data: stash, error: stashError } = await supabase
    .from(CHECKOUT_PASSWORD_TABLE)
    .select("password")
    .eq("checkout_session_id", opts.sessionId)
    .maybeSingle();
  if (stashError) {
    console.error("checkout password stash read failed", stashError.code || "unknown");
    return "missing_password";
  }

  const password = typeof stash?.password === "string" ? stash.password : "";
  if (!password || password.length < 8) return "missing_password";

  await createAdminForTenant(supabase, {
    tenantId: opts.tenantId,
    signup: opts.signup,
    password,
  });

  const { error: deleteError } = await supabase
    .from(CHECKOUT_PASSWORD_TABLE)
    .delete()
    .eq("checkout_session_id", opts.sessionId);
  if (deleteError) {
    console.error("checkout password stash delete failed", deleteError.code || "unknown");
  }
  return "created";
}

/**
 * Link an already-created auth user to a tenant. Does not create the user or set a password.
 * Returns null when no auth user exists for the admin email.
 */
export async function linkExistingAdminToTenant(
  supabase: SupabaseClient,
  opts: {
    tenantId: string;
    signup: CompanySignupPayload;
  },
): Promise<{ adminUserId: string } | null> {
  const existing = await findAuthUserByEmail(supabase, opts.signup.admin_email);
  if (!existing?.id) return null;

  const adminUserId = existing.id;
  const fullName = `${opts.signup.admin_first_name} ${opts.signup.admin_surname}`.trim();

  const { data: roleRow, error: roleLookupError } = await supabase
    .from("user_roles")
    .select("id")
    .eq("user_id", adminUserId)
    .eq("tenant_id", opts.tenantId)
    .eq("role", "admin")
    .maybeSingle();
  if (roleLookupError) throw new Error(roleLookupError.message || "Could not look up admin role.");
  if (!roleRow) {
    const { error: roleErr } = await supabase.from("user_roles").insert({
      user_id: adminUserId,
      role: "admin",
      tenant_id: opts.tenantId,
    });
    if (roleErr) throw new Error(roleErr.message || "Could not link admin role.");
  }

  const { data: profileRow, error: profileLookupError } = await supabase
    .from("staff_profiles")
    .select("user_id")
    .eq("user_id", adminUserId)
    .eq("tenant_id", opts.tenantId)
    .maybeSingle();
  if (profileLookupError) throw new Error(profileLookupError.message || "Could not look up staff profile.");
  if (!profileRow) {
    const { error: profileErr } = await supabase.from("staff_profiles").insert({
      user_id: adminUserId,
      tenant_id: opts.tenantId,
      email: opts.signup.admin_email,
      first_name: opts.signup.admin_first_name,
      surname: opts.signup.admin_surname,
      full_name: fullName,
    });
    if (profileErr) throw new Error(profileErr.message || "Could not link staff profile.");
  }

  return { adminUserId };
}

/** Free plan: create tenant + admin in one step with the password from the form. */
export async function createTenantAndAdmin(
  supabase: SupabaseClient,
  opts: {
    signup: CompanySignupPayload;
    plan: SubscriptionTier;
    stripeCustomerId?: string | null;
    stripeSubscriptionId?: string | null;
    subscriptionStatus?: string | null;
    subscriptionCurrentPeriodEnd?: string | null;
  },
): Promise<{ tenantId: string; adminUserId: string }> {
  if (!opts.signup.admin_password || opts.signup.admin_password.length < 8) {
    throw new Error("Admin password must be at least 8 characters.");
  }

  const { tenantId } = await createTenant(supabase, opts);
  const { adminUserId } = await createAdminForTenant(supabase, {
    tenantId,
    signup: opts.signup,
    password: opts.signup.admin_password,
  });

  return { tenantId, adminUserId };
}

export async function stripeRequest(
  path: string,
  params: Record<string, string> = {},
  method = "POST",
): Promise<Record<string, unknown>> {
  const key = (Deno.env.get("STRIPE_SECRET_KEY") ?? "").trim();
  if (!key) throw new Error("Missing STRIPE_SECRET_KEY edge function secret.");

  const qs = new URLSearchParams(params);
  const endpoint =
    method === "GET" && qs.toString()
      ? `https://api.stripe.com/v1/${path}?${qs.toString()}`
      : `https://api.stripe.com/v1/${path}`;

  const res = await fetch(endpoint, {
    method,
    headers: {
      Authorization: `Bearer ${key}`,
      ...(method === "GET" ? {} : { "Content-Type": "application/x-www-form-urlencoded" }),
    },
    body: method === "GET" ? undefined : qs,
  });
  const json = (await res.json()) as Record<string, unknown>;
  if (!res.ok) {
    const err = json.error as { message?: string } | undefined;
    throw new Error(err?.message || `Stripe error (${res.status})`);
  }
  return json;
}

export function priceIdForTier(tier: SubscriptionTier): string | null {
  if (tier === "tier2") return (Deno.env.get("STRIPE_PRICE_TIER2") ?? "").trim() || null;
  if (tier === "tier3") return (Deno.env.get("STRIPE_PRICE_TIER3") ?? "").trim() || null;
  return null;
}

export function tierFromPriceId(priceId: string): SubscriptionTier | null {
  const t2 = (Deno.env.get("STRIPE_PRICE_TIER2") ?? "").trim();
  const t3 = (Deno.env.get("STRIPE_PRICE_TIER3") ?? "").trim();
  if (priceId && priceId === t2) return "tier2";
  if (priceId && priceId === t3) return "tier3";
  return null;
}
