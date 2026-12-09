import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.3";
import { validateAccessToken } from "../_shared/gdprAccessToken.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const PROFILE_FIELDS = [
  "first_name",
  "surname",
  "email",
  "contact_phone",
  "address_line_1",
  "address_line_2",
  "address_line_3",
  "postcode",
  "emergency_contact_name",
  "emergency_contact_phone",
  "national_insurance",
  "passport_number",
  "license_number",
] as const;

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
    const accessToken = typeof body?.accessToken === "string" ? body.accessToken.trim() : "";
    const tokenCheck = await validateAccessToken(supabaseAdmin, serviceKey, accessToken);
    if (!tokenCheck.ok) {
      return new Response(
        JSON.stringify({ error: tokenCheck.error }),
        { status: tokenCheck.status, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const tenantId = tokenCheck.payload.tenantId;
    const driverProfileId = tokenCheck.payload.driverProfileId;

    const { data: tenant, error: tenantError } = await supabaseAdmin
      .from("tenants")
      .select("id, company_name")
      .eq("id", tenantId)
      .in("status", ["active", "onboarding"])
      .maybeSingle();

    if (tenantError || !tenant) {
      return new Response(
        JSON.stringify({ error: "Selected company could not be found" }),
        { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    // Include inactive drivers — active flag is not a filter; exclude already-deleted profiles below.
    const { data: profile, error: profileError } = await supabaseAdmin
      .from("driver_profiles")
      .select("*")
      .eq("id", driverProfileId)
      .eq("tenant_id", tenantId)
      .maybeSingle();

    if (profileError) throw profileError;
    if (!profile) {
      return new Response(
        JSON.stringify({ error: "No driver profile found for that email at this company" }),
        { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const isDeletedProfile =
      profile.status === "deleted" ||
      /^deleted\d+@dsp\.com$/i.test(String(profile.email || "")) ||
      String(profile.first_name || "").trim().toLowerCase() === "deleted user";

    if (isDeletedProfile) {
      return new Response(
        JSON.stringify({
          error:
            "This driver profile has already been permanently deleted under GDPR erasure and cannot be modified or deleted again.",
        }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const fields: Record<string, string> = {};
    for (const key of PROFILE_FIELDS) {
      const value = profile[key];
      fields[key] = value === null || value === undefined ? "" : String(value);
    }

    let isInactiveRole = false;
    if (profile.user_id) {
      const { data: roles } = await supabaseAdmin
        .from("user_roles")
        .select("role")
        .eq("user_id", profile.user_id)
        .eq("tenant_id", tenantId);
      isInactiveRole = (roles || []).some((r) => String(r.role) === "inactive");
    }
    const isActive =
      profile.status !== "inactive" && profile.active !== false && !isInactiveRole;
    const driverStatus = isActive ? "active" : "inactive";

    return new Response(
      JSON.stringify({
        ok: true,
        companyName: tenant.company_name,
        profileId: profile.id,
        userId: profile.user_id,
        name:
          profile.name ||
          [profile.first_name, profile.surname].filter(Boolean).join(" ").trim() ||
          null,
        operatorId: profile.operator_id ?? null,
        active: isActive,
        status: driverStatus,
        track: driverStatus,
        fields,
        editableFields: PROFILE_FIELDS,
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Could not look up profile";
    return new Response(JSON.stringify({ error: message }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
