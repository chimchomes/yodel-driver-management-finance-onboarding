import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  buildPortabilityPackage,
  type PortabilityDocument,
  type PortabilityField,
  type PortabilityMessage,
} from "@/lib/gdprPortabilityReport";

export type ObjectionPackage = {
  schemaVersion: "1.0";
  gdprRight: "Article 21 - Right to Object to Processing";
  requestId: string;
  requesterEmail: string;
  companyName: string;
  subjectName: string | null;
  additionalText: string | null;
  generatedAt: string;
  formalDetermination: string;
  profilingOrAutomatedDecisionMaking: false;
  directMarketing: false;
  processingSummary: Array<{ area: string; status: string; detail: string }>;
  profileFields: PortabilityField[];
  uploadedDocuments: PortabilityDocument[];
  onboardingResponses: Array<PortabilityField[]>;
  authoredMessages: PortabilityMessage[];
};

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
 * Build a read-only GDPR Article 21 Objection to Processing package.
 * Performs zero database writes and does not modify any user or request records.
 */
export async function buildObjectionPackage(
  supabase: SupabaseClient,
  opts: {
    requestId: string;
    requesterEmail: string;
    additionalText: string | null;
    subjectUserId: string | null;
    tenantId: string;
    companyName: string;
  },
): Promise<ObjectionPackage> {
  const base = await buildPortabilityPackage(supabase, {
    requestId: opts.requestId,
    requesterEmail: opts.requesterEmail,
    subjectUserId: opts.subjectUserId,
    tenantId: opts.tenantId,
    companyName: opts.companyName,
  });

  const formalDetermination =
    `We formally acknowledge your objection to processing under Article 21 of the UK GDPR. ` +
    `${opts.companyName} does not use your personal data for profiling, automated decision-making, or direct marketing. ` +
    `Your data is processed solely for payroll, operational administration, and statutory record-keeping, with access restricted to authorized staff via row-level security policies.`;

  return {
    schemaVersion: "1.0",
    gdprRight: "Article 21 - Right to Object to Processing",
    requestId: opts.requestId,
    requesterEmail: opts.requesterEmail,
    companyName: opts.companyName,
    subjectName: base.subjectName,
    additionalText: opts.additionalText,
    generatedAt: new Date().toISOString(),
    formalDetermination,
    profilingOrAutomatedDecisionMaking: false,
    directMarketing: false,
    processingSummary: [
      {
        area: "Profiling",
        status: "Not performed",
        detail: "No behavioral, performance, or automated profiling is carried out on driver data.",
      },
      {
        area: "Automated decision-making",
        status: "Not performed",
        detail: "No decisions producing legal or similarly significant effects are made solely by automated means.",
      },
      {
        area: "Direct marketing",
        status: "Not performed",
        detail: "Personal contact details are never used for marketing or shared with third-party marketers.",
      },
      {
        area: "Payroll & administration",
        status: "Active (contract / legal obligation)",
        detail: "Stored solely for payroll, onboarding administration, and 6-year UK tax compliance under RLS access controls.",
      },
    ],
    profileFields: base.profileFields,
    uploadedDocuments: base.uploadedDocuments,
    onboardingResponses: base.onboardingResponses,
    authoredMessages: base.authoredMessages,
  };
}

/** Build a clean, machine-readable JSON string for the Article 21 objection response. */
export function buildObjectionJsonString(pkg: ObjectionPackage): string {
  const structured = {
    schemaVersion: pkg.schemaVersion,
    gdprRight: pkg.gdprRight,
    requestId: pkg.requestId,
    companyName: pkg.companyName,
    requesterEmail: pkg.requesterEmail,
    additionalText: pkg.additionalText,
    generatedAt: pkg.generatedAt,
    formalDetermination: pkg.formalDetermination,
    profilingOrAutomatedDecisionMaking: pkg.profilingOrAutomatedDecisionMaking,
    directMarketing: pkg.directMarketing,
    processingSummary: pkg.processingSummary,
    userProvidedData: {
      driverProfile: Object.fromEntries(pkg.profileFields.map((p) => [p.field, p.value])),
      uploadedDocuments: pkg.uploadedDocuments,
      onboardingFormResponses: pkg.onboardingResponses.map((form) =>
        Object.fromEntries(form.map((p) => [p.field, p.value])),
      ),
      driverAuthoredMessages: pkg.authoredMessages,
    },
  };
  return JSON.stringify(structured, null, 2);
}

/** Encode the objection JSON as UTF-8 base64 (no data: prefix) for email attachment. */
export function buildObjectionJsonBase64(pkg: ObjectionPackage): string {
  const json = buildObjectionJsonString(pkg);
  const bytes = new TextEncoder().encode(json);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

/** Build the structured Article 21 Objection response PDF in memory only (never stored). Returns base64. */
export function buildObjectionReportPdfBase64(pkg: ObjectionPackage): string {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });

  doc.setFillColor(34, 197, 94);
  doc.rect(0, 0, 210, 18, "F");
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(14);
  doc.text("REQUEST FULFILLED", 105, 12, { align: "center" });

  doc.setTextColor(20, 20, 20);
  doc.setFontSize(16);
  doc.text("Objection to Processing Response (GDPR Article 21)", 14, 30);
  doc.setFontSize(9.5);
  doc.text(pkg.formalDetermination, 14, 37, { maxWidth: 180 });

  autoTable(doc, {
    startY: 56,
    head: [["Summary Field", "Value"]],
    body: [
      ["Status", "Request fulfilled"],
      ["Request number", pkg.requestId],
      ["Request type", "Objection to processing (Article 21)"],
      ["Company", pkg.companyName],
      ["Requester email", pkg.requesterEmail],
      ["Profiling / automated decisions", "None performed"],
      ["Direct marketing", "None performed"],
      ["Requester notes", pkg.additionalText || "—"],
      ["Generated at", fmt(pkg.generatedAt)],
    ],
    styles: { fontSize: 9, cellPadding: 2 },
    headStyles: { fillColor: [30, 58, 95] },
    columnStyles: { 0: { cellWidth: 52 }, 1: { cellWidth: 128 } },
  });

  let y =
    (doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 120;

  const ensureSpace = (minY = 240) => {
    if (y > minY) {
      doc.addPage();
      y = 20;
    }
  };

  // 1. Processing & profiling confirmation
  ensureSpace();
  doc.setFontSize(12);
  doc.setTextColor(20, 20, 20);
  doc.text("1. Processing, profiling & automated decision-making confirmation", 14, y + 10);
  autoTable(doc, {
    startY: y + 14,
    head: [["Processing Area", "Status", "Details"]],
    body: pkg.processingSummary.map((row) => [row.area, row.status, row.detail]),
    styles: { fontSize: 8.5, cellPadding: 1.8, overflow: "linebreak" },
    headStyles: { fillColor: [30, 58, 95] },
    columnStyles: { 0: { cellWidth: 42 }, 1: { cellWidth: 42 }, 2: { cellWidth: 96 } },
  });
  y = (doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 40;

  // 2. User-provided profile fields on record
  ensureSpace();
  doc.setFontSize(12);
  doc.text("2. User-provided profile data on record (read-only)", 14, y + 10);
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

  // 3. Uploaded documents
  ensureSpace();
  doc.setFontSize(12);
  doc.text("3. Uploaded documents on record", 14, y + 10);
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

  ensureSpace(260);
  doc.setFontSize(8);
  doc.setTextColor(80, 80, 80);
  doc.text(
    "Generated at send time only and not stored in the app. No underlying user records were modified. A machine-readable JSON copy of this response is attached alongside this PDF. If you would like your personal data removed entirely, you may submit an Erasure (Delete Request) through the Data Request page.",
    14,
    Math.min(y + 8, 278),
    { maxWidth: 180 },
  );

  const dataUri = doc.output("datauristring") as string;
  return dataUri.split(",")[1] || "";
}
