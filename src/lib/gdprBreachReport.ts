import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";

export type BreachOutcome = "no_breach" | "breach_confirmed";

export type BreachIcoStatus =
  | "not_required"
  | "under_assessment"
  | "reported_to_ico";

export type BreachReport = {
  requestId: string;
  requesterEmail: string;
  companyName: string;
  outcome: BreachOutcome;
  icoStatus: BreachIcoStatus;
  icoReference: string | null;
  breachSummary: string | null;
  dataCategoriesAffected: string | null;
  containmentSteps: string | null;
  recommendedSteps: string | null;
  additionalText: string | null;
  generatedAt: string;
};

const ICO_STATUS_LABELS: Record<BreachIcoStatus, string> = {
  not_required: "Not required (no reportable breach identified)",
  under_assessment: "Under 72-hour Article 33 assessment",
  reported_to_ico: "Reported to the ICO under Article 33",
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

/** Build the Article 33/34 breach enquiry response PDF in memory only (never stored). Returns base64. */
export function buildBreachReportPdfBase64(report: BreachReport): string {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });

  doc.setFillColor(34, 197, 94);
  doc.rect(0, 0, 210, 18, "F");
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(14);
  doc.text("REQUEST FULFILLED", 105, 12, { align: "center" });

  doc.setTextColor(20, 20, 20);
  doc.setFontSize(16);
  doc.text("Breach Notification Enquiry Response (UK GDPR Articles 33–34)", 14, 30);
  doc.setFontSize(9.5);
  const intro =
    report.outcome === "no_breach"
      ? `Following a review of security, access, and audit logs for ${report.companyName}, no personal data breach affecting your records has been identified.`
      : `This notice provides details under UK GDPR Article 34 regarding a personal data incident identified or under investigation at ${report.companyName}.`;
  doc.text(intro, 14, 37, { maxWidth: 180 });

  const icoDisplay =
    report.icoStatus === "reported_to_ico" && report.icoReference
      ? `${ICO_STATUS_LABELS[report.icoStatus]} (Ref: ${report.icoReference})`
      : ICO_STATUS_LABELS[report.icoStatus];

  const rows: string[][] = [
    ["Status", "Request fulfilled"],
    ["Request number", report.requestId],
    ["Request type", "Breach notification enquiry (Articles 33–34)"],
    ["Company", report.companyName],
    ["Requester email", report.requesterEmail],
    [
      "Outcome",
      report.outcome === "no_breach"
        ? "No personal data breach identified"
        : "Breach confirmed / under investigation",
    ],
    ["ICO notification status", icoDisplay],
    ["Requester notes", report.additionalText || "—"],
    ["Completed at", fmt(report.generatedAt)],
  ];

  if (report.outcome === "breach_confirmed") {
    rows.push(
      ["Incident summary & date", report.breachSummary || "—"],
      ["Data categories affected", report.dataCategoriesAffected || "—"],
      ["Containment & mitigation", report.containmentSteps || "—"],
      ["Recommended steps", report.recommendedSteps || "—"],
    );
  }

  autoTable(doc, {
    startY: 50,
    head: [["Field", "Details"]],
    body: rows,
    styles: { fontSize: 8.5, cellPadding: 2, overflow: "linebreak" },
    headStyles: { fillColor: [30, 58, 95] },
    columnStyles: { 0: { cellWidth: 52 }, 1: { cellWidth: 128 } },
  });

  const y =
    (doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 150;
  doc.setFontSize(8);
  doc.setTextColor(80, 80, 80);
  doc.text(
    "Generated at send time only and not stored in the app. No underlying user records were modified. You also have the right to contact the Information Commissioner's Office (ICO) at ico.org.uk.",
    14,
    Math.min(y + 10, 278),
    { maxWidth: 180 },
  );

  const dataUri = doc.output("datauristring") as string;
  return dataUri.split(",")[1] || "";
}
