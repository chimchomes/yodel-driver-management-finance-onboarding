import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";

export type ErasureTrack = "active" | "inactive";

export type ErasurePlanItem = {
  target: string;
  count: number;
  detail: string;
};

export type ErasureStorageFile = {
  bucket: string;
  path: string;
};

export type ErasurePreflight = {
  requestId: string;
  requesterEmail: string;
  companyName: string;
  track: ErasureTrack;
  subjectName: string | null;
  subjectUserId: string | null;
  driverProfileId: string | null;
  operatorId: string | null;
  anonymizedEmail?: string | null;
  authWillDelete: boolean;
  willAnonymize: ErasurePlanItem[];
  willDelete: ErasurePlanItem[];
  willRetain: ErasurePlanItem[];
  storageFiles: ErasureStorageFile[];
};

export type ErasureReport = {
  requestId: string;
  requesterEmail: string;
  companyName: string;
  track: ErasureTrack;
  operatorId: string | null;
  anonymizedEmail?: string | null;
  additionalText: string | null;
  generatedAt: string;
  anonymized: ErasurePlanItem[];
  deleted: ErasurePlanItem[];
  retained: ErasurePlanItem[];
  storageFiles: ErasureStorageFile[];
  authHardDeleted: boolean;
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

/** Build the erasure confirmation PDF in memory only (never written to storage). Returns base64 (no data: prefix). */
export function buildErasureReportPdfBase64(report: ErasureReport): string {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });

  doc.setFillColor(34, 197, 94);
  doc.rect(0, 0, 210, 18, "F");
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(14);
  doc.text("REQUEST FULFILLED", 105, 12, { align: "center" });

  doc.setTextColor(20, 20, 20);
  doc.setFontSize(16);
  doc.text("Erasure (delete my data) confirmation", 14, 30);
  doc.setFontSize(10);
  doc.text(
    "This confirms your GDPR erasure request has been completed. Anonymization and account removal are permanent and irreversible.",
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
      ["Request type", "Erasure (Delete Request)"],
      ["Account track", report.track === "active" ? "Active user" : "Inactive user"],
      ["Requester email", report.requesterEmail],
      ["Company", report.companyName],
      ["Anonymized profile", `deleted user deleted user (${report.anonymizedEmail || "deletedN@dsp.com"})`],
      ["Profile status", "deleted (terminal, active = false)"],
      ["System ID retained", report.operatorId ? `Operator ID ${report.operatorId}` : "None"],
      ["Auth credentials", report.authHardDeleted ? "Permanently hard-deleted" : "No auth account linked"],
      ["Request details", report.additionalText || "—"],
      ["Completed at", fmt(report.generatedAt)],
    ],
    styles: { fontSize: 9, cellPadding: 2 },
    headStyles: { fillColor: [30, 58, 95] },
    columnStyles: { 0: { cellWidth: 45 }, 1: { cellWidth: 135 } },
  });

  let y =
    (doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 110;

  const renderSection = (heading: string, items: ErasurePlanItem[], emptyLabel: string) => {
    if (y > 245) {
      doc.addPage();
      y = 20;
    }
    doc.setFontSize(12);
    doc.setTextColor(20, 20, 20);
    doc.text(heading, 14, y + 10);
    autoTable(doc, {
      startY: y + 14,
      head: [["Record / Area", "Count", "Action taken"]],
      body:
        items.length > 0
          ? items.map((item) => [item.target, String(item.count), item.detail])
          : [["—", "0", emptyLabel]],
      styles: { fontSize: 8, cellPadding: 1.5, overflow: "linebreak" },
      headStyles: { fillColor: [30, 58, 95] },
      columnStyles: { 0: { cellWidth: 50 }, 1: { cellWidth: 18 }, 2: { cellWidth: 112 } },
    });
    y = (doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 35;
  };

  renderSection(
    "1. Personal data anonymized (one-way, irreversible)",
    report.anonymized,
    "No records required in-place anonymization",
  );

  const deleteItems: ErasurePlanItem[] = [
    ...report.deleted,
    {
      target: "Personal storage files",
      count: report.storageFiles.length,
      detail:
        report.storageFiles.length > 0
          ? `Removed ${report.storageFiles.length} file(s) from storage buckets (each logged to audit)`
          : "No personal files stored in buckets",
    },
    {
      target: "Authentication account",
      count: report.authHardDeleted ? 1 : 0,
      detail: report.authHardDeleted
        ? "Hard-deleted as final step (cannot be restored)"
        : "No auth account found",
    },
  ];
  renderSection("2. Data permanently deleted", deleteItems, "No records deleted");

  renderSection(
    "3. Statutory / operational records retained (anonymized)",
    report.retained,
    "No statutory records held",
  );

  if (y > 265) {
    doc.addPage();
    y = 20;
  }
  doc.setFontSize(8);
  doc.setTextColor(80, 80, 80);
  doc.text(
    "Generated at send time only and not stored in the app. Financial records (payslips, invoices, expenses) are retained in anonymized form for 6-year UK tax compliance. System backups roll off under the 90-day retention schedule set out in our privacy notice.",
    14,
    Math.min(y + 8, 280),
    { maxWidth: 180 },
  );

  const dataUri = doc.output("datauristring") as string;
  return dataUri.split(",")[1] || "";
}
