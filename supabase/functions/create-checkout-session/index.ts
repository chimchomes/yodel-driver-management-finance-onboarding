import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.3";
import {
  parseCompanySignup,
  priceIdForTier,
  stashCheckoutPassword,
  stripeRequest,
} from "../_shared/stripeBilling.ts";
import { normalizePlan, type SubscriptionTier } from "../_shared/subscriptionTiers.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const body = await req.json().catch(() => ({}));
    const tier = normalizePlan(String(body?.tier || ""));
    if (tier === "free") {
      return new Response(
        JSON.stringify({ error: "Use create-free-tenant for the Free plan." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const priceId = priceIdForTier(tier as SubscriptionTier);
    if (!priceId) {
      return new Response(
        JSON.stringify({
          error: `Missing Stripe price secret for ${tier}. Set STRIPE_PRICE_TIER2 / STRIPE_PRICE_TIER3.`,
        }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const originRaw = typeof body?.origin === "string" ? body.origin.trim() : "";
    let origin = "";
    try {
      const u = new URL(originRaw);
      if (u.protocol === "http:" || u.protocol === "https:") origin = u.origin;
    } catch {
      /* ignore */
    }
    if (!origin) {
      origin = (Deno.env.get("SITE_URL") ?? "").trim().replace(/\/+$/, "");
    }
    if (!origin) {
      return new Response(JSON.stringify({ error: "Could not determine site URL." }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const signup = parseCompanySignup(body as Record<string, unknown>);
    if ("error" in signup) {
      return new Response(JSON.stringify({ error: signup.error }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    if (!signup.admin_password || signup.admin_password.length < 8) {
      return new Response(JSON.stringify({ error: "Temporary password must be at least 8 characters." }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? Deno.env.get("PROJECT_URL") ?? "";
    const serviceKey =
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? Deno.env.get("SERVICE_ROLE_KEY") ?? "";
    if (!supabaseUrl || !serviceKey) {
      return new Response(JSON.stringify({ error: "Server configuration missing." }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const supabase = createClient(supabaseUrl, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    // Encode signup payload into Stripe metadata (Stripe limits each value to 500 chars)
    const meta: Record<string, string> = {
      tier,
      company_name: signup.company_name.slice(0, 450),
      primary_email: signup.primary_email,
      admin_email: signup.admin_email,
      admin_first_name: signup.admin_first_name.slice(0, 100),
      admin_surname: signup.admin_surname.slice(0, 100),
      trading_name: (signup.trading_name || "").slice(0, 200),
      company_number: (signup.company_number || "").slice(0, 100),
      vat_registration_number: (signup.vat_registration_number || "").slice(0, 100),
      primary_phone: (signup.primary_phone || "").slice(0, 50),
      website: (signup.website || "").slice(0, 200),
      address_line_1: (signup.address_line_1 || "").slice(0, 200),
      address_line_2: (signup.address_line_2 || "").slice(0, 200),
      city: (signup.city || "").slice(0, 100),
      county: (signup.county || "").slice(0, 100),
      postcode: (signup.postcode || "").slice(0, 30),
      country: (signup.country || "United Kingdom").slice(0, 80),
      flow: "new_signup",
    };

    const params: Record<string, string> = {
      mode: "subscription",
      success_url: `${origin}/subscribe/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/subscribe?cancelled=1`,
      "line_items[0][price]": priceId,
      "line_items[0][quantity]": "1",
      customer_email: signup.admin_email,
      client_reference_id: signup.admin_email,
      "subscription_data[metadata][tier]": tier,
      "subscription_data[metadata][admin_email]": signup.admin_email,
    };
    for (const [k, v] of Object.entries(meta)) {
      params[`metadata[${k}]`] = v;
    }

    const session = await stripeRequest("checkout/sessions", params);
    const sessionId = String(session.id || "");
    if (!sessionId || !session.url) {
      throw new Error("Stripe did not return a checkout session.");
    }

    // Password stays server-side, keyed by the Checkout session. Never put it in Stripe metadata or the response.
    await stashCheckoutPassword(supabase, sessionId, signup.admin_password);

    return new Response(
      JSON.stringify({ ok: true, url: session.url, sessionId }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Checkout failed";
    return new Response(JSON.stringify({ error: message }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
