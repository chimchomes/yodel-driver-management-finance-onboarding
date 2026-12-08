import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import type { SupabaseClient } from "@supabase/supabase-js";

export type LawfulBasisCategory = {
  category: string;
  schemaSources: string;
  held: boolean;
  heldDetail: string;
  lawfulBasis: string;
  source: string;
  sharedWith: string;
  retention: string;
};

export type LawfulBasisReport = {
  requestId: string;
  requestType: string;
  requesterEmail: string;
  additionalText: string | null;
  subjectUserId: string | null;
  subjectName: string | null;
  companyName: string;
  generatedAt: string;
  categories: LawfulBasisCategory[];
};

function hasText(value: unknown) {
  return typeof value === "string" && value.trim().length > 0;
}

/**
 * Query which categories of personal data the linked subject has in this tenant,
 * then return the transparency / lawful-basis rows for the report.
 */
export async function buildLawfulBasisReport(
  supabase: SupabaseClient,
  opts: {
    requestId: string;
    requestType: string;
    requesterEmail: string;
    additionalText: string | null;
    subjectUserId: string | null;
    companyName: string;
  },
): Promise<LawfulBasisReport> {
  const subjectUserId = opts.subjectUserId;
  let subjectName: string | null = null;
  let driverProfileId: string | null = null;
  let driverProfile: Record<string, unknown> | null = null;
  let staffProfile: Record<string, unknown> | null = null;
  let onboardingCount = 0;
  let payslipCount = 0;
  let incidentCount = 0;
  let notificationCount = 0;
  let activityCount = 0;
  let gdprCount = 0;
  let hasIdentityDocs = false;
  let roleLabels: string[] = [];

  if (subjectUserId) {
    const { data: dp } = await supabase
      .from("driver_profiles")
      .select(
        "id, name, first_name, surname, email, contact_phone, address_line_1, postcode, license_number, passport_number, national_insurance, license_picture, passport_upload, photo_upload, emergency_contact_name, emergency_contact_phone",
      )
      .eq("user_id", subjectUserId)
      .maybeSingle();

    driverProfile = (dp as Record<string, unknown>) || null;
    driverProfileId = (dp?.id as string) || null;
    subjectName =
      dp?.name ||
      [dp?.first_name, dp?.surname].filter(Boolean).join(" ") ||
      null;

    if (!subjectName) {
      const { data: sp } = await supabase
        .from("staff_profiles")
        .select(
          "full_name, first_name, surname, email, contact_phone, address, emergency_contact_name, emergency_contact_phone",
        )
        .eq("user_id", subjectUserId)
        .maybeSingle();
      staffProfile = (sp as Record<string, unknown>) || null;
      subjectName =
        sp?.full_name ||
        [sp?.first_name, sp?.surname].filter(Boolean).join(" ") ||
        null;
    }

    const { count: obCount } = await supabase
      .from("onboarding_sessions")
      .select("id", { count: "exact", head: true })
      .eq("user_id", subjectUserId);
    onboardingCount = obCount || 0;

    if (driverProfileId) {
      const { count: payCount } = await supabase
        .from("payslips")
        .select("id", { count: "exact", head: true })
        .eq("driver_id", driverProfileId);
      payslipCount = payCount || 0;

      const { count: incCount } = await supabase
        .from("incidents")
        .select("id", { count: "exact", head: true })
        .eq("driver_id", driverProfileId);
      incidentCount = incCount || 0;
    }

    const { count: notifCount } = await supabase
      .from("notifications")
      .select("id", { count: "exact", head: true })
      .eq("recipient_id", subjectUserId);
    notificationCount = notifCount || 0;

    const { count: actCount } = await supabase
      .from("activity_logs")
      .select("id", { count: "exact", head: true })
      .eq("user_id", subjectUserId);
    activityCount = actCount || 0;

    const { count: reqCount } = await supabase
      .from("gdpr_requests")
      .select("id", { count: "exact", head: true })
      .eq("user_id", subjectUserId);
    gdprCount = reqCount || 0;

    const { data: roles } = await supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", subjectUserId);
    roleLabels = (roles || []).map((r) => String(r.role));

    hasIdentityDocs = Boolean(
      hasText(driverProfile?.license_picture) ||
        hasText(driverProfile?.passport_upload) ||
        hasText(driverProfile?.photo_upload),
    );

    if (!hasIdentityDocs && onboardingCount > 0) {
      const { data: sessions } = await supabase
        .from("onboarding_sessions")
        .select(
          "license_picture, passport_upload, photo_upload, license_document_url, proof_of_address_url, right_to_work_url",
        )
        .eq("user_id", subjectUserId)
        .limit(5);
      hasIdentityDocs = (sessions || []).some(
        (s) =>
          hasText(s.license_picture) ||
          hasText(s.passport_upload) ||
          hasText(s.photo_upload) ||
          hasText(s.license_document_url) ||
          hasText(s.proof_of_address_url) ||
          hasText(s.right_to_work_url),
      );
    }
  }

  const profileHeld = Boolean(driverProfile || staffProfile);
  const profileFields = driverProfile
    ? [
        hasText(driverProfile.email) && "email",
        hasText(driverProfile.contact_phone) && "phone",
        hasText(driverProfile.address_line_1) && "address",
        hasText(driverProfile.license_number) && "licence number",
        hasText(driverProfile.passport_number) && "passport number",
        hasText(driverProfile.national_insurance) && "national insurance",
        hasText(driverProfile.emergency_contact_name) && "emergency contact",
      ].filter(Boolean)
    : staffProfile
      ? [
          hasText(staffProfile.email) && "email",
          hasText(staffProfile.contact_phone) && "phone",
          hasText(staffProfile.address) && "address",
          hasText(staffProfile.emergency_contact_name) && "emergency contact",
        ].filter(Boolean)
      : [];

  const categories: LawfulBasisCategory[] = [
    {
      category: "Account sign-in details",
      schemaSources: "auth.users (email); linked via gdpr_requests.user_id",
      held: Boolean(subjectUserId),
      heldDetail: subjectUserId
        ? `Linked account ${subjectUserId}${opts.requesterEmail ? `; email ${opts.requesterEmail}` : ""}`
        : "No linked user account on this request",
      lawfulBasis: "Contract (providing the service) and legitimate interests (security)",
      source: "Provided by the individual when creating or verifying their account",
      sharedWith: "Supabase Auth (authentication); tenant administrators for your company",
      retention: "Kept while the account is active, then deleted or anonymised with the account",
    },
    {
      category: "Profile and contact details",
      schemaSources: "driver_profiles / staff_profiles",
      held: profileHeld,
      heldDetail: profileHeld
        ? `Held (${profileFields.length ? profileFields.join(", ") : "profile row present"})`
        : "No driver or staff profile found for this person",
      lawfulBasis: "Contract (onboarding and ongoing service)",
      source: "Provided by the individual (or entered by company staff during onboarding)",
      sharedWith: "Tenant admin / HR / finance staff with role access; Supabase database",
      retention: "While the person works with the company, plus any legal or payroll retention period",
    },
    {
      category: "Onboarding application data",
      schemaSources: "onboarding_sessions",
      held: onboardingCount > 0,
      heldDetail: onboardingCount > 0 ? `${onboardingCount} session record(s)` : "None held",
      lawfulBasis: "Contract (steps before entering a contract) and legitimate interests (recruitment)",
      source: "Provided by the individual through the onboarding form",
      sharedWith: "Tenant admin / HR reviewers; Supabase database",
      retention: "Until the application is decided, then as needed for employment or legal records",
    },
    {
      category: "Identity and right-to-work documents",
      schemaSources: "driver-documents storage; path fields on driver_profiles / onboarding_sessions",
      held: hasIdentityDocs,
      heldDetail: hasIdentityDocs
        ? "One or more licence, passport, photo or right-to-work files are stored"
        : "No identity document files found",
      lawfulBasis: "Contract and legal obligation (right to work / identity checks)",
      source: "Uploaded by the individual (or by HR on their behalf)",
      sharedWith: "Tenant admin / HR; Supabase Storage",
      retention: "While engaged, then as required by employment and right-to-work law",
    },
    {
      category: "Pay and invoice records",
      schemaSources: "payslips (driver_id → driver_profiles.id)",
      held: payslipCount > 0,
      heldDetail: payslipCount > 0 ? `${payslipCount} payslip record(s)` : "None held",
      lawfulBasis: "Contract (paying for work) and legal obligation (tax / accounting)",
      source: "Created by the company from route invoices and pay rates",
      sharedWith: "Tenant finance / admin staff; the driver via the app; Supabase database / storage",
      retention: "For the company's accounting and tax retention period",
    },
    {
      category: "Incident reports",
      schemaSources: "incidents (driver_id → driver_profiles.id)",
      held: incidentCount > 0,
      heldDetail: incidentCount > 0 ? `${incidentCount} incident record(s)` : "None held",
      lawfulBasis: "Legitimate interests (safety and operations) and contract",
      source: "Reported by the driver or company staff",
      sharedWith: "Tenant admin / HR; Supabase database / storage for any attached photos",
      retention: "For operational and legal needs related to the incident",
    },
    {
      category: "In-app notifications and messages",
      schemaSources: "notifications (recipient_id)",
      held: notificationCount > 0,
      heldDetail: notificationCount > 0 ? `${notificationCount} notification(s)` : "None held",
      lawfulBasis: "Contract (running the service) and legitimate interests (operations)",
      source: "Created by the system or by company staff messaging the person",
      sharedWith: "The recipient; sending staff; Supabase database",
      retention: "Short operational retention unless needed for a dispute or investigation",
    },
    {
      category: "Activity and access logs",
      schemaSources: "activity_logs (user_id)",
      held: activityCount > 0,
      heldDetail: activityCount > 0 ? `${activityCount} log entr(y/ies)` : "None held",
      lawfulBasis: "Legitimate interests (security, audit, and troubleshooting)",
      source: "Generated automatically by the system when actions are taken",
      sharedWith: "Tenant administrators; platform operators where needed for support",
      retention: "Operational audit period, then deleted or anonymised",
    },
    {
      category: "Roles and company membership",
      schemaSources: "user_roles",
      held: roleLabels.length > 0,
      heldDetail: roleLabels.length > 0 ? `Roles: ${roleLabels.join(", ")}` : "No roles held",
      lawfulBasis: "Contract (controlling access to the service)",
      source: "Assigned by company administrators",
      sharedWith: "Tenant administrators; Supabase database",
      retention: "While the person has access; removed when access ends",
    },
    {
      category: "Data-request and compliance records",
      schemaSources: "gdpr_requests; gdpr_request_events",
      held: gdprCount > 0,
      heldDetail: gdprCount > 0 ? `${gdprCount} data-request record(s), including this one` : "None held",
      lawfulBasis: "Legal obligation (responding to data-protection rights)",
      source: "Submitted by the individual via the data-request form",
      sharedWith: "Tenant administrators handling the request",
      retention: "Kept as evidence that the request was received and handled",
    },
  ];

  return {
    requestId: opts.requestId,
    requestType: opts.requestType,
    requesterEmail: opts.requesterEmail,
    additionalText: opts.additionalText,
    subjectUserId,
    subjectName,
    companyName: opts.companyName,
    generatedAt: new Date().toISOString(),
    categories,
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

/** Build the PDF in memory only (never written to storage). Returns base64 (no data: prefix). */
export function buildLawfulBasisReportPdfBase64(report: LawfulBasisReport): string {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });

  doc.setFillColor(34, 197, 94);
  doc.rect(0, 0, 210, 18, "F");
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(14);
  doc.text("REQUEST FULFILLED", 105, 12, { align: "center" });

  doc.setTextColor(20, 20, 20);
  doc.setFontSize(16);
  doc.text("Lawful basis / transparency report", 14, 30);
  doc.setFontSize(10);
  doc.text(
    "This report explains the categories of personal data held for you, why they are held, where they came from, who they are shared with, and how long they are kept.",
    14,
    38,
    { maxWidth: 180 },
  );

  autoTable(doc, {
    startY: 48,
    head: [["Field", "Value"]],
    body: [
      ["Status", "Request fulfilled"],
      ["Request number", report.requestId],
      ["Request type", "Lawful basis / transparency"],
      ["Requester email", report.requesterEmail],
      ["Subject name", report.subjectName || "—"],
      ["Subject user id", report.subjectUserId || "—"],
      ["Company", report.companyName],
      ["Request details", report.additionalText || "—"],
      ["Generated at", fmt(report.generatedAt)],
    ],
    styles: { fontSize: 9, cellPadding: 2 },
    headStyles: { fillColor: [30, 58, 95] },
    columnStyles: { 0: { cellWidth: 45 }, 1: { cellWidth: 135 } },
  });

  const afterMeta = (doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 100;

  doc.setFontSize(12);
  doc.text("Personal data categories held", 14, afterMeta + 10);

  autoTable(doc, {
    startY: afterMeta + 14,
    head: [["Category", "Held?", "Detail", "Lawful basis", "Source", "Shared with", "Retention"]],
    body: report.categories.map((c) => [
      c.category,
      c.held ? "Yes" : "No",
      c.heldDetail,
      c.lawfulBasis,
      c.source,
      c.sharedWith,
      c.retention,
    ]),
    styles: { fontSize: 7, cellPadding: 1.2, overflow: "linebreak" },
    headStyles: { fillColor: [30, 58, 95] },
    columnStyles: {
      0: { cellWidth: 28 },
      1: { cellWidth: 12 },
      2: { cellWidth: 28 },
      3: { cellWidth: 30 },
      4: { cellWidth: 28 },
      5: { cellWidth: 28 },
      6: { cellWidth: 26 },
    },
  });

  const afterCats = (doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 240;
  doc.setFontSize(8);
  doc.setTextColor(80, 80, 80);
  const y = Math.min(afterCats + 8, 285);
  doc.text(
    "Generated at send time only. This PDF is not stored in the app. Schema sources are listed for admin audit only.",
    14,
    y,
    { maxWidth: 180 },
  );

  const dataUri = doc.output("datauristring") as string;
  return dataUri.split(",")[1] || "";
}
