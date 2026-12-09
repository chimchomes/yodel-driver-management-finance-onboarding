import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.3";
import {
  TOKEN_TTL_MS,
  createSignedToken,
  validateAccessToken,
} from "../_shared/gdprAccessToken.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// Basic per-instance sliding-window rate limit: max 3 link requests per (tenantId, email) per 15 min
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const RATE_LIMIT_MAX_REQUESTS = 3;
const rateLimitBuckets = new Map<string, number[]>();

function isRateLimited(key: string): boolean {
  const now = Date.now();
  const prev = (rateLimitBuckets.get(key) || []).filter(
    (ts) => now - ts < RATE_LIMIT_WINDOW_MS,
  );
  if (prev.length >= RATE_LIMIT_MAX_REQUESTS) {
    rateLimitBuckets.set(key, prev);
    return true;
  }
  prev.push(now);
  rateLimitBuckets.set(key, prev);
  return false;
}

function isDeletedProfile(profile: Record<string, unknown>): boolean {
  return (
    profile.status === "deleted" ||
    /^deleted\d+@dsp\.com$/i.test(String(profile.email || "")) ||
    String(profile.first_name || "").trim().toLowerCase() === "deleted user"
  );
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeLikePattern(str: string): string {
  return str.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

function resolveAllowedOrigin(rawOrigin: string): string {
  const siteUrlRaw = (Deno.env.get("SITE_URL") ?? "").trim().replace(/\/+$/, "");
  let siteOrigin = "";
  if (siteUrlRaw) {
    try {
      const parsedSite = new URL(siteUrlRaw);
      if (parsedSite.protocol === "http:" || parsedSite.protocol === "https:") {
        siteOrigin = parsedSite.origin;
      }
    } catch {
      // ignore invalid SITE_URL
    }
  }

  let requestedOrigin = "";
  if (rawOrigin) {
    try {
      const parsedReq = new URL(rawOrigin);
      if (parsedReq.protocol === "http:" || parsedReq.protocol === "https:") {
        requestedOrigin = parsedReq.origin;
      }
    } catch {
      // ignore invalid origin
    }
  }

  // If SITE_URL is configured, allowlist strictly against SITE_URL (defaulting to SITE_URL on mismatch)
  if (siteOrigin) {
    return requestedOrigin === siteOrigin ? requestedOrigin : siteOrigin;
  }

  return requestedOrigin;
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
      return new Response(
        JSON.stringify({ error: "Server configuration is missing SUPABASE_URL or service key." }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const supabaseAdmin = createClient(url, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const body = await req.json().catch(() => ({}));
    const mode =
      body?.mode === "verify"
        ? "verify"
        : body?.mode === "purge_expired"
          ? "purge_expired"
          : "request";

    // --- PURGE EXPIRED MODE: tenant admin deletes expired used access tokens (> 30 min past expiry) ---
    if (mode === "purge_expired") {
      const authHeader = req.headers.get("Authorization") || "";
      const jwt = authHeader.replace(/^Bearer\s+/i, "");
      if (!jwt) {
        return new Response(JSON.stringify({ error: "Unauthorized" }), {
          status: 401,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const { data: userRes, error: userErr } = await supabaseAdmin.auth.getUser(jwt);
      if (userErr || !userRes?.user) {
        return new Response(JSON.stringify({ error: "Unauthorized" }), {
          status: 401,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const tenantId = typeof body?.tenantId === "string" ? body.tenantId.trim() : "";
      if (!tenantId) {
        return new Response(JSON.stringify({ error: "tenantId is required" }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const { data: roleRows } = await supabaseAdmin
        .from("user_roles")
        .select("role, tenant_id")
        .eq("user_id", userRes.user.id)
        .eq("role", "admin")
        .eq("tenant_id", tenantId);

      if (!roleRows?.length) {
        return new Response(JSON.stringify({ error: "Forbidden: tenant admin only" }), {
          status: 403,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const cutoffIso = new Date(Date.now() - 30 * 60 * 1000).toISOString();
      const { error: deleteErr, count } = await supabaseAdmin
        .from("gdpr_used_access_tokens")
        .delete({ count: "exact" })
        .eq("tenant_id", tenantId)
        .lt("expires_at", cutoffIso);

      if (deleteErr) throw deleteErr;

      return new Response(
        JSON.stringify({ ok: true, deletedCount: count ?? 0 }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    // --- VERIFY MODE: validate signed link token & check gdpr_used_access_tokens ---
    if (mode === "verify") {
      const token = typeof body?.token === "string" ? body.token.trim() : "";
      const check = await validateAccessToken(supabaseAdmin, serviceKey, token);
      if (!check.ok) {
        return new Response(
          JSON.stringify({ ok: false, error: check.error }),
          { status: check.status, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }

      const payload = check.payload;

      // Confirm driver_profiles record still exists and is not permanently deleted
      const { data: profile } = await supabaseAdmin
        .from("driver_profiles")
        .select("*")
        .eq("id", payload.driverProfileId)
        .eq("tenant_id", payload.tenantId)
        .maybeSingle();

      if (
        !profile ||
        isDeletedProfile(profile as Record<string, unknown>) ||
        String(profile.email || "").trim().toLowerCase() !== payload.email
      ) {
        return new Response(
          JSON.stringify({
            ok: false,
            error: "This access link is no longer valid for the email on file.",
          }),
          { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }

      return new Response(
        JSON.stringify({
          ok: true,
          tenantId: payload.tenantId,
          companyName: payload.companyName,
          email: payload.email,
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    // --- REQUEST MODE: check driver_profiles (NOT auth.users), send Brevo link only on match ---
    const tenantId = typeof body?.tenantId === "string" ? body.tenantId.trim() : "";
    const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
    const rawOrigin = typeof body?.origin === "string" ? body.origin.trim() : "";

    if (!tenantId || !email) {
      return new Response(
        JSON.stringify({ error: "Company and email are required." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    if (isRateLimited(`${tenantId}:${email}`)) {
      return new Response(
        JSON.stringify({
          error: "Too many link requests for this email. Please wait a few minutes and try again.",
        }),
        { status: 429, headers: { ...corsHeaders, "Content-Type": "application/json" } },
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
        JSON.stringify({ error: "Selected company could not be found." }),
        { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    // Check driver_profiles ONLY (NOT auth.users, since drivers may have changed their email)
    const { data: profile, error: profileError } = await supabaseAdmin
      .from("driver_profiles")
      .select("*")
      .eq("tenant_id", tenantId)
      .ilike("email", escapeLikePattern(email))
      .limit(1)
      .maybeSingle();

    if (profileError) throw profileError;

    if (
      !profile ||
      isDeletedProfile(profile as Record<string, unknown>) ||
      String(profile.email || "").trim().toLowerCase() !== email
    ) {
      return new Response(
        JSON.stringify({
          ok: true,
          found: false,
          message: "We don't have this email on file for the selected company.",
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const brevoKey = (Deno.env.get("BREVO_API_KEY") ?? "").trim().replace(/^["']|["']$/g, "");
    if (!brevoKey) {
      return new Response(
        JSON.stringify({ error: "Missing BREVO_API_KEY edge function secret." }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const safeOrigin = resolveAllowedOrigin(rawOrigin);
    if (!safeOrigin) {
      return new Response(
        JSON.stringify({ error: "Could not determine application URL for the access link." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const token = await createSignedToken(serviceKey, {
      v: 1,
      tenantId: tenant.id,
      companyName: tenant.company_name,
      email,
      driverProfileId: String(profile.id),
      exp: Date.now() + TOKEN_TTL_MS,
    });

    const formLink = `${safeOrigin}/data-request/form?token=${encodeURIComponent(token)}`;
    const fromAddress =
      (Deno.env.get("BREVO_FROM_EMAIL") ?? "").trim().replace(/^["']|["']$/g, "") ||
      "noreply@example.com";

    const safeCompany = escapeHtml(String(tenant.company_name || ""));
    const subject = `Your secure Data Request link — ${tenant.company_name}`;
    const html = `
      <p>Hello,</p>
      <p>You requested access to the GDPR Data Request form for <strong>${safeCompany}</strong>.</p>
      <p>Use the secure link below to open the form (valid for 30 minutes):</p>
      <p><a href="${formLink}">${formLink}</a></p>
      <p>If you did not request this link, you can safely ignore this email.</p>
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
      }),
    });

    const resBody = await res.json().catch(() => ({}));
    if (!res.ok) {
      return new Response(
        JSON.stringify({ error: "Could not send access link email.", details: resBody }),
        { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    return new Response(
      JSON.stringify({
        ok: true,
        found: true,
        emailId: resBody?.messageId ?? null,
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Could not process request";
    return new Response(JSON.stringify({ error: message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
