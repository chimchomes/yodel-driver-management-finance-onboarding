import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import type { SupabaseClient } from "@supabase/supabase-js";

export type PortabilityField = {
  field: string;
  value: string;
};

export type PortabilityDocument = {
  category: string;
  filename: string;
  source: string;
};

export type PortabilityMessage = {
  sentAt: string;
  title: string;
  body: string;
};

export type PortabilityPackage = {
  schemaVersion: "1.0";
  gdprRight: "Article 20 - Right to Data Portability";
  requestId: string;
  requesterEmail: string;
  companyName: string;
  subjectName: string | null;
  generatedAt: string;
  scopeNote: string;
  profileFields: PortabilityField[];
  uploadedDocuments: PortabilityDocument[];
  onboardingResponses: Array<PortabilityField[]>;
  authoredMessages: PortabilityMessage[];
};

const DRIVER_USER_PROVIDED_FIELDS: Array<[string, string]> = [
  ["first_name", "First name"],
  ["surname", "Surname"],
  ["email", "Email"],
  ["contact_phone", "Contact phone"],
  ["address_line_1", "Address line 1"],
  ["address_line_2", "Address line 2"],
  ["address_line_3", "Address line 3"],
  ["postcode", "Postcode"],
  ["emergency_contact_name", "Emergency contact name"],
  ["emergency_contact_phone", "Emergency contact phone"],
  ["license_number", "Driving licence number"],
  ["license_expiry", "Driving licence expiry"],
  ["national_insurance", "National Insurance number"],
  ["passport_number", "Passport number"],
  ["passport_expiry", "Passport expiry"],
  ["dvla_code", "DVLA check code"],
  ["driver_availability", "Availability"],
];

const ONBOARDING_USER_PROVIDED_FIELDS: Array<[string, string]> = [
  ["first_name", "First name"],
  ["surname", "Surname"],
  ["full_name", "Full name"],
  ["email", "Email"],
  ["contact_phone", "Contact phone"],
  ["address_line_1", "Address line 1"],
  ["address_line_2", "Address line 2"],
  ["address_line_3", "Address line 3"],
  ["post_code", "Postcode"],
  ["emergency_contact_name", "Emergency contact name"],
  ["emergency_contact_phone", "Emergency contact phone"],
  ["drivers_license_number", "Driving licence number"],
  ["license_expiry_date", "Driving licence expiry"],
  ["national_insurance_number", "National Insurance number"],
  ["passport_number", "Passport number"],
  ["passport_expiry_date", "Passport expiry"],
  ["dvla_code", "DVLA check code"],
  ["vehicle_ownership_type", "Vehicle ownership"],
  ["vehicle_make", "Vehicle make"],
  ["vehicle_model", "Vehicle model"],
  ["vehicle_registration", "Vehicle registration"],
  ["driver_availability", "Availability"],
  ["submitted_at", "Submitted at"],
];

function cleanText(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return null;
}

function filenameFromPath(raw: string): string {
  const withoutQuery = raw.split("?")[0];
  const parts = withoutQuery.split("/").filter(Boolean);
  return parts[parts.length - 1] || withoutQuery;
}

function fmt(iso: string) {
  try {
    return new Date(iso).toLocaleString(undefined, {
      year: "numeric",
      month: "short",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

/**
 * Gather ONLY data personally provided by the driver (GDPR Article 20 portability scope).
 * Strictly read-only: performs zero database writes and excludes system alerts, payslips,
 * invoices, analytics, derived fields, and internal admin notes.
 */
export async function buildPortabilityPackage(
  supabase: SupabaseClient,
  opts: {
    requestId: string;
    requesterEmail: string;
    subjectUserId: string | null;
    tenantId: string;
    companyName: string;
  },
): Promise<PortabilityPackage> {
  let driverProfile: Record<string, unknown> | null = null;
  if (opts.subjectUserId) {
    const { data } = await supabase
      .from("driver_profiles")
      .select("*")
      .eq("user_id", opts.subjectUserId)
      .eq("tenant_id", opts.tenantId)
      .maybeSingle();
    driverProfile = (data as Record<string, unknown>) || null;
  }
  if (!driverProfile && opts.requesterEmail) {
    const { data } = await supabase
      .from("driver_profiles")
      .select("*")
      .eq("tenant_id", opts.tenantId)
      .ilike("email", opts.requesterEmail)
      .limit(1)
      .maybeSingle();
    driverProfile = (data as Record<string, unknown>) || null;
  }

  const resolvedUserId =
    opts.subjectUserId || (driverProfile?.user_id ? String(driverProfile.user_id) : null);

  const subjectName = driverProfile
    ? String(
        driverProfile.name ||
          [driverProfile.first_name, driverProfile.surname].filter(Boolean).join(" ") ||
          "",
      ).trim() || null
    : null;

  // 1. Driver profile fields personally provided by the driver
  const profileFields: PortabilityField[] = [];
  if (driverProfile) {
    for (const [col, label] of DRIVER_USER_PROVIDED_FIELDS) {
      const val = cleanText(driverProfile[col]);
      if (val !== null) {
        profileFields.push({ field: label, value: val });
      }
    }
  }

  // 2. Uploaded documents metadata (deduplicated)
  const docSeen = new Set<string>();
  const uploadedDocuments: PortabilityDocument[] = [];
  const addDoc = (category: string, raw: unknown, source: string) => {
    const str = cleanText(raw);
    if (!str) return;
    const filename = filenameFromPath(str);
    const key = `${category}:${filename}`;
    if (docSeen.has(key)) return;
    docSeen.add(key);
    uploadedDocuments.push({ category, filename, source });
  };

  if (driverProfile) {
    addDoc("Driving licence", driverProfile.license_picture, "Driver profile");
    addDoc("Passport", driverProfile.passport_upload, "Driver profile");
    addDoc("Profile photo", driverProfile.photo_upload, "Driver profile");
  }

  // 3. Onboarding form responses submitted by the driver
  const onboardingResponses: Array<PortabilityField[]> = [];
  if (resolvedUserId) {
    const { data: sessions } = await supabase
      .from("onboarding_sessions")
      .select("*")
      .eq("user_id", resolvedUserId)
      .order("created_at", { ascending: true });

    for (const row of (sessions as Record<string, unknown>[]) || []) {
      const pairs: PortabilityField[] = [];
      for (const [col, label] of ONBOARDING_USER_PROVIDED_FIELDS) {
        const val = cleanText(row[col]);
        if (val !== null) {
          pairs.push({ field: label, value: val });
        }
      }
      if (pairs.length > 0) {
        onboardingResponses.push(pairs);
      }
      addDoc("Driving licence", row.license_document_url, "Onboarding form");
      addDoc("Driving licence", row.license_picture, "Onboarding form");
      addDoc("Proof of address", row.proof_of_address_url, "Onboarding form");
      addDoc("Right to work", row.right_to_work_url, "Onboarding form");
      addDoc("Passport", row.passport_upload, "Onboarding form");
      addDoc("Profile photo", row.photo_upload, "Onboarding form");
    }
  }

  // 4. Driver-authored messages only (exclude system/alert/auto-generated notifications)
  const authoredMessages: PortabilityMessage[] = [];
  if (resolvedUserId) {
    const { data: msgs } = await supabase
      .from("notifications")
      .select("title, body, kind, meta, created_at")
      .eq("sender_id", resolvedUserId)
      .eq("kind", "message")
      .order("created_at", { ascending: true });

    for (const m of (msgs as Record<string, unknown>[]) || []) {
      const meta = (m.meta as Record<string, unknown> | null) || null;
      if (meta && (meta.gdpr_request_id || meta.auto_generated || meta.system)) {
        continue;
      }
      const title = cleanText(m.title) || "Message";
      const body = cleanText(m.body) || "";
      if (!body && title === "Message") continue;
      authoredMessages.push({
        sentAt: String(m.created_at || ""),
        title,
        body,
      });
    }
  }

  return {
    schemaVersion: "1.0",
    gdprRight: "Article 20 - Right to Data Portability",
    requestId: opts.requestId,
    requesterEmail: opts.requesterEmail,
    companyName: opts.companyName,
    subjectName,
    generatedAt: new Date().toISOString(),
    scopeNote:
      "Contains only personal data directly provided by the driver (profile fields, uploaded document metadata, onboarding form responses, and driver-authored messages). Excludes system/auto-generated alerts, payslips, invoices, analytics, derived data, and internal admin notes.",
    profileFields,
    uploadedDocuments,
    onboardingResponses,
    authoredMessages,
  };
}

/** Build a clean, machine-readable JSON string suitable for transferring to another controller. */
export function buildPortabilityJsonString(pkg: PortabilityPackage): string {
  const structured = {
    schemaVersion: pkg.schemaVersion,
    gdprRight: pkg.gdprRight,
    requestId: pkg.requestId,
    companyName: pkg.companyName,
    requesterEmail: pkg.requesterEmail,
    generatedAt: pkg.generatedAt,
    scopeNote: pkg.scopeNote,
    driverProfile: Object.fromEntries(pkg.profileFields.map((p) => [p.field, p.value])),
    uploadedDocuments: pkg.uploadedDocuments,
    onboardingFormResponses: pkg.onboardingResponses.map((form) =>
      Object.fromEntries(form.map((p) => [p.field, p.value])),
    ),
    driverAuthoredMessages: pkg.authoredMessages,
  };
  return JSON.stringify(structured, null, 2);
}

/** Encode the portability JSON as UTF-8 base64 (no data: prefix) for email attachment. */
export function buildPortabilityJsonBase64(pkg: PortabilityPackage): string {
  const json = buildPortabilityJsonString(pkg);
  const bytes = new TextEncoder().encode(json);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

/** Build the structured portability PDF in memory only (never written to storage). Returns base64. */
export function buildPortabilityReportPdfBase64(pkg: PortabilityPackage): string {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });

  doc.setFillColor(34, 197, 94);
  doc.rect(0, 0, 210, 18, "F");
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(14);
  doc.text("REQUEST FULFILLED", 105, 12, { align: "center" });

  doc.setTextColor(20, 20, 20);
  doc.setFontSize(16);
  doc.text("Data Portability Export (GDPR Article 20)", 14, 30);
  doc.setFontSize(9.5);
  doc.text(pkg.scopeNote, 14, 37, { maxWidth: 180 });

  autoTable(doc, {
    startY: 50,
    head: [["Summary Field", "Value"]],
    body: [
      ["Status", "Request fulfilled"],
      ["Request number", pkg.requestId],
      ["Request type", "Data portability"],
      ["Company", pkg.companyName],
      ["Requester email", pkg.requesterEmail],
      ["Generated at", fmt(pkg.generatedAt)],
      ["Formats provided", "Structured PDF + machine-readable JSON"],
    ],
    styles: { fontSize: 9, cellPadding: 2 },
    headStyles: { fillColor: [30, 58, 95] },
    columnStyles: { 0: { cellWidth: 48 }, 1: { cellWidth: 132 } },
  });

  let y =
    (doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 110;

  const ensureSpace = (minY = 240) => {
    if (y > minY) {
      doc.addPage();
      y = 20;
    }
  };

  // 1. Driver profile fields
  ensureSpace();
  doc.setFontSize(12);
  doc.setTextColor(20, 20, 20);
  doc.text("1. Driver profile (user-provided fields)", 14, y + 10);
  autoTable(doc, {
    startY: y + 14,
    head: [["Field", "Value"]],
    body:
      pkg.profileFields.length > 0
        ? pkg.profileFields.map((p) => [p.field, p.value])
        : [["—", "No user-provided profile fields found"]],
    styles: { fontSize: 8.5, cellPadding: 1.8, overflow: "linebreak" },
    headStyles: { fillColor: [30, 58, 95] },
    columnStyles: { 0: { cellWidth: 55 }, 1: { cellWidth: 125 } },
  });
  y = (doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 35;

  // 2. Uploaded documents
  ensureSpace();
  doc.setFontSize(12);
  doc.text("2. Uploaded documents", 14, y + 10);
  autoTable(doc, {
    startY: y + 14,
    head: [["Category", "Filename", "Source"]],
    body:
      pkg.uploadedDocuments.length > 0
        ? pkg.uploadedDocuments.map((d) => [d.category, d.filename, d.source])
        : [["—", "No uploaded documents on record", "—"]],
    styles: { fontSize: 8.5, cellPadding: 1.8, overflow: "linebreak" },
    headStyles: { fillColor: [30, 58, 95] },
    columnStyles: { 0: { cellWidth: 45 }, 1: { cellWidth: 95 }, 2: { cellWidth: 40 } },
  });
  y = (doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 35;

  // 3. Onboarding form responses
  ensureSpace();
  doc.setFontSize(12);
  doc.text("3. Onboarding form responses", 14, y + 10);
  const onboardingBody: string[][] =
    pkg.onboardingResponses.length > 0
      ? pkg.onboardingResponses.flatMap((form, idx) =>
          form.map((p) => [`Submission #${idx + 1}`, p.field, p.value]),
        )
      : [["—", "—", "No onboarding form responses on record"]];
  autoTable(doc, {
    startY: y + 14,
    head: [["Submission", "Field", "Value"]],
    body: onboardingBody,
    styles: { fontSize: 8, cellPadding: 1.6, overflow: "linebreak" },
    headStyles: { fillColor: [30, 58, 95] },
    columnStyles: { 0: { cellWidth: 30 }, 1: { cellWidth: 50 }, 2: { cellWidth: 100 } },
  });
  y = (doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 35;

  // 4. Driver-authored messages
  ensureSpace();
  doc.setFontSize(12);
  doc.text("4. Messages authored by the driver", 14, y + 10);
  autoTable(doc, {
    startY: y + 14,
    head: [["Sent", "Title", "Message"]],
    body:
      pkg.authoredMessages.length > 0
        ? pkg.authoredMessages.map((m) => [fmt(m.sentAt), m.title, m.body])
        : [["—", "—", "No driver-authored messages on record"]],
    styles: { fontSize: 8, cellPadding: 1.6, overflow: "linebreak" },
    headStyles: { fillColor: [30, 58, 95] },
    columnStyles: { 0: { cellWidth: 35 }, 1: { cellWidth: 40 }, 2: { cellWidth: 105 } },
  });
  y = (doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 35;

  ensureSpace(265);
  doc.setFontSize(8);
  doc.setTextColor(80, 80, 80);
  doc.text(
    "Generated at send time only and not stored in the app. A machine-readable JSON file containing the exact same user-provided data is attached alongside this PDF for transfer to another data controller.",
    14,
    Math.min(y + 8, 280),
    { maxWidth: 180 },
  );

  const dataUri = doc.output("datauristring") as string;
  return dataUri.split(",")[1] || "";
}
