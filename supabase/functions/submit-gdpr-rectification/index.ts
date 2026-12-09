import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.3";
import { markTokenUsed, validateAccessToken } from "../_shared/gdprAccessToken.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const ALLOWED_FIELDS = [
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

type AllowedField = (typeof ALLOWED_FIELDS)[number];

function clean(value: unknown): string {
  if (value === null || value === undefined) return "";
  return String(value).trim();
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const brevoKey = (Deno.env.get("BREVO_API_KEY") ?? "").trim().replace(/^["']|["']$/g, "");
    if (!brevoKey) {
      return new Response(
        JSON.stringify({ error: "Missing BREVO_API_KEY edge function secret" }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const url = Deno.env.get("SUPABASE_URL") ?? Deno.env.get("PROJECT_URL") ?? "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? Deno.env.get("SERVICE_ROLE_KEY") ?? "";
    if (!url || !serviceKey) {
      return new Response(
        JSON.stringify({ error: "Missing SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY" }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const supabase = createClient(url, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const body = await req.json().catch(() => ({}));
    const accessToken = typeof body?.accessToken === "string" ? body.accessToken.trim() : "";
    const consumeToken = body?.consumeToken !== false;
    const tokenCheck = await validateAccessToken(supabase, serviceKey, accessToken);
    if (!tokenCheck.ok) {
      return new Response(
        JSON.stringify({ error: tokenCheck.error }),
        { status: tokenCheck.status, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const tenantId = tokenCheck.payload.tenantId;
    const email = tokenCheck.payload.email;
    const notes =
      typeof body?.notes === "string" && body.notes.trim().length > 0 ? body.notes.trim() : null;
    const profileId = tokenCheck.payload.driverProfileId;
    const existingRequestId = typeof body?.requestId === "string" ? body.requestId.trim() : "";
    const deferEmail = body?.deferEmail === true;
    const sendEmailOnly = body?.sendEmailOnly === true;
    const pdfBase64 = body?.pdfBase64?.toString();
    const emailSubject = body?.emailSubject?.toString();
    const emailHtml = body?.emailHtml?.toString();
    const pdfFilename = (body?.pdfFilename?.toString() || "rectification-confirmation.pdf").replace(
      /[^\w.\-]+/g,
      "_",
    );
    const corrections =
      body?.corrections && typeof body.corrections === "object" && !Array.isArray(body.corrections)
        ? (body.corrections as Record<string, unknown>)
        : {};

    if (sendEmailOnly) {
      if (!tenantId || !email || !existingRequestId) {
        return new Response(
          JSON.stringify({ error: "tenantId, email, and requestId are required to send email" }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }
      if (!pdfBase64 || pdfBase64.length < 100) {
        return new Response(
          JSON.stringify({ error: "pdfBase64 is required (generated at send time)" }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }

      const { data: requestRow, error: requestErr } = await supabase
        .from("gdpr_requests")
        .select("id, email, additional_text, tenant_id")
        .eq("id", existingRequestId)
        .eq("tenant_id", tenantId)
        .maybeSingle();
      if (requestErr || !requestRow) {
        return new Response(JSON.stringify({ error: "Request not found" }), {
          status: 404,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const fromAddress =
        (Deno.env.get("BREVO_FROM_EMAIL") ?? "").trim().replace(/^["']|["']$/g, "") ||
        "noreply@example.com";
      const subject =
        emailSubject || `Your rectification request (${requestRow.id}) — fulfilled`;
      const html =
        emailHtml ||
        `
        <p>Hello,</p>
        <p>Your <strong>rectification / correct my data</strong> request has been fulfilled.</p>
        <p><strong>Request number:</strong> ${requestRow.id}</p>
        <p>The attached PDF is marked <strong>REQUEST FULFILLED</strong> and lists the before-and-after values.</p>
      `;

      const res = await fetch("https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        headers: {
          "api-key": brevoKey,
          accept: "application/json",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          sender: { email: fromAddress },
          to: [{ email: requestRow.email || email }],
          subject,
          htmlContent: html,
          attachment: [{ name: pdfFilename, content: pdfBase64 }],
        }),
      });
      const resBody = await res.json().catch(() => ({}));
      if (!res.ok) {
        return new Response(JSON.stringify({ error: "Brevo failed", details: resBody }), {
          status: 502,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      await supabase.from("gdpr_request_events").insert({
        request_id: requestRow.id,
        event_type: "email_sent",
        action: "rectification_confirmation_email",
        from_status: "fulfilled",
        to_status: "fulfilled",
        actor_email: email,
        detail: {
          brevoMessageId: resBody?.messageId ?? null,
          to: requestRow.email || email,
          subject,
          pdfFilename,
          pdfStored: false,
        },
        recorded: true,
      });

      if (consumeToken) {
        await markTokenUsed(supabase, accessToken, tokenCheck.payload);
      }

      return new Response(
        JSON.stringify({ ok: true, requestId: requestRow.id, emailId: resBody?.messageId ?? null }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    if (!tenantId || !email || !profileId) {
      return new Response(
        JSON.stringify({ error: "tenantId, email, and profileId are required" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }
    if (!deferEmail && (!pdfBase64 || pdfBase64.length < 100)) {
      return new Response(
        JSON.stringify({ error: "pdfBase64 is required (generated at send time)" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const { data: tenant, error: tenantError } = await supabase
      .from("tenants")
      .select("id, company_name")
      .eq("id", tenantId)
      .in("status", ["active", "onboarding"])
      .maybeSingle();
    if (tenantError || !tenant) {
      return new Response(JSON.stringify({ error: "Selected company could not be found" }), {
        status: 404,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { data: current, error: currentError } = await supabase
      .from("driver_profiles")
      .select("*")
      .eq("id", profileId)
      .eq("tenant_id", tenantId)
      .maybeSingle();
    if (currentError || !current) {
      return new Response(JSON.stringify({ error: "Driver profile not found" }), {
        status: 404,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (
      current.status === "deleted" ||
      /^deleted\d+@dsp\.com$/i.test(String(current.email || "")) ||
      String(current.first_name || "").trim().toLowerCase() === "deleted user"
    ) {
      return new Response(
        JSON.stringify({ error: "This profile has been permanently deleted and cannot be rectified." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const patch: Record<string, unknown> = {};
    const changedFields: string[] = [];
    for (const key of ALLOWED_FIELDS) {
      if (!(key in corrections)) continue;
      const next = clean(corrections[key]);
      const prev = clean(current[key]);
      if (next !== prev) {
        patch[key] = next || null;
        changedFields.push(key);
      }
    }

    if (changedFields.length === 0) {
      return new Response(JSON.stringify({ error: "No profile field changes were submitted" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if ("first_name" in patch || "surname" in patch) {
      const fn = clean("first_name" in patch ? patch.first_name : current.first_name);
      const sn = clean("surname" in patch ? patch.surname : current.surname);
      patch.name = `${fn} ${sn}`.trim() || current.name;
    }
    patch.updated_at = new Date().toISOString();

    const { error: updateError } = await supabase
      .from("driver_profiles")
      .update(patch)
      .eq("id", profileId)
      .eq("tenant_id", tenantId);
    if (updateError) throw updateError;

    const nowIso = new Date().toISOString();
    const changeSummary = changedFields
      .map((field) => {
        const before = clean(current[field]) || "—";
        const after = clean(patch[field]) || "—";
        return `${field}: "${before}" → "${after}"`;
      })
      .join("; ");

    const additionalText = [
      notes ? `Requester notes: ${notes}` : null,
      `Applied corrections: ${changeSummary}`,
    ]
      .filter(Boolean)
      .join("\n");

    const { data: requestRow, error: insertError } = await supabase
      .from("gdpr_requests")
      .insert({
        user_id: current.user_id ?? null,
        tenant_id: tenantId,
        request_type: "rectification",
        additional_text: additionalText,
        email,
        email_verified: true,
        status: "fulfilled",
        fulfilled_at: nowIso,
        fulfilled_by: current.user_id ?? null,
      })
      .select("id, status")
      .single();
    if (insertError || !requestRow) throw insertError ?? new Error("Failed to create GDPR request");

    await supabase.from("gdpr_request_events").insert({
      request_id: requestRow.id,
      event_type: "status_change",
      action: "rectify_auto_apply",
      from_status: null,
      to_status: "fulfilled",
      actor_user_id: current.user_id ?? null,
      actor_email: email,
      detail: { patched: changedFields, profileId, via: "data_request_form" },
      recorded: true,
    });

    // Notify tenant admins in-app (no auth caller on this public form).
    const { data: adminRoles } = await supabase
      .from("user_roles")
      .select("user_id")
      .eq("tenant_id", tenantId)
      .eq("role", "admin");
    const adminIds = Array.from(
      new Set((adminRoles || []).map((r) => String(r.user_id)).filter(Boolean)),
    );
    if (adminIds.length > 0) {
      const senderId = current.user_id || adminIds[0];
      const notifRows = adminIds.map((adminId) => ({
        sender_id: senderId,
        recipient_id: adminId,
        title: "GDPR rectification applied",
        body: `${email} updated driver profile fields (${changedFields.join(", ")}). Request ${requestRow.id}.`,
        kind: "alert",
        meta: {
          gdpr_request_id: requestRow.id,
          profile_id: profileId,
          patched: changedFields,
        },
        tenant_id: tenantId,
      }));
      const { error: notifError } = await supabase.from("notifications").insert(notifRows);
      if (notifError) console.error("admin notification insert failed", notifError);
    }

    if (deferEmail) {
      return new Response(
        JSON.stringify({
          ok: true,
          status: "fulfilled",
          requestId: requestRow.id,
          patched: changedFields,
          companyName: tenant.company_name,
          deferredEmail: true,
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const fromAddress =
      (Deno.env.get("BREVO_FROM_EMAIL") ?? "").trim().replace(/^["']|["']$/g, "") ||
      "noreply@example.com";
    const subject =
      emailSubject || `Your rectification request (${requestRow.id}) — fulfilled`;
    const html =
      emailHtml ||
      `
      <p>Hello,</p>
      <p>Your <strong>rectification / correct my data</strong> request has been fulfilled.</p>
      <p><strong>Request number:</strong> ${requestRow.id}</p>
      <p><strong>Request details:</strong> ${notes || "None provided"}</p>
      <p>The attached PDF is marked <strong>REQUEST FULFILLED</strong> and lists the before-and-after values for each corrected field.</p>
      <p>If you did not make this request, contact your company administrator.</p>
    `;

    const res = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: {
        "api-key": brevoKey,
        accept: "application/json",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        sender: { email: fromAddress },
        to: [{ email }],
        subject,
        htmlContent: html,
        attachment: [{ name: pdfFilename, content: pdfBase64 }],
      }),
    });
    const resBody = await res.json().catch(() => ({}));
    if (!res.ok) {
      return new Response(JSON.stringify({ error: "Brevo failed", details: resBody }), {
        status: 502,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    await supabase.from("gdpr_request_events").insert({
      request_id: requestRow.id,
      event_type: "email_sent",
      action: "rectification_confirmation_email",
      from_status: "fulfilled",
      to_status: "fulfilled",
      actor_user_id: current.user_id ?? null,
      actor_email: email,
      detail: {
        brevoMessageId: resBody?.messageId ?? null,
        to: email,
        subject,
        pdfFilename,
        pdfStored: false,
        patched: changedFields,
      },
      recorded: true,
    });

    if (consumeToken) {
      await markTokenUsed(supabase, accessToken, tokenCheck.payload);
    }

    return new Response(
      JSON.stringify({
        ok: true,
        status: "fulfilled",
        requestId: requestRow.id,
        patched: changedFields,
        emailId: resBody?.messageId ?? null,
        companyName: tenant.company_name,
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Rectification failed";
    return new Response(JSON.stringify({ error: message }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
