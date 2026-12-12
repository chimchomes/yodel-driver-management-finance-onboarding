import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.3";
import {
  createAdminForTenant,
  createTenant,
  signupFromStripeMetadata,
  stripeRequest,
} from "../_shared/stripeBilling.ts";
import { normalizePlan, type SubscriptionTier } from "../_shared/subscriptionTiers.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function metaRecord(session: Record<string, unknown>): Record<string, string> {
  const m = (session.metadata || {}) as Record<string, unknown>;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(m)) {
    if (typeof v === "string") out[k] = v;
  }
  return out;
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
    const mode = typeof body?.mode === "string" ? body.mode.trim() : "complete";
    if (!sessionId) {
      return new Response(JSON.stringify({ error: "Missing Stripe session_id." }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const session = await stripeRequest(`checkout/sessions/${sessionId}`, {}, "GET");
    const paymentStatus = String(session.payment_status || "");
    const status = String(session.status || "");
    if (paymentStatus !== "paid" && status !== "complete") {
      return new Response(JSON.stringify({ error: "Payment is not complete yet." }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const meta = metaRecord(session);
    if (meta.flow && meta.flow !== "new_signup") {
      return new Response(JSON.stringify({ error: "This checkout session is not a new company signup." }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const signup = signupFromStripeMetadata(meta);
    if (!signup) {
      return new Response(JSON.stringify({ error: "Checkout session is missing company or admin details." }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const tier = normalizePlan(meta.tier || "tier2") as SubscriptionTier;
    const customerId = String(session.customer || "") || null;
    const subscriptionId = String(session.subscription || "") || null;

    // Ensure tenant exists (webhook may still be racing).
    const { tenantId } = await createTenant(supabase, {
      signup,
      plan: tier === "free" ? "tier2" : tier,
      stripeCustomerId: customerId,
      stripeSubscriptionId: subscriptionId,
      subscriptionStatus: "active",
    });

    const { data: existingAdmin } = await supabase
      .from("user_roles")
      .select("user_id")
      .eq("tenant_id", tenantId)
      .eq("role", "admin")
      .limit(1)
      .maybeSingle();

    if (mode === "status") {
      return new Response(
        JSON.stringify({
          ok: true,
          tenantId,
          adminEmail: signup.admin_email,
          companyName: signup.company_name,
          adminReady: Boolean(existingAdmin?.user_id),
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const confirmEmail = cleanEmail(body?.admin_email);
    const password = typeof body?.password === "string" ? body.password : "";
    const confirmPassword = typeof body?.confirm_password === "string" ? body.confirm_password : "";

    if (!confirmEmail) {
      return new Response(JSON.stringify({ error: "Confirm the admin email address." }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    if (confirmEmail !== signup.admin_email.toLowerCase()) {
      return new Response(
        JSON.stringify({
          error: "Admin email does not match the email used at checkout. Check and try again.",
        }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }
    if (password.length < 8) {
      return new Response(JSON.stringify({ error: "Password must be at least 8 characters." }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    if (password !== confirmPassword) {
      return new Response(JSON.stringify({ error: "Passwords do not match." }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (existingAdmin?.user_id) {
      // Allow re-submit only while first-login change is still required.
      const { data: userData } = await supabase.auth.admin.getUserById(existingAdmin.user_id);
      const stillNeedsChange = Boolean(userData?.user?.user_metadata?.requires_password_change);
      if (!stillNeedsChange) {
        return new Response(
          JSON.stringify({
            ok: true,
            alreadyComplete: true,
            adminEmail: signup.admin_email,
            message: "Admin account is already set up. Sign in with your password.",
          }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }
    }

    const result = await createAdminForTenant(supabase, {
      tenantId,
      signup,
      password,
    });

    return new Response(
      JSON.stringify({
        ok: true,
        tenantId,
        adminUserId: result.adminUserId,
        adminEmail: signup.admin_email,
        requiresPasswordChange: true,
        message:
          "Admin password saved. Sign in with this email and password — you will be asked to choose a new password on first login.",
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Could not complete signup";
    return new Response(JSON.stringify({ error: message }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});

function cleanEmail(v: unknown): string {
  return typeof v === "string" ? v.trim().toLowerCase() : "";
}
