import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.3";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const ALLOWED_REQUEST_TYPES = new Set([
  "lawful_basis",
  "access",
  "rectification",
  "erasure",
  "restriction",
  "portability",
  "objection",
  "breach_notification",
]);

type RequestRow = {
  user_id: string | null;
  tenant_id: string;
  request_type: string;
  additional_text: string | null;
  email: string;
  email_verified: boolean;
  status: "pending";
};

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const url = Deno.env.get("SUPABASE_URL") ?? Deno.env.get("PROJECT_URL") ?? "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? Deno.env.get("SERVICE_ROLE_KEY") ?? "";
    if (!url || !serviceKey) {
      return new Response(
        JSON.stringify({ error: "Server configuration is missing SUPABASE_URL or service key." }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const supabaseAdmin = createClient(url, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const body = await req.json().catch(() => ({}));
    const tenantId = typeof body?.tenantId === "string" ? body.tenantId.trim() : "";
    const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
    const notes =
      typeof body?.notes === "string" && body.notes.trim().length > 0 ? body.notes.trim() : null;
    const requestTypes = Array.isArray(body?.requestTypes)
      ? [...new Set(body.requestTypes.map((value: unknown) => String(value)))]
      : [];

    if (!tenantId || !email || requestTypes.length === 0) {
      return new Response(
        JSON.stringify({ error: "tenantId, email, and at least one request type are required" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    if (!requestTypes.every((requestType) => ALLOWED_REQUEST_TYPES.has(requestType))) {
      return new Response(
        JSON.stringify({ error: "One or more GDPR request types are invalid" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const { data: tenant, error: tenantError } = await supabaseAdmin
      .from("tenants")
      .select("id")
      .eq("id", tenantId)
      .in("status", ["active", "onboarding"])
      .maybeSingle();

    if (tenantError || !tenant) {
      return new Response(
        JSON.stringify({ error: "Selected company could not be found" }),
        { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    // Temporary GDPR-only bypass: keep the OTP machinery in the app, but allow test requests
    // to be recorded without email verification while that flow is being debugged.
    let resolvedUserId: string | null = null;

    const { data: driverProfile } = await supabaseAdmin
      .from("driver_profiles")
      .select("user_id")
      .ilike("email", email)
      .limit(1)
      .maybeSingle();
    resolvedUserId = (driverProfile?.user_id as string | null) ?? null;

    if (!resolvedUserId) {
      const { data: staffProfile } = await supabaseAdmin
        .from("staff_profiles")
        .select("user_id")
        .ilike("email", email)
        .limit(1)
        .maybeSingle();
      resolvedUserId = (staffProfile?.user_id as string | null) ?? null;
    }

    const rows: RequestRow[] = requestTypes.map((requestType) => ({
      user_id: resolvedUserId,
      tenant_id: tenantId,
      request_type: requestType,
      additional_text: notes,
      email,
      email_verified: false,
      status: "pending",
    }));

    const { error: insertError } = await supabaseAdmin.from("gdpr_requests").insert(rows);
    if (insertError) throw insertError;

    return new Response(
      JSON.stringify({
        ok: true,
        count: rows.length,
        email_verified: false,
        user_id: resolvedUserId,
        bypassed_verification: true,
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Could not submit GDPR request";
    return new Response(
      JSON.stringify({ error: message }),
      { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }
});
