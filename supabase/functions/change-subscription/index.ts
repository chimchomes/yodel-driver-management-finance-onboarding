import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.3";
import { priceIdForTier, stripeRequest } from "../_shared/stripeBilling.ts";
import {
  DOWNGRADE_BLOCKED_MESSAGE,
  TIER_DRIVER_LIMITS,
  countActiveDrivers,
  normalizePlan,
  type SubscriptionTier,
} from "../_shared/subscriptionTiers.ts";
import { tenantAccessDeniedResponse } from "../_shared/tenantAccess.ts";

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

    const authHeader = req.headers.get("Authorization") || "";
    const jwt = authHeader.replace(/^Bearer\s+/i, "");
    if (!jwt) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { data: userRes, error: userErr } = await supabase.auth.getUser(jwt);
    if (userErr || !userRes?.user) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const accessDenied = await tenantAccessDeniedResponse(supabase, userRes.user.id, corsHeaders);
    if (accessDenied) return accessDenied;

    const { data: roles } = await supabase
      .from("user_roles")
      .select("role, tenant_id")
      .eq("user_id", userRes.user.id)
      .eq("role", "admin");
    const tenantId = roles?.[0]?.tenant_id as string | undefined;
    if (!tenantId) {
      return new Response(JSON.stringify({ error: "Admin role required." }), {
        status: 403,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const body = await req.json().catch(() => ({}));
    const targetTier = normalizePlan(String(body?.tier || "")) as SubscriptionTier;

    const { data: tenant, error: tenantErr } = await supabase
      .from("tenants")
      .select("*")
      .eq("id", tenantId)
      .maybeSingle();
    if (tenantErr || !tenant) {
      return new Response(JSON.stringify({ error: "Company not found." }), {
        status: 404,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const currentTier = normalizePlan(tenant.subscription_plan);
    if (targetTier === currentTier) {
      return new Response(JSON.stringify({ ok: true, message: "Already on that plan." }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const used = await countActiveDrivers(supabase, tenantId);
    const newLimit = TIER_DRIVER_LIMITS[targetTier];
    if (used > newLimit) {
      return new Response(
        JSON.stringify({
          error: DOWNGRADE_BLOCKED_MESSAGE,
          used,
          limit: newLimit,
        }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    // Downgrade / switch to Free — no Stripe charge; clear paid subscription if any
    if (targetTier === "free") {
      if (tenant.stripe_subscription_id) {
        try {
          await stripeRequest(`subscriptions/${tenant.stripe_subscription_id}`, {
            cancel_at_period_end: "true",
          });
        } catch (e) {
          console.error("cancel_at_period_end failed", e);
        }
      }
      await supabase
        .from("tenants")
        .update({
          subscription_plan: "free",
          max_users: TIER_DRIVER_LIMITS.free,
          subscription_status: "free",
          updated_at: new Date().toISOString(),
        })
        .eq("id", tenantId);

      return new Response(
        JSON.stringify({
          ok: true,
          plan: "free",
          maxDrivers: TIER_DRIVER_LIMITS.free,
          message: "Switched to Free. Paid subscription will end at period end if it was active.",
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const priceId = priceIdForTier(targetTier);
    if (!priceId) {
      return new Response(JSON.stringify({ error: "Stripe price not configured for that tier." }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Upgrade from Free → paid: new Checkout
    if (!tenant.stripe_subscription_id || currentTier === "free") {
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

      const params: Record<string, string> = {
        mode: "subscription",
        success_url: `${origin}/subscription?upgraded=1`,
        cancel_url: `${origin}/subscription?cancelled=1`,
        "line_items[0][price]": priceId,
        "line_items[0][quantity]": "1",
        client_reference_id: tenantId,
        "metadata[flow]": "upgrade",
        "metadata[tenant_id]": tenantId,
        "metadata[tier]": targetTier,
        "subscription_data[metadata][tenant_id]": tenantId,
        "subscription_data[metadata][tier]": targetTier,
      };
      if (tenant.stripe_customer_id) {
        params.customer = tenant.stripe_customer_id;
      } else if (tenant.primary_email) {
        params.customer_email = String(tenant.primary_email);
      }

      const session = await stripeRequest("checkout/sessions", params);
      return new Response(JSON.stringify({ ok: true, url: session.url }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Paid → paid: update subscription item price
    const sub = await stripeRequest(
      `subscriptions/${tenant.stripe_subscription_id}`,
      {},
      "GET",
    );
    const items = (sub.items as { data?: Array<{ id: string; price?: { id?: string } }> })?.data || [];
    const itemId = items[0]?.id;
    if (!itemId) {
      return new Response(JSON.stringify({ error: "Could not find subscription item to update." }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    await stripeRequest(`subscriptions/${tenant.stripe_subscription_id}`, {
      "items[0][id]": itemId,
      "items[0][price]": priceId,
      proration_behavior: "create_prorations",
      "metadata[tier]": targetTier,
      "metadata[tenant_id]": tenantId,
    });

    await supabase
      .from("tenants")
      .update({
        subscription_plan: targetTier,
        max_users: TIER_DRIVER_LIMITS[targetTier],
        subscription_status: "active",
        updated_at: new Date().toISOString(),
      })
      .eq("id", tenantId);

    return new Response(
      JSON.stringify({
        ok: true,
        plan: targetTier,
        maxDrivers: TIER_DRIVER_LIMITS[targetTier],
        message: `Plan updated to ${targetTier}.`,
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Change plan failed";
    return new Response(JSON.stringify({ error: message }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
