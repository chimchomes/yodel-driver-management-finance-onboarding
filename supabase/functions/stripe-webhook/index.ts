import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.3";
import {
  createTenantAndAdmin,
  tierFromPriceId,
  type CompanySignupPayload,
} from "../_shared/stripeBilling.ts";
import { TIER_DRIVER_LIMITS, normalizePlan, type SubscriptionTier } from "../_shared/subscriptionTiers.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, stripe-signature",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

async function verifyStripeSignature(
  rawBody: string,
  signatureHeader: string | null,
  secret: string,
): Promise<boolean> {
  if (!signatureHeader || !secret) return false;
  const parts = Object.fromEntries(
    signatureHeader.split(",").map((p) => {
      const [k, v] = p.split("=");
      return [k.trim(), v];
    }),
  );
  const timestamp = parts.t;
  const v1 = parts.v1;
  if (!timestamp || !v1) return false;

  // Reject stale timestamps (> 5 minutes)
  const tsNum = Number(timestamp);
  if (!Number.isFinite(tsNum) || Math.abs(Date.now() / 1000 - tsNum) > 300) return false;

  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signed = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(`${timestamp}.${rawBody}`),
  );
  const digest = Array.from(new Uint8Array(signed))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

  if (digest.length !== v1.length) return false;
  let diff = 0;
  for (let i = 0; i < digest.length; i++) {
    diff |= digest.charCodeAt(i) ^ v1.charCodeAt(i);
  }
  return diff === 0;
}

function metaGet(obj: Record<string, unknown> | null | undefined, key: string): string {
  const m = (obj?.metadata || {}) as Record<string, string>;
  return typeof m[key] === "string" ? m[key] : "";
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  const rawBody = await req.text();
  const webhookSecret = (Deno.env.get("STRIPE_WEBHOOK_SECRET") ?? "").trim();
  const sig = req.headers.get("stripe-signature");

  const ok = await verifyStripeSignature(rawBody, sig, webhookSecret);
  if (!ok) {
    return new Response(JSON.stringify({ error: "Invalid signature" }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  let event: Record<string, unknown>;
  try {
    event = JSON.parse(rawBody) as Record<string, unknown>;
  } catch {
    return new Response(JSON.stringify({ error: "Invalid JSON" }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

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

  const type = String(event.type || "");
  const dataObject = (event.data as { object?: Record<string, unknown> })?.object || {};

  try {
    if (type === "checkout.session.completed") {
      const session = dataObject;
      const flow = metaGet(session, "flow");
      const customerId = String(session.customer || "");
      const subscriptionId = String(session.subscription || "");
      const tierMeta = metaGet(session, "tier") || "tier2";
      const tier = normalizePlan(tierMeta) as SubscriptionTier;

      if (flow === "upgrade" || metaGet(session, "tenant_id")) {
        const tenantId = metaGet(session, "tenant_id") || String(session.client_reference_id || "");
        if (tenantId) {
          await supabase
            .from("tenants")
            .update({
              subscription_plan: tier === "free" ? "tier2" : tier,
              max_users: TIER_DRIVER_LIMITS[tier === "free" ? "tier2" : tier],
              stripe_customer_id: customerId || null,
              stripe_subscription_id: subscriptionId || null,
              subscription_status: "active",
              updated_at: new Date().toISOString(),
            })
            .eq("id", tenantId);
        }
      } else if (flow === "new_signup" || metaGet(session, "company_name")) {
        // Idempotency: skip if subscription already linked
        if (subscriptionId) {
          const { data: existing } = await supabase
            .from("tenants")
            .select("id")
            .eq("stripe_subscription_id", subscriptionId)
            .maybeSingle();
          if (existing) {
            return new Response(JSON.stringify({ received: true, skipped: "already_created" }), {
              status: 200,
              headers: { ...corsHeaders, "Content-Type": "application/json" },
            });
          }
        }

        const signup: CompanySignupPayload = {
          company_name: metaGet(session, "company_name"),
          trading_name: metaGet(session, "trading_name") || null,
          company_number: metaGet(session, "company_number") || null,
          vat_registration_number: metaGet(session, "vat_registration_number") || null,
          primary_email: metaGet(session, "primary_email") || metaGet(session, "admin_email"),
          primary_phone: metaGet(session, "primary_phone") || null,
          website: metaGet(session, "website") || null,
          address_line_1: metaGet(session, "address_line_1") || null,
          address_line_2: metaGet(session, "address_line_2") || null,
          address_line_3: null,
          address_line_4: null,
          city: metaGet(session, "city") || null,
          county: metaGet(session, "county") || null,
          postcode: metaGet(session, "postcode") || null,
          country: metaGet(session, "country") || "United Kingdom",
          admin_first_name: metaGet(session, "admin_first_name"),
          admin_surname: metaGet(session, "admin_surname"),
          admin_email: metaGet(session, "admin_email"),
        };

        if (signup.company_name && signup.admin_email && signup.admin_first_name) {
          await createTenantAndAdmin(supabase, {
            signup,
            plan: tier === "free" ? "tier2" : tier,
            stripeCustomerId: customerId || null,
            stripeSubscriptionId: subscriptionId || null,
            subscriptionStatus: "active",
            useInvite: true,
          });
        }
      }
    }

    if (
      type === "customer.subscription.created" ||
      type === "customer.subscription.updated" ||
      type === "customer.subscription.deleted"
    ) {
      const sub = dataObject;
      const subscriptionId = String(sub.id || "");
      const customerId = String(sub.customer || "");
      const status = String(sub.status || "");
      const periodEndUnix = Number(sub.current_period_end || 0);
      const periodEnd =
        Number.isFinite(periodEndUnix) && periodEndUnix > 0
          ? new Date(periodEndUnix * 1000).toISOString()
          : null;

      const items = (sub.items as { data?: Array<{ price?: { id?: string } }> })?.data || [];
      const priceId = items[0]?.price?.id || "";
      const fromPrice = tierFromPriceId(priceId);
      const fromMeta = normalizePlan(metaGet(sub, "tier"));
      const tier = (fromPrice || fromMeta) as SubscriptionTier;

      let tenantId = metaGet(sub, "tenant_id");
      if (!tenantId && subscriptionId) {
        const { data: bySub } = await supabase
          .from("tenants")
          .select("id")
          .eq("stripe_subscription_id", subscriptionId)
          .maybeSingle();
        tenantId = bySub?.id || "";
      }
      if (!tenantId && customerId) {
        const { data: byCust } = await supabase
          .from("tenants")
          .select("id")
          .eq("stripe_customer_id", customerId)
          .maybeSingle();
        tenantId = byCust?.id || "";
      }

      if (tenantId) {
        const patch: Record<string, unknown> = {
          stripe_customer_id: customerId || null,
          stripe_subscription_id: type === "customer.subscription.deleted" ? null : subscriptionId,
          subscription_status: type === "customer.subscription.deleted" ? "canceled" : status,
          subscription_current_period_end: periodEnd,
          updated_at: new Date().toISOString(),
        };
        if (type !== "customer.subscription.deleted" && (tier === "tier2" || tier === "tier3")) {
          patch.subscription_plan = tier;
          patch.max_users = TIER_DRIVER_LIMITS[tier];
        }
        // Do not auto-disable on cancel — Master Admin decides (per product rules)
        await supabase.from("tenants").update(patch).eq("id", tenantId);
      }
    }

    if (type === "invoice.paid" || type === "invoice.payment_failed") {
      const invoice = dataObject;
      const customerId = String(invoice.customer || "");
      const subscriptionId = String(invoice.subscription || "");
      if (customerId || subscriptionId) {
        let q = supabase.from("tenants").select("id");
        if (subscriptionId) q = q.eq("stripe_subscription_id", subscriptionId);
        else q = q.eq("stripe_customer_id", customerId);
        const { data: tenant } = await q.maybeSingle();
        if (tenant) {
          await supabase
            .from("tenants")
            .update({
              subscription_status: type === "invoice.paid" ? "active" : "past_due",
              updated_at: new Date().toISOString(),
            })
            .eq("id", tenant.id);
        }
      }
    }

    return new Response(JSON.stringify({ received: true }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Webhook handler failed";
    console.error("stripe-webhook error", message);
    return new Response(JSON.stringify({ error: message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
