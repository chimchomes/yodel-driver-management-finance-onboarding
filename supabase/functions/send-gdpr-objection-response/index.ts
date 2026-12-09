import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.3";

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

    const authHeader = req.headers.get("Authorization") || "";
    const token = authHeader.replace(/^Bearer\s+/i, "");
    if (!token) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { data: userRes, error: userErr } = await supabase.auth.getUser(token);
    if (userErr || !userRes?.user) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const body = await req.json().catch(() => ({}));
    const requestId = body?.requestId?.toString();
    const pdfBase64 = body?.pdfBase64?.toString();
    const jsonBase64 = body?.jsonBase64?.toString();
    const emailSubject = body?.emailSubject?.toString().trim();
    const emailHtml = body?.emailHtml?.toString().trim();
    const pdfFilename = (
      body?.pdfFilename?.toString() || `objection-response-${(requestId || "report").slice(0, 8)}.pdf`
    ).replace(/[^\w.\-]+/g, "_");
    const jsonFilename = (
      body?.jsonFilename?.toString() || `objection-response-${(requestId || "report").slice(0, 8)}.json`
    ).replace(/[^\w.\-]+/g, "_");

    if (!requestId) {
      return new Response(JSON.stringify({ error: "requestId is required" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (!pdfBase64 || pdfBase64.length < 100 || !jsonBase64 || jsonBase64.length < 10) {
      return new Response(
        JSON.stringify({ error: "Both pdfBase64 and jsonBase64 are required (generated at send time)" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const { data: row, error: rowErr } = await supabase
      .from("gdpr_requests")
      .select("id, email, request_type, status, tenant_id")
      .eq("id", requestId)
      .maybeSingle();

    if (rowErr || !row) {
      return new Response(JSON.stringify({ error: "Request not found" }), {
        status: 404,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (row.request_type !== "objection") {
      return new Response(
        JSON.stringify({ error: "This endpoint is only for objection to processing requests" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const { data: roleRows } = await supabase
      .from("user_roles")
      .select("role, tenant_id")
      .eq("user_id", userRes.user.id)
      .eq("role", "admin")
      .eq("tenant_id", row.tenant_id);

    if (!roleRows?.length) {
      return new Response(JSON.stringify({ error: "Forbidden: tenant admin only" }), {
        status: 403,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { data: tenantRow } = await supabase
      .from("tenants")
      .select("company_name")
      .eq("id", row.tenant_id)
      .maybeSingle();
    const companyName = tenantRow?.company_name || "our company";

    const fromAddress =
      (Deno.env.get("BREVO_FROM_EMAIL") ?? "").trim().replace(/^["']|["']$/g, "") ||
      "noreply@example.com";
    const subject =
      emailSubject || `Your Objection to Processing request (${row.id}) — fulfilled`;
    const html =
      emailHtml ||
      `
      <p>Hello,</p>
      <p>We formally acknowledge your Objection to Processing request under Article 21 of the UK GDPR (Request ID: ${row.id}).</p>
      <p>We confirm that ${companyName} does not use your personal data for profiling, automated decision-making, or direct marketing. Your personal data is stored solely for payroll and administrative purposes with access restricted to authorized staff through row-level security policies.</p>
      <p>Attached are a structured PDF report and a machine-readable JSON file summarizing this confirmation and the user-provided data held on record. No changes have been made to your underlying records.</p>
      <p>If you would like your personal data removed entirely, you can submit an Erasure (Delete Request) at any time through the Data Request page.</p>
      <p>Kind regards,<br/>${companyName}</p>
    `;

    // Strictly read-only on user/driver data: only gdpr_requests status & gdpr_request_events are written after send.
    const res = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: {
        "api-key": brevoKey,
        accept: "application/json",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        sender: { email: fromAddress },
        to: [{ email: row.email }],
        subject,
        htmlContent: html,
        attachment: [
          { name: pdfFilename, content: pdfBase64 },
          { name: jsonFilename, content: jsonBase64 },
        ],
      }),
    });

    const resBody = await res.json().catch(() => ({}));
    if (!res.ok) {
      return new Response(
        JSON.stringify({ error: "Brevo email send failed", details: resBody }),
        { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const prevStatus = row.status as string;
    const nowIso = new Date().toISOString();

    const { error: updateErr } = await supabase
      .from("gdpr_requests")
      .update({
        status: "fulfilled",
        fulfilled_at: nowIso,
        fulfilled_by: userRes.user.id,
      })
      .eq("id", requestId);

    if (updateErr) throw updateErr;

    await supabase.from("gdpr_request_events").insert([
      {
        request_id: requestId,
        event_type: "email_sent",
        action: "objection_response_email",
        from_status: prevStatus,
        to_status: "fulfilled",
        actor_user_id: userRes.user.id,
        actor_email: userRes.user.email ?? null,
        detail: {
          brevoMessageId: resBody?.messageId ?? null,
          to: row.email,
          subject,
          pdfFilename,
          jsonFilename,
          recordsModified: false,
          profilingPerformed: false,
          automatedDecisionMakingPerformed: false,
        },
        recorded: true,
      },
      {
        request_id: requestId,
        event_type: "status_change",
        action: "mark_fulfilled",
        from_status: prevStatus,
        to_status: "fulfilled",
        actor_user_id: userRes.user.id,
        actor_email: userRes.user.email ?? null,
        detail: { via: "send_gdpr_objection_response", fulfilled_at: nowIso },
        recorded: true,
      },
    ]);

    return new Response(
      JSON.stringify({
        ok: true,
        status: "fulfilled",
        emailId: resBody?.messageId ?? null,
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Failed to send objection response";
    return new Response(JSON.stringify({ error: message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
