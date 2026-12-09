import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.3";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const TOKEN_TTL_MS = 30 * 60 * 1000; // 30 minutes
const TOKEN_DOMAIN = "gdpr-access-link-v1";

type AccessTokenPayload = {
  v: 1;
  tenantId: string;
  companyName: string;
  email: string;
  driverProfileId: string;
  exp: number;
};

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(input: string): Uint8Array | null {
  try {
    const padded = input.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (input.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

async function hmacSign(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(`${TOKEN_DOMAIN}:${secret}`),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return toBase64Url(new Uint8Array(sig));
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function createSignedToken(secret: string, payload: AccessTokenPayload): Promise<string> {
  const payloadB64 = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const sigB64 = await hmacSign(secret, payloadB64);
  return `${payloadB64}.${sigB64}`;
}

async function verifySignedToken(secret: string, token: string): Promise<AccessTokenPayload | null> {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  const expectedSig = await hmacSign(secret, payloadB64);
  if (!constantTimeEqual(sigB64, expectedSig)) return null;

  const raw = fromBase64Url(payloadB64);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(raw)) as AccessTokenPayload;
    if (
      parsed?.v !== 1 ||
      typeof parsed.tenantId !== "string" ||
      typeof parsed.email !== "string" ||
      typeof parsed.driverProfileId !== "string" ||
      typeof parsed.exp !== "number"
    ) {
      return null;
    }
    if (Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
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
    const mode = body?.mode === "verify" ? "verify" : "request";

    // --- VERIFY MODE: validate signed link token before showing /data-request/form ---
    if (mode === "verify") {
      const token = typeof body?.token === "string" ? body.token.trim() : "";
      if (!token) {
        return new Response(
          JSON.stringify({ ok: false, error: "Access link token is required." }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }

      const payload = await verifySignedToken(serviceKey, token);
      if (!payload) {
        return new Response(
          JSON.stringify({
            ok: false,
            error: "This access link is invalid or has expired. Please request a new link.",
          }),
          { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }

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

    let safeOrigin = "";
    try {
      const parsed = new URL(rawOrigin);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        safeOrigin = parsed.origin;
      }
    } catch {
      // fall through
    }
    if (!safeOrigin) {
      const siteUrl = (Deno.env.get("SITE_URL") ?? "").trim();
      safeOrigin = siteUrl.replace(/\/+$/, "");
    }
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
