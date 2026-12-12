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

export async function createTenantAndAdmin(
  supabase: SupabaseClient,
  opts: {
    signup: CompanySignupPayload;
    plan: SubscriptionTier;
    stripeCustomerId?: string | null;
    stripeSubscriptionId?: string | null;
    subscriptionStatus?: string | null;
    subscriptionCurrentPeriodEnd?: string | null;
    useInvite?: boolean;
  },
): Promise<{ tenantId: string; adminUserId: string | null; inviteSent: boolean }> {
  const plan = normalizePlan(opts.plan);
  const maxUsers = TIER_DRIVER_LIMITS[plan];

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

  const fullName = `${opts.signup.admin_first_name} ${opts.signup.admin_surname}`.trim();
  let adminUserId: string | null = null;
  let inviteSent = false;

  if (opts.useInvite) {
    const { data: invited, error: inviteErr } = await supabase.auth.admin.inviteUserByEmail(
      opts.signup.admin_email,
      {
        data: {
          full_name: fullName,
          first_name: opts.signup.admin_first_name,
          surname: opts.signup.admin_surname,
          requires_password_change: true,
        },
        redirectTo: `${(Deno.env.get("SITE_URL") || "").replace(/\/+$/, "")}/reset-password`,
      },
    );
    if (inviteErr || !invited?.user) {
      // Fall through to createUser with random password
      console.error("inviteUserByEmail failed", inviteErr);
    } else {
      adminUserId = invited.user.id;
      inviteSent = true;
    }
  }

  if (!adminUserId) {
    const password =
      opts.signup.admin_password && opts.signup.admin_password.length >= 8
        ? opts.signup.admin_password
        : crypto.randomUUID().replace(/-/g, "") + "Aa1!";

    const { data: created, error: createErr } = await supabase.auth.admin.createUser({
      email: opts.signup.admin_email,
      password,
      email_confirm: true,
      user_metadata: {
        full_name: fullName,
        first_name: opts.signup.admin_first_name,
        surname: opts.signup.admin_surname,
        requires_password_change: true,
      },
    });
    if (createErr || !created?.user) {
      throw new Error(createErr?.message || "Could not create admin account.");
    }
    adminUserId = created.user.id;
  }

  const { error: roleErr } = await supabase.from("user_roles").insert({
    user_id: adminUserId,
    role: "admin",
    tenant_id: tenant.id,
  });
  if (roleErr) throw new Error(roleErr.message);

  const { error: profileErr } = await supabase.from("staff_profiles").insert({
    user_id: adminUserId,
    tenant_id: tenant.id,
    email: opts.signup.admin_email,
    first_name: opts.signup.admin_first_name,
    surname: opts.signup.admin_surname,
    full_name: fullName,
  });
  if (profileErr) throw new Error(profileErr.message);

  return { tenantId: tenant.id, adminUserId, inviteSent };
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
