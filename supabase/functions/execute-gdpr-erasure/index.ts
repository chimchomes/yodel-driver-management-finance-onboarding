import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.39.3";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

type PlanItem = {
  target: string;
  count: number;
  detail: string;
};

type StorageFileRef = {
  bucket: string;
  path: string;
};

// Standard format-valid placeholders (every letter -> A, every digit -> 0) so all Postgres
// CHECK constraints on driver_profiles (postcode, NI, passport, UK driving licence, DVLA) pass.
const DELETED_FIRST_NAME = "deleted user";
const DELETED_SURNAME = "deleted user";
const DELETED_FULL_NAME = "deleted user deleted user";
const DELETED_ADDRESS_LINE_1 = "00 AAAAAAAA AAAAAA";
const DELETED_POSTCODE = "AA0 0AA";
const DELETED_NI_NUMBER = "AA000000A";
const DELETED_PASSPORT_NUMBER = "000000000";
const DELETED_LICENSE_NUMBER = "AAAAA000000AAAAA";
const DELETED_DVLA_CODE = "AAAA0000";

async function getNextDeletedEmail(supabase: SupabaseClient): Promise<string> {
  const { data } = await supabase
    .from("driver_profiles")
    .select("email")
    .ilike("email", "deleted%@dsp.com");

  let maxN = 0;
  for (const r of data || []) {
    const email = typeof r.email === "string" ? r.email.trim() : "";
    const match = /^deleted(\d+)@dsp\.com$/i.exec(email);
    if (match) {
      const n = Number.parseInt(match[1], 10);
      if (Number.isFinite(n) && n > maxN) maxN = n;
    }
  }
  return `deleted${maxN + 1}@dsp.com`;
}

function normalizeStoragePath(raw: unknown, bucket: string): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // Strip full Supabase storage URL if stored as a URL instead of a relative path.
  const marker = `/storage/v1/object/`;
  const idx = trimmed.indexOf(marker);
  if (idx !== -1) {
    const rest = trimmed.slice(idx + marker.length);
    const parts = rest.split("/");
    // rest is e.g. public/<bucket>/path... or sign/<bucket>/path...
    const bucketIdx = parts.indexOf(bucket);
    if (bucketIdx !== -1 && bucketIdx + 1 < parts.length) {
      return parts.slice(bucketIdx + 1).join("/").split("?")[0];
    }
  }
  return trimmed.replace(/^\/+/, "");
}

async function discoverStorageFiles(
  supabase: SupabaseClient,
  opts: {
    subjectUserId: string | null;
    driverProfile: Record<string, unknown> | null;
    onboardingRows: Record<string, unknown>[];
  },
): Promise<StorageFileRef[]> {
  const seen = new Set<string>();
  const files: StorageFileRef[] = [];
  const add = (bucket: string, path: string | null) => {
    if (!path) return;
    const key = `${bucket}:${path}`;
    if (seen.has(key)) return;
    seen.add(key);
    files.push({ bucket, path });
  };

  // 1. Direct path columns on driver_profiles
  if (opts.driverProfile) {
    for (const col of ["license_picture", "passport_upload", "photo_upload"]) {
      add("driver-documents", normalizeStoragePath(opts.driverProfile[col], "driver-documents"));
    }
  }

  // 2. Direct path columns on onboarding_sessions
  for (const row of opts.onboardingRows) {
    for (const col of [
      "license_document_url",
      "proof_of_address_url",
      "right_to_work_url",
      "license_picture",
      "passport_upload",
      "photo_upload",
    ]) {
      add("driver-documents", normalizeStoragePath(row[col], "driver-documents"));
    }
  }

  // 3. Bucket folder listings
  const folderSpecs: Array<{ bucket: string; folder: string }> = [];
  if (opts.subjectUserId) {
    folderSpecs.push({ bucket: "driver-documents", folder: opts.subjectUserId });
    folderSpecs.push({ bucket: "delivery-files", folder: opts.subjectUserId });
  }
  const driverProfileId = opts.driverProfile?.id ? String(opts.driverProfile.id) : null;
  if (driverProfileId) {
    folderSpecs.push({ bucket: "driver-documents", folder: driverProfileId });
  }

  for (const spec of folderSpecs) {
    const { data: objs } = await supabase.storage.from(spec.bucket).list(spec.folder, { limit: 1000 });
    for (const obj of objs || []) {
      if (obj.name && obj.id) {
        add(spec.bucket, `${spec.folder}/${obj.name}`);
      }
    }
  }

  return files;
}

async function countRows(
  supabase: SupabaseClient,
  table: string,
  column: string,
  value: string | null,
): Promise<number> {
  if (!value) return 0;
  const { count } = await supabase
    .from(table)
    .select("id", { count: "exact", head: true })
    .eq(column, value);
  return count || 0;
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
    const mode = (body?.mode?.toString() || "preflight") as "preflight" | "execute";

    if (!requestId) {
      return new Response(JSON.stringify({ error: "requestId is required" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { data: row, error: rowErr } = await supabase
      .from("gdpr_requests")
      .select("id, user_id, email, request_type, status, tenant_id, additional_text, created_at")
      .eq("id", requestId)
      .maybeSingle();

    if (rowErr || !row) {
      return new Response(JSON.stringify({ error: "Request not found" }), {
        status: 404,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (row.request_type !== "erasure") {
      return new Response(
        JSON.stringify({ error: "This endpoint is only for erasure requests" }),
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
      .select("id, company_name")
      .eq("id", row.tenant_id)
      .maybeSingle();
    const companyName = tenantRow?.company_name || String(row.tenant_id);

    // Resolve driver profile by user_id first, then by tenant_id + email.
    let driverProfile: Record<string, unknown> | null = null;
    if (row.user_id) {
      const { data: dp } = await supabase
        .from("driver_profiles")
        .select("*")
        .eq("user_id", row.user_id)
        .eq("tenant_id", row.tenant_id)
        .maybeSingle();
      driverProfile = (dp as Record<string, unknown>) || null;
    }
    if (!driverProfile && row.email) {
      const { data: dp } = await supabase
        .from("driver_profiles")
        .select("*")
        .eq("tenant_id", row.tenant_id)
        .ilike("email", row.email)
        .limit(1)
        .maybeSingle();
      driverProfile = (dp as Record<string, unknown>) || null;
    }

    const subjectUserId: string | null =
      (row.user_id as string | null) ??
      (driverProfile?.user_id ? String(driverProfile.user_id) : null);
    const driverProfileId: string | null = driverProfile?.id ? String(driverProfile.id) : null;
    const operatorId: string | null = driverProfile?.operator_id
      ? String(driverProfile.operator_id)
      : null;

    let subjectName: string | null = driverProfile
      ? String(
          driverProfile.name ||
            [driverProfile.first_name, driverProfile.surname].filter(Boolean).join(" ") ||
            "",
        ).trim() || null
      : null;

    const { data: staffProfile } = subjectUserId
      ? await supabase
          .from("staff_profiles")
          .select("*")
          .eq("user_id", subjectUserId)
          .eq("tenant_id", row.tenant_id)
          .maybeSingle()
      : { data: null };

    if (!subjectName && staffProfile) {
      subjectName =
        String(
          staffProfile.full_name ||
            [staffProfile.first_name, staffProfile.surname].filter(Boolean).join(" ") ||
            "",
        ).trim() || null;
    }

    const { data: subjectRoles } = subjectUserId
      ? await supabase
          .from("user_roles")
          .select("id, role")
          .eq("user_id", subjectUserId)
          .eq("tenant_id", row.tenant_id)
      : { data: [] };

    const hasInactiveRole = (subjectRoles || []).some((r) => String(r.role) === "inactive");
    const isActive = driverProfile
      ? driverProfile.status !== "inactive" && driverProfile.active !== false && !hasInactiveRole
      : !hasInactiveRole;
    const track: "active" | "inactive" = isActive ? "active" : "inactive";

    const { data: onboardingRows } = subjectUserId
      ? await supabase.from("onboarding_sessions").select("*").eq("user_id", subjectUserId)
      : { data: [] };

    const [
      payslipsCount,
      incidentsCount,
      expensesCount,
      invoicesCount,
      notifRecipientCount,
      notifSenderCount,
      activityCount,
      trainingCount,
    ] = await Promise.all([
      countRows(supabase, "payslips", "driver_id", driverProfileId),
      countRows(supabase, "incidents", "driver_id", driverProfileId),
      countRows(supabase, "internal_expenses", "created_by", subjectUserId),
      countRows(supabase, "invoices", "uploaded_by", subjectUserId),
      countRows(supabase, "notifications", "recipient_id", subjectUserId),
      countRows(supabase, "notifications", "sender_id", subjectUserId),
      countRows(supabase, "activity_logs", "user_id", subjectUserId),
      countRows(supabase, "driver_training_progress", "driver_id", driverProfileId),
    ]);

    let authUserExists = false;
    if (subjectUserId) {
      const { data: authUser } = await supabase.auth.admin.getUserById(subjectUserId);
      authUserExists = Boolean(authUser?.user);
    }

    const storageFiles = await discoverStorageFiles(supabase, {
      subjectUserId,
      driverProfile,
      onboardingRows: (onboardingRows as Record<string, unknown>[]) || [],
    });

    const isAlreadyDeleted = Boolean(
      driverProfile &&
        (driverProfile.status === "deleted" ||
          /^deleted\d+@dsp\.com$/i.test(String(driverProfile.email || ""))),
    );
    if (isAlreadyDeleted) {
      return new Response(
        JSON.stringify({
          error: "This driver profile is already marked 'deleted' (terminal) and cannot be erased again.",
        }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const previewAnonymizedEmail = await getNextDeletedEmail(supabase);
    const willAnonymize: PlanItem[] = [];
    const willDelete: PlanItem[] = [];
    const willRetain: PlanItem[] = [];

    if (driverProfileId) {
      willAnonymize.push({
        target: "driver_profiles",
        count: 1,
        detail: `Set status to "deleted" (terminal, active=false), name to "${DELETED_FULL_NAME}", email to ${previewAnonymizedEmail}, scrub address/NI/passport/licence to standard placeholders, preserve operator_id (${operatorId || "none"}), and unlink auth user_id`,
      });
    }

    if (activityCount > 0) {
      willAnonymize.push({
        target: "activity_logs",
        count: activityCount,
        detail: `Strip email, IP, user agent, and details; tag with erasure request ${requestId}`,
      });
    }

    if (staffProfile) {
      willDelete.push({
        target: "staff_profiles",
        count: 1,
        detail: "Delete staff profile and contact info",
      });
    }

    if ((onboardingRows || []).length > 0) {
      willDelete.push({
        target: "onboarding_sessions",
        count: (onboardingRows || []).length,
        detail: "Delete onboarding sessions and uploaded form data",
      });
    }

    const totalNotifs = notifRecipientCount + notifSenderCount;
    if (totalNotifs > 0) {
      willDelete.push({
        target: "notifications",
        count: totalNotifs,
        detail: "Delete in-app messages and notification preferences",
      });
    }

    if ((subjectRoles || []).length > 0) {
      willDelete.push({
        target: "user_roles",
        count: (subjectRoles || []).length,
        detail: "Remove role assignments",
      });
    }

    if (trainingCount > 0) {
      willDelete.push({
        target: "driver_training_progress",
        count: trainingCount,
        detail: "Delete training progress records",
      });
    }

    if (payslipsCount > 0) {
      willRetain.push({
        target: "payslips",
        count: payslipsCount,
        detail: "Retained under 6-year UK tax retention (linked only to anonymized driver stub + operator_id)",
      });
    }
    if (expensesCount > 0) {
      willRetain.push({
        target: "internal_expenses",
        count: expensesCount,
        detail: "Retained under 6-year UK tax retention (created_by unlinked to null)",
      });
    }
    if (invoicesCount > 0) {
      willRetain.push({
        target: "invoices",
        count: invoicesCount,
        detail: "Retained under 6-year UK tax retention (uploaded_by unlinked to null)",
      });
    }
    if (incidentsCount > 0) {
      willRetain.push({
        target: "incidents",
        count: incidentsCount,
        detail: "Retained as operational safety records (linked only to anonymized driver stub)",
      });
    }

    const preflight = {
      requestId,
      requesterEmail: row.email,
      companyName,
      track,
      subjectName,
      subjectUserId,
      driverProfileId,
      operatorId,
      anonymizedEmail: previewAnonymizedEmail,
      authWillDelete: authUserExists,
      willAnonymize,
      willDelete,
      willRetain,
      storageFiles,
    };

    if (mode === "preflight") {
      return new Response(JSON.stringify({ ok: true, preflight }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // --- EXECUTE MODE ---
    if (row.status === "fulfilled") {
      return new Response(
        JSON.stringify({
          ok: true,
          status: "fulfilled",
          alreadyFulfilled: true,
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const brevoKey = (Deno.env.get("BREVO_API_KEY") ?? "").trim().replace(/^["']|["']$/g, "");
    if (!brevoKey) {
      return new Response(
        JSON.stringify({ error: "Missing BREVO_API_KEY edge function secret" }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const pdfBase64 = body?.pdfBase64?.toString();
    const emailSubject = body?.emailSubject?.toString();
    const emailHtml = body?.emailHtml?.toString();
    const pdfFilename = (
      body?.pdfFilename?.toString() || `erasure-confirmation-${requestId.slice(0, 8)}.pdf`
    ).replace(/[^\w.\-]+/g, "_");

    if (!pdfBase64 || pdfBase64.length < 100) {
      return new Response(
        JSON.stringify({ error: "pdfBase64 is required (generated at send time)" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const nowIso = new Date().toISOString();
    const prevStatus = row.status as string;

    // 1. Send confirmation email via Brevo FIRST — if Brevo fails, nothing has been deleted yet and admin can safely retry.
    const fromAddress =
      (Deno.env.get("BREVO_FROM_EMAIL") ?? "").trim().replace(/^["']|["']$/g, "") ||
      "noreply@example.com";
    const subject =
      emailSubject || `Your erasure (delete my data) request (${row.id}) — fulfilled`;
    const html =
      emailHtml ||
      `
      <p>Hello,</p>
      <p>Your <strong>Erasure (Delete Request)</strong> has been completed.</p>
      <p><strong>Request number:</strong> ${row.id}</p>
      <p>Your personal data has been permanently anonymized or deleted, personal files have been removed from storage, and your authentication account has been hard-deleted. This action is irreversible; returning to the platform requires full re-onboarding.</p>
      <p>Financial records (payslips, invoices, expenses) are retained in anonymized form for 6-year UK tax compliance. System backups roll off under our 90-day retention policy.</p>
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
        to: [{ email: row.email }],
        subject,
        htmlContent: html,
        attachment: [{ name: pdfFilename, content: pdfBase64 }],
      }),
    });

    const resBody = await res.json().catch(() => ({}));
    if (!res.ok) {
      return new Response(
        JSON.stringify({
          error: "Brevo confirmation email failed; no data was deleted. You can safely retry.",
          details: resBody,
        }),
        { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    // 2. Mark gdpr_requests as fulfilled and log email_sent + status_change BEFORE irreversible data removal.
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
        action: "erasure_confirmation_email",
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
        detail: { via: "execute_gdpr_erasure", fulfilled_at: nowIso },
        recorded: true,
      },
    ]);

    let anonymizedEmail = await getNextDeletedEmail(supabase);
    const errors: string[] = [];

    // 3. Anonymize personal data in place on every deleted driver profile
    // (preserving only operator_id and 6-year financial records)
    if (driverProfileId) {
      let updated = false;
      let includeStatusColumn = true;
      for (let attempt = 0; attempt < 5; attempt++) {
        if (attempt > 0) {
          anonymizedEmail = await getNextDeletedEmail(supabase);
        }
        const updatePayload: Record<string, unknown> = {
          name: DELETED_FULL_NAME,
          first_name: DELETED_FIRST_NAME,
          surname: DELETED_SURNAME,
          email: anonymizedEmail,
          active: false,
          user_id: null,
          contact_phone: null,
          address_line_1: DELETED_ADDRESS_LINE_1,
          address_line_2: null,
          address_line_3: null,
          postcode: DELETED_POSTCODE,
          emergency_contact_name: null,
          emergency_contact_phone: null,
          license_number: DELETED_LICENSE_NUMBER,
          license_expiry: null,
          national_insurance: DELETED_NI_NUMBER,
          passport_number: DELETED_PASSPORT_NUMBER,
          passport_expiry: null,
          dvla_code: DELETED_DVLA_CODE,
          driver_availability: null,
          license_picture: null,
          passport_upload: null,
          photo_upload: null,
          updated_at: nowIso,
        };
        if (includeStatusColumn) {
          updatePayload.status = "deleted";
        }
        const { error: dpErr } = await supabase
          .from("driver_profiles")
          .update(updatePayload)
          .eq("id", driverProfileId)
          .eq("tenant_id", row.tenant_id);
        if (!dpErr) {
          updated = true;
          break;
        }
        if (includeStatusColumn && (dpErr.code === "42703" || dpErr.message.includes("status"))) {
          includeStatusColumn = false;
          continue;
        }
        // Retry if another concurrent deletion grabbed the same deletedN@dsp.com
        if (dpErr.code === "23505" && dpErr.message.includes("email")) {
          continue;
        }
        errors.push(`driver_profiles anonymize: ${dpErr.message}`);
        break;
      }
      if (!updated && errors.length === 0) {
        errors.push("driver_profiles anonymize: could not allocate unique deletedN@dsp.com email");
      }
    }

    if (subjectUserId) {
      // Anonymize activity logs
      if (activityCount > 0) {
        const { error: actErr } = await supabase
          .from("activity_logs")
          .update({
            user_email: anonymizedEmail,
            ip_address: null,
            user_agent: null,
            action_details: { anonymized: true, erasure_request_id: requestId },
            user_id: null,
          })
          .eq("user_id", subjectUserId);
        if (actErr) errors.push(`activity_logs anonymize: ${actErr.message}`);
      }

      // Unlink nullable auth.users foreign keys on retained financial/operational tables before auth delete
      const unlinkSpecs: Array<{ table: string; column: string }> = [
        { table: "internal_expenses", column: "created_by" },
        { table: "invoices", column: "uploaded_by" },
        { table: "payslips", column: "generated_by" },
        { table: "incidents", column: "reviewed_by" },
        { table: "onboarding_sessions", column: "reviewed_by" },
        { table: "driver_profiles", column: "onboarded_by" },
        { table: "tenants", column: "created_by" },
        { table: "tour_rates", column: "created_by" },
      ];
      for (const u of unlinkSpecs) {
        await supabase.from(u.table).update({ [u.column]: null }).eq(u.column, subjectUserId);
      }

      // Delete personal sessions, messages, roles, staff profile
      for (const del of [
        { table: "onboarding_sessions", column: "user_id" },
        { table: "notifications", column: "recipient_id" },
        { table: "notifications", column: "sender_id" },
        { table: "staff_profiles", column: "user_id" },
        { table: "user_roles", column: "user_id" },
      ]) {
        const { error: delErr } = await supabase.from(del.table).delete().eq(del.column, subjectUserId);
        if (delErr) errors.push(`${del.table} delete: ${delErr.message}`);
      }
    }

    if (driverProfileId && trainingCount > 0) {
      const { error: trErr } = await supabase
        .from("driver_training_progress")
        .delete()
        .eq("driver_id", driverProfileId);
      if (trErr) errors.push(`driver_training_progress delete: ${trErr.message}`);
    }

    // 2. Delete personal files from storage buckets — log EACH file deletion against the request ID
    const storageResults: Array<{ bucket: string; path: string; error: string | null }> = [];
    for (const file of storageFiles) {
      const { error: remErr } = await supabase.storage.from(file.bucket).remove([file.path]);
      const errMsg = remErr?.message ?? null;
      if (errMsg) errors.push(`storage ${file.bucket}/${file.path}: ${errMsg}`);
      storageResults.push({ bucket: file.bucket, path: file.path, error: errMsg });

      await supabase.from("gdpr_request_events").insert({
        request_id: requestId,
        event_type: "erase",
        action: "storage_file_deleted",
        from_status: row.status,
        to_status: "fulfilled",
        actor_user_id: userRes.user.id,
        actor_email: userRes.user.email ?? null,
        detail: {
          bucket: file.bucket,
          path: file.path,
          removed: !errMsg,
          error: errMsg,
        },
        recorded: true,
      });
    }

    // 3. Hard-delete Auth as the final data-removal step (binary, irreversible)
    let authHardDeleted = false;
    if (subjectUserId && authUserExists) {
      const { error: authDelErr } = await supabase.auth.admin.deleteUser(subjectUserId);
      if (authDelErr) {
        errors.push(`auth.users delete: ${authDelErr.message}`);
      } else {
        authHardDeleted = true;
      }
    }

    // 6. Write audit entry linking the erased user to this erasure request
    await supabase.from("gdpr_request_events").insert({
      request_id: requestId,
      event_type: "erase",
      action: "erasure_audit_link",
      from_status: prevStatus,
      to_status: "fulfilled",
      actor_user_id: userRes.user.id,
      actor_email: userRes.user.email ?? null,
      detail: {
        subject_user_id: subjectUserId,
        driver_profile_id: driverProfileId,
        operator_id: operatorId,
        track,
        new_status: "deleted",
        anonymized_label: DELETED_FULL_NAME,
        anonymized_email: anonymizedEmail,
        original_requester_email: row.email,
        anonymized: willAnonymize,
        deleted: willDelete,
        retained: willRetain,
        storage_files_deleted: storageResults.length,
        auth_hard_deleted: authHardDeleted,
        errors,
      },
      recorded: true,
    });

    return new Response(
      JSON.stringify({
        ok: true,
        status: "fulfilled",
        track,
        anonymizedEmail,
        authHardDeleted,
        storageFilesDeleted: storageResults.length,
        emailId: resBody?.messageId ?? null,
        errors,
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Erasure failed";
    return new Response(JSON.stringify({ error: message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
