import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import type { SupabaseClient } from "@supabase/supabase-js";

export type AccessPackageSection = {
  title: string;
  schemaTable: string;
  rowCount: number;
  /** Flattened field/value pairs for preview and PDF (actual personal data). */
  records: Array<Array<{ field: string; value: string }>>;
};

export type AccessPackage = {
  requestId: string;
  requestType: string;
  requesterEmail: string;
  additionalText: string | null;
  subjectUserId: string | null;
  subjectName: string | null;
  companyName: string;
  generatedAt: string;
  sections: AccessPackageSection[];
};

const SENSITIVE_SKIP = new Set(["password", "encrypted_password", "password_hash"]);

function textValue(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "string") return value.trim() || "—";
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function recordToPairs(row: Record<string, unknown>): Array<{ field: string; value: string }> {
  return Object.keys(row)
    .sort()
    .filter((key) => !SENSITIVE_SKIP.has(key.toLowerCase()))
    .map((field) => ({ field, value: textValue(row[field]) }));
}

async function fetchRows(
  supabase: SupabaseClient,
  table: string,
  column: string,
  value: string,
): Promise<Record<string, unknown>[]> {
  const { data, error } = await supabase.from(table).select("*").eq(column, value);
  if (error) {
    return [{ _error: error.message }];
  }
  return (data as Record<string, unknown>[]) || [];
}

/**
 * Load the subject's personal data rows for an access / copy-of-my-data request.
 * Separate from the lawful-basis transparency report (metadata only).
 */
export async function buildAccessPackage(
  supabase: SupabaseClient,
  opts: {
    requestId: string;
    requestType: string;
    requesterEmail: string;
    additionalText: string | null;
    subjectUserId: string | null;
    companyName: string;
  },
): Promise<AccessPackage> {
  const subjectUserId = opts.subjectUserId;
  let subjectName: string | null = null;
  let driverProfileId: string | null = null;
  const sections: AccessPackageSection[] = [];

  if (!subjectUserId) {
    return {
      requestId: opts.requestId,
      requestType: opts.requestType,
      requesterEmail: opts.requesterEmail,
      additionalText: opts.additionalText,
      subjectUserId: null,
      subjectName: null,
      companyName: opts.companyName,
      generatedAt: new Date().toISOString(),
      sections: [
        {
          title: "No linked user account",
          schemaTable: "—",
          rowCount: 0,
          records: [
            [
              {
                field: "note",
                value:
                  "This request has no user_id, so personal data rows could not be loaded. Link the subject or fulfill manually.",
              },
            ],
          ],
        },
      ],
    };
  }

  const { data: dp } = await supabase
    .from("driver_profiles")
    .select("*")
    .eq("user_id", subjectUserId)
    .maybeSingle();

  if (dp) {
    driverProfileId = (dp.id as string) || null;
    subjectName =
      (dp.name as string) ||
      [dp.first_name, dp.surname].filter(Boolean).join(" ") ||
      null;
    sections.push({
      title: "Driver profile",
      schemaTable: "driver_profiles",
      rowCount: 1,
      records: [recordToPairs(dp as Record<string, unknown>)],
    });
  }

  const { data: sp } = await supabase
    .from("staff_profiles")
    .select("*")
    .eq("user_id", subjectUserId)
    .maybeSingle();
  if (sp) {
    if (!subjectName) {
      subjectName =
        (sp.full_name as string) ||
        [sp.first_name, sp.surname].filter(Boolean).join(" ") ||
        null;
    }
    sections.push({
      title: "Staff profile",
      schemaTable: "staff_profiles",
      rowCount: 1,
      records: [recordToPairs(sp as Record<string, unknown>)],
    });
  }

  const tableSpecs: Array<{
    title: string;
    table: string;
    column: string;
    value: string | null;
  }> = [
    { title: "Onboarding sessions", table: "onboarding_sessions", column: "user_id", value: subjectUserId },
    { title: "Roles", table: "user_roles", column: "user_id", value: subjectUserId },
    { title: "Notifications (as recipient)", table: "notifications", column: "recipient_id", value: subjectUserId },
    { title: "Activity logs", table: "activity_logs", column: "user_id", value: subjectUserId },
    { title: "Internal expenses created", table: "internal_expenses", column: "created_by", value: subjectUserId },
    { title: "GDPR requests", table: "gdpr_requests", column: "user_id", value: subjectUserId },
    {
      title: "Payslips",
      table: "payslips",
      column: "driver_id",
      value: driverProfileId,
    },
    {
      title: "Incidents",
      table: "incidents",
      column: "driver_id",
      value: driverProfileId,
    },
  ];

  for (const spec of tableSpecs) {
    if (!spec.value) {
      sections.push({
        title: spec.title,
        schemaTable: spec.table,
        rowCount: 0,
        records: [[{ field: "note", value: `Skipped — no ${spec.column} value available` }]],
      });
      continue;
    }
    const rows = await fetchRows(supabase, spec.table, spec.column, spec.value);
    if (rows.length === 1 && "_error" in rows[0]) {
      sections.push({
        title: spec.title,
        schemaTable: spec.table,
        rowCount: 0,
        records: [[{ field: "error", value: String(rows[0]._error) }]],
      });
      continue;
    }
    sections.push({
      title: spec.title,
      schemaTable: spec.table,
      rowCount: rows.length,
      records: rows.length ? rows.map(recordToPairs) : [[{ field: "note", value: "None held" }]],
    });
  }

  sections.unshift({
    title: "Account identifiers",
    schemaTable: "auth.users (via gdpr_requests.user_id)",
    rowCount: 1,
    records: [
      [
        { field: "user_id", value: subjectUserId },
        { field: "requester_email", value: opts.requesterEmail },
      ],
    ],
  });

  return {
    requestId: opts.requestId,
    requestType: opts.requestType,
    requesterEmail: opts.requesterEmail,
    additionalText: opts.additionalText,
    subjectUserId,
    subjectName,
    companyName: opts.companyName,
    generatedAt: new Date().toISOString(),
    sections,
  };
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

/** Build the access PDF in memory only (never written to storage). Returns base64 (no data: prefix). */
export function buildAccessPackagePdfBase64(pkg: AccessPackage): string {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });

  doc.setFillColor(34, 197, 94);
  doc.rect(0, 0, 210, 18, "F");
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(14);
  doc.text("REQUEST FULFILLED", 105, 12, { align: "center" });

  doc.setTextColor(20, 20, 20);
  doc.setFontSize(16);
  doc.text("Access / copy of my data", 14, 30);
  doc.setFontSize(10);
  doc.text(
    "This package is a copy of the personal data held for you in the system, organised by data store.",
    14,
    38,
    { maxWidth: 180 },
  );

  autoTable(doc, {
    startY: 48,
    head: [["Field", "Value"]],
    body: [
      ["Status", "Request fulfilled"],
      ["Request number", pkg.requestId],
      ["Request type", "Access / copy of my data"],
      ["Requester email", pkg.requesterEmail],
      ["Subject name", pkg.subjectName || "—"],
      ["Subject user id", pkg.subjectUserId || "—"],
      ["Company", pkg.companyName],
      ["Request details", pkg.additionalText || "—"],
      ["Generated at", fmt(pkg.generatedAt)],
    ],
    styles: { fontSize: 9, cellPadding: 2 },
    headStyles: { fillColor: [30, 58, 95] },
    columnStyles: { 0: { cellWidth: 45 }, 1: { cellWidth: 135 } },
  });

  let y =
    (doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 100;

  for (const section of pkg.sections) {
    if (y > 250) {
      doc.addPage();
      y = 20;
    }
    doc.setFontSize(12);
    doc.setTextColor(20, 20, 20);
    doc.text(`${section.title} (${section.schemaTable}) — ${section.rowCount} row(s)`, 14, y + 10);
    y += 14;

    section.records.forEach((pairs, index) => {
      if (y > 250) {
        doc.addPage();
        y = 20;
      }
      const body =
        section.records.length > 1
          ? [["Record", String(index + 1)], ...pairs.map((p) => [p.field, p.value])]
          : pairs.map((p) => [p.field, p.value]);

      autoTable(doc, {
        startY: y,
        head: [["Field", "Value"]],
        body,
        styles: { fontSize: 7, cellPadding: 1.2, overflow: "linebreak" },
        headStyles: { fillColor: [30, 58, 95] },
        columnStyles: { 0: { cellWidth: 50 }, 1: { cellWidth: 130 } },
      });
      y =
        (doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 40;
      y += 6;
    });
  }

  if (y > 270) {
    doc.addPage();
    y = 20;
  }
  doc.setFontSize(8);
  doc.setTextColor(80, 80, 80);
  doc.text(
    "Generated at send time only. This PDF is not stored in the app. Password fields are excluded.",
    14,
    Math.min(y + 4, 285),
    { maxWidth: 180 },
  );

  const dataUri = doc.output("datauristring") as string;
  return dataUri.split(",")[1] || "";
}
