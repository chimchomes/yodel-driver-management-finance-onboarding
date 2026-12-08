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

    const body = await req.json();
    const requestId = body?.requestId?.toString();
    const pdfBase64 = body?.pdfBase64?.toString();
    const emailSubject = body?.emailSubject?.toString();
    const emailHtml = body?.emailHtml?.toString();
    const pdfFilename = (body?.pdfFilename?.toString() || "lawful-basis-report.pdf").replace(
      /[^\w.\-]+/g,
      "_",
    );

    if (!requestId) {
      return new Response(JSON.stringify({ error: "requestId is required" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    if (!pdfBase64 || pdfBase64.length < 100) {
      return new Response(JSON.stringify({ error: "pdfBase64 is required (generated at send time)" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { data: row, error: rowErr } = await supabase
      .from("gdpr_requests")
      .select("id, email, request_type, status, tenant_id, additional_text, created_at")
      .eq("id", requestId)
      .maybeSingle();

    if (rowErr || !row) {
      return new Response(JSON.stringify({ error: "Request not found" }), {
        status: 404,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (row.request_type !== "lawful_basis") {
      return new Response(
        JSON.stringify({ error: "This endpoint is only for lawful_basis / transparency requests" }),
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

    const fromAddress =
      (Deno.env.get("BREVO_FROM_EMAIL") ?? "").trim().replace(/^["']|["']$/g, "") ||
      "noreply@example.com";
    const subject =
      emailSubject ||
      `Your lawful basis / transparency request (${row.id}) — fulfilled`;
    const html =
      emailHtml ||
      `
      <p>Hello,</p>
      <p>Your <strong>lawful basis / transparency</strong> data request has been fulfilled.</p>
      <p><strong>Request number:</strong> ${row.id}</p>
      <p><strong>Request details:</strong> ${row.additional_text || "None provided"}</p>
      <p>The attached PDF is marked <strong>REQUEST FULFILLED</strong> and explains the categories of personal data held, the lawful basis for each, where it came from, who it is shared with, and retention periods.</p>
      <p>If you did not make this request, contact your company administrator.</p>
    `;

    // PDF is accepted in-memory only and forwarded to Brevo — never written to Storage.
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
          {
            name: pdfFilename,
            content: pdfBase64,
          },
        ],
      }),
    });

    const resBody = await res.json().catch(() => ({}));
    if (!res.ok) {
      return new Response(JSON.stringify({ error: "Brevo failed", details: resBody }), {
        status: 502,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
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

    // Activity / phase log: who sent it and when (existing gdpr_request_events table).
    await supabase.from("gdpr_request_events").insert([
      {
        request_id: requestId,
        event_type: "email_sent",
        action: "lawful_basis_report_email",
        from_status: prevStatus,
        to_status: "fulfilled",
        actor_user_id: userRes.user.id,
        actor_email: userRes.user.email ?? null,
        detail: {
          brevoMessageId: resBody?.messageId ?? null,
          to: row.email,
          subject,
          pdfFilename,
          pdfStored: false,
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
        detail: { via: "lawful_basis_report_email", fulfilled_at: nowIso },
        recorded: true,
      },
    ]);

    return new Response(
      JSON.stringify({
        ok: true,
        status: "fulfilled",
        emailId: resBody?.messageId ?? null,
        to: row.email,
        fulfilled_at: nowIso,
        fulfilled_by: userRes.user.id,
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Lawful basis report send failed";
    return new Response(JSON.stringify({ error: message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
