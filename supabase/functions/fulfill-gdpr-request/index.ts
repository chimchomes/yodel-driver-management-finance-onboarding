import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.3";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

/** Mirrors scripts/gdpr-data-toolkit.config.json for edge runtime. */
const TOOLKIT = {
  tables: [
    { name: "onboarding_sessions", userIdColumn: "user_id", export: true, delete: true },
    { name: "payslips", userIdColumn: "driver_id", resolveDriverIdFrom: true, export: true, delete: true },
    { name: "incidents", userIdColumn: "driver_id", resolveDriverIdFrom: true, export: true, delete: true },
    { name: "internal_expenses", userIdColumn: "created_by", export: true, delete: true },
    { name: "notifications", userIdColumn: "recipient_id", export: true, delete: true },
    { name: "activity_logs", userIdColumn: "user_id", export: true, delete: true },
    { name: "driver_profiles", userIdColumn: "user_id", export: true, delete: true },
    { name: "staff_profiles", userIdColumn: "user_id", export: true, delete: true },
    { name: "user_roles", userIdColumn: "user_id", export: true, delete: true },
  ],
  buckets: [
    { name: "driver-documents", pathPrefixes: ["{userId}/", "{driverProfileId}/"] },
    { name: "delivery-files", pathPrefixes: ["{userId}/"] },
  ],
};

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const url = Deno.env.get("SUPABASE_URL") ?? Deno.env.get("PROJECT_URL") ?? "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? Deno.env.get("SERVICE_ROLE_KEY") ?? "";
    if (!url || !serviceKey) {
      return new Response(JSON.stringify({ error: "Missing SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY" }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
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
    const action = body?.action?.toString() as "export" | "erase" | "mark_fulfilled" | "mark_rejected" | undefined;
    const profilePatch = body?.profilePatch as Record<string, unknown> | undefined;

    if (!requestId || !action) {
      return new Response(JSON.stringify({ error: "requestId and action are required" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { data: row, error: rowErr } = await supabase
      .from("gdpr_requests")
      .select("*")
      .eq("id", requestId)
      .maybeSingle();

    if (rowErr || !row) {
      return new Response(JSON.stringify({ error: "Request not found" }), {
        status: 404,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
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

    const subjectUserId = row.user_id as string | null;
    if (!subjectUserId && (action === "export" || action === "erase" || action === "rectify")) {
      return new Response(JSON.stringify({ error: "Request has no linked user_id" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const actorEmail = userRes.user.email ?? null;
    const logEvent = async (opts: {
      event_type: string;
      action: string;
      from_status?: string | null;
      to_status?: string | null;
      detail?: Record<string, unknown>;
    }) => {
      const { error: logErr } = await supabase.from("gdpr_request_events").insert({
        request_id: requestId,
        event_type: opts.event_type,
        action: opts.action,
        from_status: opts.from_status ?? null,
        to_status: opts.to_status ?? null,
        actor_user_id: userRes.user.id,
        actor_email: actorEmail,
        detail: opts.detail ?? null,
        recorded: true,
      });
      if (logErr) console.error("gdpr_request_events insert failed", logErr);
    };

    const { data: driverProfile } = subjectUserId
      ? await supabase.from("driver_profiles").select("id").eq("user_id", subjectUserId).maybeSingle()
      : { data: null };
    const driverProfileId = driverProfile?.id ?? null;

    if (action === "export") {
      const payload: Record<string, unknown> = {
        requestId: row.id,
        request_type: row.request_type,
        email: row.email,
        userId: subjectUserId,
        exportedAt: new Date().toISOString(),
        tables: {},
      };

      for (const table of TOOLKIT.tables) {
        if (!table.export) continue;
        let value: string | null = subjectUserId;
        if (table.resolveDriverIdFrom) {
          if (!driverProfileId) continue;
          value = driverProfileId;
        }
        const { data, error } = await supabase
          .from(table.name)
          .select("*")
          .eq(table.userIdColumn, value as string);
        (payload.tables as Record<string, unknown>)[`${table.name}:${table.userIdColumn}`] = error
          ? { error: error.message }
          : data;
      }

      const prev = row.status as string;
      await supabase
        .from("gdpr_requests")
        .update({ status: "in_progress" })
        .eq("id", requestId);

      await logEvent({
        event_type: "export",
        action: "export",
        from_status: prev,
        to_status: "in_progress",
        detail: { exportGenerated: true },
      });

      return new Response(JSON.stringify({ ok: true, export: payload }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (action === "erase") {
      if (row.request_type !== "erasure") {
        return new Response(JSON.stringify({ error: "Erase only allowed for erasure requests" }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const report: { deleted: string[]; errors: string[]; storage: unknown[] } = {
        deleted: [],
        errors: [],
        storage: [],
      };

      for (const bucket of TOOLKIT.buckets) {
        const prefixes = bucket.pathPrefixes
          .map((p) =>
            p.replace("{userId}", subjectUserId as string).replace("{driverProfileId}", driverProfileId || ""),
          )
          .filter((p) => !p.endsWith("/"));
        // list folder then remove
        for (const prefix of bucket.pathPrefixes.map((p) =>
          p.replace("{userId}", subjectUserId as string).replace("{driverProfileId}", driverProfileId || "x"),
        )) {
          if (prefix.includes("x/") && !driverProfileId) continue;
          const folder = prefix.replace(/\/$/, "");
          const { data: objs } = await supabase.storage.from(bucket.name).list(folder, { limit: 1000 });
          const paths = (objs || []).map((o) => `${folder}/${o.name}`);
          if (paths.length) {
            const { error } = await supabase.storage.from(bucket.name).remove(paths);
            report.storage.push({ bucket: bucket.name, paths, error: error?.message ?? null });
          }
        }
        void prefixes;
      }

      for (const table of TOOLKIT.tables) {
        if (!table.delete) continue;
        let value: string | null = subjectUserId;
        if (table.resolveDriverIdFrom) {
          if (!driverProfileId) continue;
          value = driverProfileId;
        }
        const { error } = await supabase.from(table.name).delete().eq(table.userIdColumn, value as string);
        if (error) report.errors.push(`${table.name}: ${error.message}`);
        else report.deleted.push(table.name);
      }

      const { error: authErr } = await supabase.auth.admin.deleteUser(subjectUserId as string);
      if (authErr) report.errors.push(`auth.users: ${authErr.message}`);
      else report.deleted.push("auth.users");

      const prevErase = row.status as string;
      await supabase
        .from("gdpr_requests")
        .update({
          status: "fulfilled",
          fulfilled_at: new Date().toISOString(),
          fulfilled_by: userRes.user.id,
        })
        .eq("id", requestId);

      await logEvent({
        event_type: "erase",
        action: "erase",
        from_status: prevErase,
        to_status: "fulfilled",
        detail: { report },
      });

      return new Response(JSON.stringify({ ok: true, report }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (action === "mark_fulfilled" || action === "mark_rejected") {
      const status = action === "mark_fulfilled" ? "fulfilled" : "rejected";
      const prevClose = row.status as string;
      const { error } = await supabase
        .from("gdpr_requests")
        .update({
          status,
          fulfilled_at: new Date().toISOString(),
          fulfilled_by: userRes.user.id,
        })
        .eq("id", requestId);
      if (error) throw error;

      await logEvent({
        event_type: "status_change",
        action: action === "mark_fulfilled" ? "mark_fulfilled" : "mark_rejected",
        from_status: prevClose,
        to_status: status,
      });

      // Best-effort completion email (email function also logs email_sent)
      try {
        await fetch(`${url}/functions/v1/send-gdpr-completion-email`, {
          method: "POST",
          headers: {
            Authorization: authHeader,
            apikey: Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("ANON_KEY") || "",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ requestId }),
        });
      } catch {
        // Admin can retry email separately
      }

      return new Response(JSON.stringify({ ok: true, status }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (action === "rectify" && profilePatch && subjectUserId) {
      const allowed = [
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
      ];
      const patch: Record<string, unknown> = {};
      for (const key of allowed) {
        if (key in profilePatch) patch[key] = profilePatch[key];
      }
      if (Object.keys(patch).length === 0) {
        return new Response(JSON.stringify({ error: "No allowed fields in profilePatch" }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      if (patch.first_name || patch.surname) {
        const fn = String(patch.first_name ?? "");
        const sn = String(patch.surname ?? "");
        if (fn || sn) patch.name = `${fn} ${sn}`.trim();
      }

      const { error } = await supabase.from("driver_profiles").update(patch).eq("user_id", subjectUserId);
      if (error) throw error;

      const prevRectify = row.status as string;
      await supabase.from("gdpr_requests").update({ status: "in_progress" }).eq("id", requestId);

      await logEvent({
        event_type: "rectify",
        action: "rectify",
        from_status: prevRectify,
        to_status: "in_progress",
        detail: { patched: Object.keys(patch) },
      });

      return new Response(JSON.stringify({ ok: true, patched: Object.keys(patch) }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    return new Response(JSON.stringify({ error: "Unknown action" }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Fulfill failed";
    return new Response(JSON.stringify({ error: message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
