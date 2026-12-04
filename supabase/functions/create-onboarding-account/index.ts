import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.3";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function generatePlaceholderPassword(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const body = await req.json().catch(() => ({} as any));

    // Primary expected payload from UI
    const email: string | undefined = body?.email?.toString().trim();
    const fullName: string | undefined = body?.fullName?.toString().trim();
    const firstName: string | undefined = body?.firstName?.toString().trim();
    const surname: string | undefined = body?.surname?.toString().trim();
    const providedPassword: string | undefined = body?.password?.toString();

    // Backward-compat fallback (older callers provided role/password)
    const role: string | undefined = body?.role?.toString().trim();

    const url = Deno.env.get("SUPABASE_URL") ?? Deno.env.get("PROJECT_URL") ?? "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? Deno.env.get("SERVICE_ROLE_KEY") ?? "";
    if (!url || !serviceKey) {
      return new Response(
        JSON.stringify({ error: "Missing SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY" }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 500 }
      );
    }

    const supabaseAdmin = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });

    // If email provided (new UI flow)
    if (email) {
      if (!providedPassword || providedPassword.length < 8) {
        return new Response(
          JSON.stringify({ error: "Password must be at least 8 characters" }),
          { headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 400 }
        );
      }

      const placeholderPassword = generatePlaceholderPassword();
      const { data: created, error: createErr } = await supabaseAdmin.auth.admin.createUser({
        email,
        password: placeholderPassword,
        email_confirm: false,
        user_metadata: {
          full_name: fullName ?? null,
          first_name: firstName ?? null,
          surname: surname ?? null,
          requires_password_change: false,
        },
      });
      if (createErr || !created?.user) {
        const msg = String(createErr?.message || "");
        if (msg.toLowerCase().includes("already") || createErr?.status === 422) {
          return new Response(
            JSON.stringify({ exists: true, email }),
            { headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 200 }
          );
        }
        throw createErr ?? new Error("Failed to create user");
      }

      // Assign onboarding role (idempotent in DB if constrained)
      const { error: roleErr } = await supabaseAdmin
        .from("user_roles")
        .insert({ user_id: created.user.id, role: "onboarding" });
      if (roleErr) {
        // log but don't fail account creation
        console.error("role insert error", roleErr);
      }

      return new Response(
        JSON.stringify({ exists: false, userId: created.user.id, email, fullName: fullName ?? null }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 200 }
      );
    }

    // Legacy role/password flow (kept for compatibility with older tools)
    if (!role || !providedPassword) {
      return new Response(
        JSON.stringify({ error: "Email and fullName are required" }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 400 }
      );
    }

    if (providedPassword.length < 8) {
      return new Response(
        JSON.stringify({ error: "Password must be at least 8 characters" }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 400 }
      );
    }

    // Generate a role-based test email if only role/password provided
    const { data: existingUsers } = await supabaseAdmin.auth.admin.listUsers({ page: 1, perPage: 200 });
    const usersWithRole = existingUsers?.users.filter((u) =>
      u.email?.startsWith(`${role}`) && u.email?.endsWith("@test.com")
    ) || [];

    let nextNumber = 1;
    if (usersWithRole.length > 0) {
      const numbers = usersWithRole
        .map((u) => {
          const match = u.email?.match(new RegExp(`${role}(\\d+)@test\\.com`));
          return match ? parseInt(match[1]) : 0;
        })
        .filter((n) => !isNaN(n));
      if (numbers.length > 0) nextNumber = Math.max(...numbers) + 1;
    }

    const generatedFullName = `${role}${nextNumber}`;
    const generatedEmail = `${role}${nextNumber}@test.com`;

    const emailExists = existingUsers?.users.some((u) => u.email === generatedEmail);
    if (emailExists) {
      return new Response(
        JSON.stringify({ error: "Generated email already exists, please try again" }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 400 }
      );
    }

    const { data: newUser, error: createError } = await supabaseAdmin.auth.admin.createUser({
      email: generatedEmail,
      password: providedPassword,
      email_confirm: true,
      user_metadata: { full_name: generatedFullName },
    });
    if (createError || !newUser?.user) throw createError ?? new Error("Failed to create user");

    const { error: roleError } = await supabaseAdmin
      .from("user_roles")
      .insert({ user_id: newUser.user.id, role });
    if (roleError) throw roleError;

    return new Response(
      JSON.stringify({ message: "Account created successfully", userId: newUser.user.id, email: generatedEmail, fullName: generatedFullName }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 200 }
    );
  } catch (error) {
    console.error("create-onboarding-account error", error);
    return new Response(
      JSON.stringify({ error: error instanceof Error ? error.message : "Unknown error" }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 400 }
    );
  }
});
