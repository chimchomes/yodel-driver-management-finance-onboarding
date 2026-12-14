import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.3";
import {
  linkExistingAdminToTenant,
  stripeRequest,
  type CompanySignupPayload,
} from "../_shared/stripeBilling.ts";
import { normalizePlan, type SubscriptionTier } from "../_shared/subscriptionTiers.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const TIER_ERROR = "Checkout session tier is missing or not tier2 or tier3.";
const AMOUNT_TOTAL_ERROR = "Checkout session amount_total is missing or not a positive amount.";
const AMOUNT_SUBTOTAL_ERROR = "Checkout session amount_subtotal is missing or not a positive amount.";
const CUSTOMER_ID_ERROR = "Checkout session customer id is missing.";
const ADMIN_EMAIL_ERROR = "Checkout session admin email is missing.";
const CUSTOMER_EMAIL_ERROR = "Checkout session customer email is missing.";
const EMAIL_MISMATCH_ERROR = "Checkout session admin email does not match the Stripe customer email.";

function jsonError(error: string, status: number): Response {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function metaRecord(session: Record<string, unknown>): Record<string, string> {
  const m = (session.metadata || {}) as Record<string, unknown>;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(m)) {
    if (typeof v === "string") out[k] = v;
  }
  return out;
}

function requiredText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function positiveAmount(value: unknown): boolean {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

/** Accept only a raw tier that normalizes to tier2 or tier3. Never coerce missing/free/unknown to tier2. */
function paidTier(raw: unknown): SubscriptionTier | null {
  if (typeof raw !== "string" || raw.trim() === "") return null;
  const tier = normalizePlan(raw);
  if (tier === "tier2" || tier === "tier3") return tier;
  return null;
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const url = Deno.env.get("SUPABASE_URL") ?? Deno.env.get("PROJECT_URL") ?? "";
    const serviceKey =
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? Deno.env.get("SERVICE_ROLE_KEY") ?? "";
    if (!url || !serviceKey) {
      return new Response(JSON.stringify({ error: "Server configuration missing." }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const supabase = createClient(url, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const body = await req.json().catch(() => ({}));
    const sessionId = typeof body?.session_id === "string" ? body.session_id.trim() : "";
    if (!sessionId) return jsonError("Missing Stripe session_id.", 400);

    const session = await stripeRequest(`checkout/sessions/${sessionId}`, {}, "GET");

    if (session.payment_status !== "paid") {
      return jsonError("Checkout session payment_status is not paid.", 400);
    }
    if (session.status !== "complete") {
      return jsonError("Checkout session status is not complete.", 400);
    }

    const meta = metaRecord(session);
    if (requiredText(meta.flow) !== "new_signup") {
      return jsonError("Checkout session is not a new company signup.", 400);
    }

    const tier = paidTier(meta.tier);
    if (!tier) return jsonError(TIER_ERROR, 400);

    if (!positiveAmount(session.amount_total)) return jsonError(AMOUNT_TOTAL_ERROR, 400);
    if (!positiveAmount(session.amount_subtotal)) return jsonError(AMOUNT_SUBTOTAL_ERROR, 400);

    if (typeof session.customer !== "string" || session.customer.trim() === "") {
      return jsonError(CUSTOMER_ID_ERROR, 400);
    }
    const customerId = session.customer.trim();

    if (typeof session.subscription !== "string" || session.subscription.trim() === "") {
      return jsonError("Checkout session is missing subscription id.", 400);
    }
    const subscriptionId = session.subscription.trim();

    const adminEmail = requiredText(meta.admin_email).toLowerCase();
    const customerEmail = requiredText(session.customer_email).toLowerCase();
    if (!adminEmail) return jsonError(ADMIN_EMAIL_ERROR, 400);
    if (!customerEmail) return jsonError(CUSTOMER_EMAIL_ERROR, 400);
    if (adminEmail !== customerEmail) return jsonError(EMAIL_MISMATCH_ERROR, 400);

    const companyName = requiredText(meta.company_name);
    if (!companyName) return jsonError("Checkout session is missing company name.", 400);

    const primaryEmail = requiredText(meta.primary_email).toLowerCase();
    if (!primaryEmail) return jsonError("Checkout session is missing company primary email.", 400);

    const adminFirstName = requiredText(meta.admin_first_name);
    if (!adminFirstName) return jsonError("Checkout session is missing admin first name.", 400);

    const adminSurname = requiredText(meta.admin_surname);
    if (!adminSurname) return jsonError("Checkout session is missing admin surname.", 400);

    const country = requiredText(meta.country);
    if (!country) return jsonError("Checkout session is missing country.", 400);

    const signup: CompanySignupPayload = {
      company_name: companyName,
      trading_name: requiredText(meta.trading_name) || null,
      company_number: requiredText(meta.company_number) || null,
      vat_registration_number: requiredText(meta.vat_registration_number) || null,
      primary_email: primaryEmail,
      primary_phone: requiredText(meta.primary_phone) || null,
      website: requiredText(meta.website) || null,
      address_line_1: requiredText(meta.address_line_1) || null,
      address_line_2: requiredText(meta.address_line_2) || null,
      city: requiredText(meta.city) || null,
      county: requiredText(meta.county) || null,
      postcode: requiredText(meta.postcode) || null,
      country,
      admin_first_name: adminFirstName,
      admin_surname: adminSurname,
      admin_email: adminEmail,
    };

    const { data: tenant, error: tenantError } = await supabase
      .from("tenants")
      .select("id")
      .eq("stripe_subscription_id", subscriptionId)
      .maybeSingle();
    if (tenantError) return jsonError(tenantError.message || "Could not look up the company for this checkout.", 400);
    if (!tenant?.id) return jsonError("Company account is not ready yet.", 404);

    const linked = await linkExistingAdminToTenant(supabase, {
      tenantId: tenant.id,
      signup,
    });
    if (!linked) return jsonError("Admin account is not ready yet.", 404);

    return new Response(
      JSON.stringify({
        ok: true,
        tenantId: tenant.id,
        adminUserId: linked.adminUserId,
        adminEmail,
        customerId,
        tier,
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Could not link the admin account.";
    return jsonError(message, 400);
  }
});
