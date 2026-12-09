import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.39.3";

export const TOKEN_TTL_MS = 30 * 60 * 1000; // 30 minutes
export const TOKEN_DOMAIN = "gdpr-access-link-v1";

export type AccessTokenPayload = {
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
    const padded =
      input.replace(/-/g, "+").replace(/_/g, "/") +
      "=".repeat((4 - (input.length % 4)) % 4);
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

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function createSignedToken(
  secret: string,
  payload: AccessTokenPayload,
): Promise<string> {
  const payloadB64 = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const sigB64 = await hmacSign(secret, payloadB64);
  return `${payloadB64}.${sigB64}`;
}

export async function verifySignedToken(
  secret: string,
  token: string,
): Promise<AccessTokenPayload | null> {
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

export async function isTokenUsed(
  supabaseAdmin: SupabaseClient,
  token: string,
): Promise<boolean> {
  const tokenHash = await sha256Hex(token);
  const { data, error } = await supabaseAdmin
    .from("gdpr_used_access_tokens")
    .select("token_hash")
    .eq("token_hash", tokenHash)
    .maybeSingle();
  if (error) {
    throw new Error(`Token state check failed: ${error.message}`);
  }
  return Boolean(data);
}

export async function markTokenUsed(
  supabaseAdmin: SupabaseClient,
  token: string,
  payload: AccessTokenPayload,
): Promise<{ alreadyUsed: boolean }> {
  const tokenHash = await sha256Hex(token);
  const { error } = await supabaseAdmin.from("gdpr_used_access_tokens").insert({
    token_hash: tokenHash,
    tenant_id: payload.tenantId,
    expires_at: new Date(payload.exp).toISOString(),
  });
  if (error) {
    if (error.code === "23505") {
      return { alreadyUsed: true };
    }
    throw new Error(`Could not record used token: ${error.message}`);
  }
  return { alreadyUsed: false };
}

export async function validateAccessToken(
  supabaseAdmin: SupabaseClient,
  secret: string,
  token: string,
  opts?: { expectedTenantId?: string },
): Promise<
  | { ok: true; payload: AccessTokenPayload }
  | { ok: false; status: number; error: string }
> {
  const trimmed = token.trim();
  if (!trimmed) {
    return { ok: false, status: 401, error: "Access link token is required." };
  }
  const payload = await verifySignedToken(secret, trimmed);
  if (!payload) {
    return {
      ok: false,
      status: 401,
      error: "This access link is invalid or has expired. Please request a new link.",
    };
  }
  if (opts?.expectedTenantId && payload.tenantId !== opts.expectedTenantId) {
    return {
      ok: false,
      status: 403,
      error: "Access link does not match the selected company.",
    };
  }
  const used = await isTokenUsed(supabaseAdmin, trimmed);
  if (used) {
    return {
      ok: false,
      status: 401,
      error: "This access link has already been used. Please request a new link.",
    };
  }
  return { ok: true, payload };
}
