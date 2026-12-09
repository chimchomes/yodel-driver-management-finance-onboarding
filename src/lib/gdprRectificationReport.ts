import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";

export type RectificationChange = {
  field: string;
  label: string;
  before: string;
  after: string;
};

export type RectificationReport = {
  requestId: string;
  requesterEmail: string;
  companyName: string;
  subjectName: string | null;
  subjectUserId: string | null;
  additionalText: string | null;
  generatedAt: string;
  changes: RectificationChange[];
};

const FIELD_LABELS: Record<string, string> = {
  first_name: "First name",
  surname: "Surname",
  email: "Email",
  contact_phone: "Phone",
  address_line_1: "Address line 1",
  address_line_2: "Address line 2",
  address_line_3: "Address line 3",
  postcode: "Postcode",
  emergency_contact_name: "Emergency contact name",
  emergency_contact_phone: "Emergency contact phone",
  national_insurance: "National insurance",
  passport_number: "Passport number",
  license_number: "Licence number",
};

export function labelForField(field: string) {
  return FIELD_LABELS[field] || field;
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

/** Build the rectification confirmation PDF in memory only. Returns base64 (no data: prefix). */
export function buildRectificationReportPdfBase64(report: RectificationReport): string {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });

  doc.setFillColor(34, 197, 94);
  doc.rect(0, 0, 210, 18, "F");
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(14);
  doc.text("REQUEST FULFILLED", 105, 12, { align: "center" });

  doc.setTextColor(20, 20, 20);
  doc.setFontSize(16);
  doc.text("Rectification confirmation", 14, 30);
  doc.setFontSize(10);
  doc.text(
    "This confirms the personal data corrections that were applied to your driver profile.",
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
      ["Request type", "Rectification / correct my data"],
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

  const afterMeta =
    (doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 100;

  doc.setFontSize(12);
  doc.text("Changes applied", 14, afterMeta + 10);

  autoTable(doc, {
    startY: afterMeta + 14,
    head: [["Field", "Before", "After"]],
    body:
      report.changes.length > 0
        ? report.changes.map((c) => [c.label, c.before || "—", c.after || "—"])
        : [["—", "No field values changed", "—"]],
    styles: { fontSize: 8, cellPadding: 1.5, overflow: "linebreak" },
    headStyles: { fillColor: [30, 58, 95] },
    columnStyles: { 0: { cellWidth: 40 }, 1: { cellWidth: 70 }, 2: { cellWidth: 70 } },
  });

  const afterChanges =
    (doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 240;
  doc.setFontSize(8);
  doc.setTextColor(80, 80, 80);
  doc.text(
    "Generated at send time only. This PDF is not stored in the app.",
    14,
    Math.min(afterChanges + 8, 285),
    { maxWidth: 180 },
  );

  const dataUri = doc.output("datauristring") as string;
  return dataUri.split(",")[1] || "";
}
