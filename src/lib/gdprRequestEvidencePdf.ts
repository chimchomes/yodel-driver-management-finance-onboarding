import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";

export type EvidenceRequest = {
  id: string;
  email: string;
  request_type: string;
  additional_text: string | null;
  status: string;
  created_at: string;
  fulfilled_at: string | null;
  fulfilled_by: string | null;
  tenant_id: string;
  user_id: string | null;
  email_verified: boolean;
};

export type EvidenceEvent = {
  id: string;
  event_type: string;
  action: string | null;
  from_status: string | null;
  to_status: string | null;
  actor_user_id: string | null;
  actor_email: string | null;
  detail: Record<string, unknown> | null;
  recorded: boolean;
  created_at: string;
};

const TYPE_LABELS: Record<string, string> = {
  lawful_basis: "Lawful basis / transparency",
  access: "Access",
  rectification: "Rectification",
  erasure: "Erasure",
  restriction: "Restriction",
  portability: "Portability",
  objection: "Objection",
  breach_notification: "Breach notification",
};

function fmt(iso: string | null | undefined) {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString(undefined, {
      year: "numeric",
      month: "short",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return iso;
  }
}

function phaseLabel(ev: EvidenceEvent) {
  if (ev.event_type === "submitted") return "Submitted (pending)";
  if (ev.from_status && ev.to_status) return `${ev.from_status} → ${ev.to_status}`;
  if (ev.to_status) return `→ ${ev.to_status}`;
  return ev.event_type;
}

/**
 * Compliance evidence PDF for one GDPR request.
 * Phase rows with recorded=true were written at action time (audit table).
 * If the events table is empty (migration not applied / old requests), the caller
 * should pass synthetic rows clearly marked recorded=false.
 */
export function downloadGdprRequestEvidencePdf(opts: {
  request: EvidenceRequest;
  events: EvidenceEvent[];
  companyName: string;
  submitterName: string | null;
  fulfilledByEmail?: string | null;
}) {
  const { request, events, companyName, submitterName, fulfilledByEmail } = opts;
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });

  doc.setFontSize(16);
  doc.text("GDPR data request — compliance evidence", 14, 18);
  doc.setFontSize(10);
  doc.text("Hand this report when asked what happened to a request (including delay questions).", 14, 25);
  doc.text(`Generated: ${fmt(new Date().toISOString())}`, 14, 31);

  doc.setFontSize(12);
  doc.text("1. Request metadata", 14, 42);
  doc.setFontSize(10);

  const metaRows = [
    ["Request ID", request.id],
    ["Submitted by (name)", submitterName || "—"],
    ["Submitted by (email)", request.email],
    ["Email verified", request.email_verified ? "Yes" : "No"],
    ["Submitted at", fmt(request.created_at)],
    ["Company", companyName],
    ["Request type", TYPE_LABELS[request.request_type] || request.request_type],
    ["Notes", request.additional_text || "—"],
    ["Current status", request.status],
    ["Closed at", fmt(request.fulfilled_at)],
    ["Closed by (user id)", request.fulfilled_by || "—"],
    ["Closed by (email)", fulfilledByEmail || "—"],
  ];

  autoTable(doc, {
    startY: 46,
    head: [["Field", "Value"]],
    body: metaRows,
    styles: { fontSize: 9, cellPadding: 2 },
    headStyles: { fillColor: [40, 40, 40] },
    columnStyles: { 0: { cellWidth: 45 }, 1: { cellWidth: 135 } },
  });

  const afterMeta = (doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 100;

  doc.setFontSize(12);
  doc.text("2. Timestamped phase log (evidence trail)", 14, afterMeta + 10);
  doc.setFontSize(9);
  doc.text(
    "recorded = yes: written when the action ran. recorded = no: reconstructed from request fields only (incomplete).",
    14,
    afterMeta + 16,
  );

  const actorLabel = (ev: EvidenceEvent) => {
    if (ev.actor_email && ev.actor_user_id) return `${ev.actor_email} (${ev.actor_user_id})`;
    if (ev.actor_email) return ev.actor_email;
    if (ev.actor_user_id) return `user ${ev.actor_user_id}`;
    return "—";
  };

  const phaseBody = events.map((ev) => [
    fmt(ev.created_at),
    phaseLabel(ev),
    ev.action || ev.event_type,
    actorLabel(ev),
    ev.recorded ? "yes" : "no (inferred)",
    ev.detail ? JSON.stringify(ev.detail).slice(0, 80) : "—",
  ]);

  if (phaseBody.length === 0) {
    phaseBody.push([
      fmt(request.created_at),
      "pending (submit only)",
      "submit",
      request.email,
      "no (inferred)",
      "No gdpr_request_events rows — apply 06_gdpr_request_events.sql",
    ]);
    if (request.fulfilled_at) {
      phaseBody.push([
        fmt(request.fulfilled_at),
        `→ ${request.status}`,
        "close",
        fulfilledByEmail || request.fulfilled_by || "—",
        "no (inferred)",
        "Only fulfilled_at available; intermediate phases unknown",
      ]);
    }
  }

  autoTable(doc, {
    startY: afterMeta + 20,
    head: [["Date/time", "Phase", "Action", "Who (email + user id)", "Recorded?", "Detail"]],
    body: phaseBody,
    styles: { fontSize: 8, cellPadding: 1.5 },
    headStyles: { fillColor: [40, 40, 40] },
  });

  const afterPhase = (doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 200;
  doc.setFontSize(9);
  const footerY = Math.min(afterPhase + 12, 280);
  doc.text(
    "This document is generated from gdpr_requests + gdpr_request_events for compliance handover.",
    14,
    footerY,
  );

  doc.save(`gdpr-evidence-${request.id.slice(0, 8)}.pdf`);
}
