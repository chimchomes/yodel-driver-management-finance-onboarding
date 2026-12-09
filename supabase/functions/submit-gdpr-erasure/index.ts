import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.3";
import { markTokenUsed, validateAccessToken } from "../_shared/gdprAccessToken.ts";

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
    const consumeToken = body?.consumeToken !== false;
    const tokenCheck = await validateAccessToken(supabaseAdmin, serviceKey, accessToken);
    if (!tokenCheck.ok) {
      return new Response(
        JSON.stringify({ error: tokenCheck.error }),
        { status: tokenCheck.status, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const tenantId = tokenCheck.payload.tenantId;
    const driverProfileId = tokenCheck.payload.driverProfileId;
    const requestedEmail = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
    const notes =
      typeof body?.notes === "string" && body.notes.trim().length > 0 ? body.notes.trim() : null;
    const confirmedPermanent = body?.confirmedPermanent === true;

    if (!confirmedPermanent) {
      return new Response(
        JSON.stringify({ error: "You must confirm that erasure is permanent and irreversible." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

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

    // Resolve driver profile by verified driverProfileId (works even if email was just rectified).
    const { data: driverProfile } = await supabaseAdmin
      .from("driver_profiles")
      .select("*")
      .eq("id", driverProfileId)
      .eq("tenant_id", tenantId)
      .maybeSingle();

    const email =
      (driverProfile?.email ? String(driverProfile.email).trim().toLowerCase() : "") ||
      requestedEmail ||
      tokenCheck.payload.email;

    if (
      driverProfile &&
      (driverProfile.status === "deleted" ||
        /^deleted\d+@dsp\.com$/i.test(String(driverProfile.email || "")) ||
        String(driverProfile.first_name || "").trim().toLowerCase() === "deleted user")
    ) {
      return new Response(
        JSON.stringify({ error: "This profile has already been permanently deleted." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    let resolvedUserId: string | null = (driverProfile?.user_id as string | null) ?? null;

    if (!resolvedUserId) {
      const { data: staffProfile } = await supabaseAdmin
        .from("staff_profiles")
        .select("user_id")
        .eq("tenant_id", tenantId)
        .ilike("email", email)
        .limit(1)
        .maybeSingle();
      resolvedUserId = (staffProfile?.user_id as string | null) ?? null;
    }

    let isInactiveRole = false;
    if (resolvedUserId) {
      const { data: roles } = await supabaseAdmin
        .from("user_roles")
        .select("role")
        .eq("user_id", resolvedUserId)
        .eq("tenant_id", tenantId);
      isInactiveRole = (roles || []).some((r) => String(r.role) === "inactive");
    }

    const isActive = driverProfile
      ? driverProfile.status !== "inactive" && driverProfile.active !== false && !isInactiveRole
      : !isInactiveRole;
    const track = isActive ? "active" : "inactive";

    const additionalText = [
      `Track: ${track === "active" ? "Active user" : "Inactive user"}`,
      driverProfile?.operator_id ? `Operator ID: ${driverProfile.operator_id}` : null,
      notes ? `Requester notes: ${notes}` : null,
    ]
      .filter(Boolean)
      .join("\n");

    const { data: requestRow, error: insertError } = await supabaseAdmin
      .from("gdpr_requests")
      .insert({
        user_id: resolvedUserId,
        tenant_id: tenantId,
        request_type: "erasure",
        additional_text: additionalText,
        email,
        email_verified: true,
        status: "pending",
      })
      .select("id, status")
      .single();

    if (insertError || !requestRow) throw insertError ?? new Error("Failed to create erasure request");

    if (consumeToken) {
      await markTokenUsed(supabaseAdmin, accessToken, tokenCheck.payload);
    }

    // Notify tenant admins in-app.
    const { data: adminRoles } = await supabaseAdmin
      .from("user_roles")
      .select("user_id")
      .eq("tenant_id", tenantId)
      .eq("role", "admin");
    const adminIds = Array.from(
      new Set((adminRoles || []).map((r) => String(r.user_id)).filter(Boolean)),
    );
    if (adminIds.length > 0) {
      const senderId = resolvedUserId || adminIds[0];
      const notifRows = adminIds.map((adminId) => ({
        sender_id: senderId,
        recipient_id: adminId,
        title: "GDPR erasure request submitted",
        body: `${email} (${track} user) submitted an Erasure (Delete Request). Review pre-flight in Data Requests. Request ${requestRow.id}.`,
        kind: "alert",
        meta: {
          gdpr_request_id: requestRow.id,
          track,
          profile_id: driverProfile?.id ?? null,
        },
        tenant_id: tenantId,
      }));
      const { error: notifError } = await supabaseAdmin.from("notifications").insert(notifRows);
      if (notifError) console.error("admin notification insert failed", notifError);
    }

    return new Response(
      JSON.stringify({
        ok: true,
        requestId: requestRow.id,
        status: requestRow.status,
        track,
        user_id: resolvedUserId,
        companyName: tenant.company_name,
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Could not submit erasure request";
    return new Response(JSON.stringify({ error: message }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
