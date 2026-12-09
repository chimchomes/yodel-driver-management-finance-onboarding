import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { AuthGuard } from "@/components/AuthGuard";
import { useTenant } from "@/contexts/TenantContext";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  downloadGdprRequestEvidencePdf,
  type EvidenceEvent,
  type EvidenceRequest,
} from "@/lib/gdprRequestEvidencePdf";
import {
  buildLawfulBasisReport,
  buildLawfulBasisReportPdfBase64,
  type LawfulBasisReport,
} from "@/lib/gdprLawfulBasisReport";
import {
  buildAccessPackage,
  buildAccessPackagePdfBase64,
  type AccessPackage,
} from "@/lib/gdprAccessPackage";
import {
  buildErasureReportPdfBase64,
  type ErasurePreflight,
} from "@/lib/gdprErasureReport";
import {
  buildPortabilityJsonBase64,
  buildPortabilityPackage,
  buildPortabilityReportPdfBase64,
  type PortabilityPackage,
} from "@/lib/gdprPortabilityReport";
import {
  buildObjectionJsonBase64,
  buildObjectionPackage,
  buildObjectionReportPdfBase64,
  type ObjectionPackage,
} from "@/lib/gdprObjectionReport";
import {
  buildBreachReportPdfBase64,
  type BreachIcoStatus,
  type BreachOutcome,
} from "@/lib/gdprBreachReport";

type GdprRequest = {
  id: string;
  user_id: string | null;
  tenant_id: string;
  request_type: string;
  additional_text: string | null;
  email: string;
  email_verified: boolean;
  status: string;
  created_at: string;
  fulfilled_at: string | null;
};

const TYPE_LABELS: Record<string, string> = {
  lawful_basis: "Lawful basis",
  access: "Access",
  rectification: "Rectification",
  erasure: "Erasure",
  restriction: "Restriction",
  portability: "Portability",
  objection: "Objection",
  breach_notification: "Breach notification",
};

export default function DataRequestsAdmin() {
  const { tenant } = useTenant();
  const { toast } = useToast();
  const [searchParams] = useSearchParams();
  const initialRequestId = searchParams.get("requestId");
  const [rows, setRows] = useState<GdprRequest[]>([]);
  const [selected, setSelected] = useState<GdprRequest | null>(null);
  const [loading, setLoading] = useState(false);
  const [profileEdit, setProfileEdit] = useState({
    first_name: "",
    surname: "",
    email: "",
    contact_phone: "",
    address_line_1: "",
    postcode: "",
  });
  const [events, setEvents] = useState<EvidenceEvent[]>([]);
  const [lawfulDialogOpen, setLawfulDialogOpen] = useState(false);
  const [lawfulReport, setLawfulReport] = useState<LawfulBasisReport | null>(null);
  const [lawfulSubject, setLawfulSubject] = useState("");
  const [lawfulBody, setLawfulBody] = useState("");
  const [lawfulSending, setLawfulSending] = useState(false);
  const [accessDialogOpen, setAccessDialogOpen] = useState(false);
  const [accessPackage, setAccessPackage] = useState<AccessPackage | null>(null);
  const [accessSubject, setAccessSubject] = useState("");
  const [accessBody, setAccessBody] = useState("");
  const [accessSending, setAccessSending] = useState(false);
  const [erasureDialogOpen, setErasureDialogOpen] = useState(false);
  const [erasurePreflight, setErasurePreflight] = useState<ErasurePreflight | null>(null);
  const [erasureSubject, setErasureSubject] = useState("");
  const [erasureBody, setErasureBody] = useState("");
  const [erasureExecuting, setErasureExecuting] = useState(false);
  const [restrictionDialogOpen, setRestrictionDialogOpen] = useState(false);
  const [restrictionSubject, setRestrictionSubject] = useState("");
  const [restrictionBody, setRestrictionBody] = useState("");
  const [restrictionSending, setRestrictionSending] = useState(false);
  const [portabilityDialogOpen, setPortabilityDialogOpen] = useState(false);
  const [portabilityPackage, setPortabilityPackage] = useState<PortabilityPackage | null>(null);
  const [portabilitySubject, setPortabilitySubject] = useState("");
  const [portabilityBody, setPortabilityBody] = useState("");
  const [portabilitySending, setPortabilitySending] = useState(false);
  const [objectionDialogOpen, setObjectionDialogOpen] = useState(false);
  const [objectionPackage, setObjectionPackage] = useState<ObjectionPackage | null>(null);
  const [objectionSubject, setObjectionSubject] = useState("");
  const [objectionBody, setObjectionBody] = useState("");
  const [objectionSending, setObjectionSending] = useState(false);
  const [breachDialogOpen, setBreachDialogOpen] = useState(false);
  const [breachOutcome, setBreachOutcome] = useState<BreachOutcome>("no_breach");
  const [breachIcoStatus, setBreachIcoStatus] = useState<BreachIcoStatus>("not_required");
  const [breachIcoRef, setBreachIcoRef] = useState("");
  const [breachSummary, setBreachSummary] = useState("");
  const [breachDataCategories, setBreachDataCategories] = useState("");
  const [breachContainment, setBreachContainment] = useState("");
  const [breachRecommendedSteps, setBreachRecommendedSteps] = useState("");
  const [breachSubject, setBreachSubject] = useState("");
  const [breachBody, setBreachBody] = useState("");
  const [breachSending, setBreachSending] = useState(false);
  const [clearingTokens, setClearingTokens] = useState(false);

  const clearExpiredTokens = async () => {
    if (!tenant?.id) return;
    if (!window.confirm("Remove expired GDPR access-link tokens older than 30 minutes?")) return;
    setClearingTokens(true);
    try {
      const { data, error } = await supabase.functions.invoke("gdpr-request-access-link", {
        body: { mode: "purge_expired", tenantId: tenant.id },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      const count = typeof data?.deletedCount === "number" ? data.deletedCount : 0;
      toast({
        title: "Expired tokens cleared",
        description: `${count} expired token${count === 1 ? "" : "s"} removed.`,
      });
    } catch (err: unknown) {
      toast({
        title: "Could not clear tokens",
        description: err instanceof Error ? err.message : "Error",
        variant: "destructive",
      });
    } finally {
      setClearingTokens(false);
    }
  };

  const load = useCallback(async () => {
    if (!tenant?.id) return;
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from("gdpr_requests")
        .select("*")
        .eq("tenant_id", tenant.id)
        .order("created_at", { ascending: false });
      if (error) throw error;
      setRows((data as GdprRequest[]) || []);
    } catch (err: unknown) {
      toast({
        title: "Failed to load requests",
        description: err instanceof Error ? err.message : "Error",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  }, [tenant?.id, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!initialRequestId || rows.length === 0 || selected) return;
    const match = rows.find((r) => r.id === initialRequestId);
    if (match) setSelected(match);
  }, [initialRequestId, rows, selected]);

  useEffect(() => {
    if (!selected) {
      setEvents([]);
      return;
    }
    void (async () => {
      const { data } = await supabase
        .from("gdpr_request_events")
        .select("*")
        .eq("request_id", selected.id)
        .order("created_at", { ascending: true });
      setEvents((data as EvidenceEvent[]) || []);

      if (selected.user_id && selected.request_type === "rectification") {
        const { data: profile } = await supabase
          .from("driver_profiles")
          .select("first_name, surname, email, contact_phone, address_line_1, postcode")
          .eq("user_id", selected.user_id)
          .maybeSingle();
        if (profile) {
          setProfileEdit({
            first_name: profile.first_name || "",
            surname: profile.surname || "",
            email: profile.email || "",
            contact_phone: profile.contact_phone || "",
            address_line_1: profile.address_line_1 || "",
            postcode: profile.postcode || "",
          });
        }
      }
    })();
  }, [selected]);

  const downloadEvidencePdf = async () => {
    if (!selected || !tenant) return;
    setLoading(true);
    try {
      let submitterName: string | null = null;
      if (selected.user_id) {
        const { data: dp } = await supabase
          .from("driver_profiles")
          .select("name, first_name, surname")
          .eq("user_id", selected.user_id)
          .maybeSingle();
        submitterName =
          dp?.name ||
          [dp?.first_name, dp?.surname].filter(Boolean).join(" ") ||
          null;
        if (!submitterName) {
          const { data: sp } = await supabase
            .from("staff_profiles")
            .select("full_name, first_name, surname")
            .eq("user_id", selected.user_id)
            .maybeSingle();
          submitterName =
            sp?.full_name ||
            [sp?.first_name, sp?.surname].filter(Boolean).join(" ") ||
            null;
        }
      }

      let fulfilledByEmail: string | null = null;
      if (selected.fulfilled_by) {
        const { data: closer } = await supabase
          .from("staff_profiles")
          .select("email, full_name")
          .eq("user_id", selected.fulfilled_by)
          .maybeSingle();
        fulfilledByEmail = closer?.email || closer?.full_name || null;
      }

      const { data: eventRows } = await supabase
        .from("gdpr_request_events")
        .select("*")
        .eq("request_id", selected.id)
        .order("created_at", { ascending: true });

      downloadGdprRequestEvidencePdf({
        request: selected as EvidenceRequest,
        events: (eventRows as EvidenceEvent[]) || [],
        companyName: tenant.company_name || tenant.id,
        submitterName,
        fulfilledByEmail,
      });
      toast({ title: "Evidence PDF downloaded" });
    } catch (err: unknown) {
      toast({
        title: "PDF failed",
        description: err instanceof Error ? err.message : "Error",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  const invokeFulfill = async (action: string, extra?: Record<string, unknown>) => {
    if (!selected) return;
    setLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke("fulfill-gdpr-request", {
        body: { requestId: selected.id, action, ...extra },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);

      if (action === "export" && data?.export) {
        const blob = new Blob([JSON.stringify(data.export, null, 2)], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `gdpr-export-${selected.id}.json`;
        a.click();
        URL.revokeObjectURL(url);
        toast({ title: "Export downloaded" });
      } else if (action === "erase") {
        toast({ title: "Erasure cascade completed" });
      } else if (action === "rectify") {
        toast({ title: "Record updated" });
      } else {
        toast({ title: "Status updated" });
      }
      await load();
      const refreshed = (await supabase.from("gdpr_requests").select("*").eq("id", selected.id).maybeSingle()).data;
      setSelected((refreshed as GdprRequest) || null);
      const { data: eventRows } = await supabase
        .from("gdpr_request_events")
        .select("*")
        .eq("request_id", selected.id)
        .order("created_at", { ascending: true });
      setEvents((eventRows as EvidenceEvent[]) || []);
    } catch (err: unknown) {
      toast({
        title: "Action failed",
        description: err instanceof Error ? err.message : "Error",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  const sendCompletionEmail = async () => {
    if (!selected) return;
    setLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke("send-gdpr-completion-email", {
        body: { requestId: selected.id },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      toast({ title: "Completion email sent" });
    } catch (err: unknown) {
      toast({
        title: "Email failed",
        description: err instanceof Error ? err.message : "Check RESEND_API_KEY secret",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  const openLawfulBasisReport = async () => {
    if (!selected || !tenant || selected.request_type !== "lawful_basis") return;
    setLoading(true);
    try {
      const report = await buildLawfulBasisReport(supabase, {
        requestId: selected.id,
        requestType: selected.request_type,
        requesterEmail: selected.email,
        additionalText: selected.additional_text,
        subjectUserId: selected.user_id,
        companyName: tenant.company_name || tenant.id,
      });
      setLawfulReport(report);
      setLawfulSubject(
        `Your lawful basis / transparency request (${selected.id}) — fulfilled`,
      );
      setLawfulBody(
        [
          "Hello,",
          "",
          "Your lawful basis / transparency data request has been fulfilled.",
          "",
          `Request number: ${selected.id}`,
          `Request type: Lawful basis / transparency`,
          `Request details: ${selected.additional_text || "None provided"}`,
          "",
          'The attached PDF is marked "REQUEST FULFILLED" and explains the categories of personal data held, the lawful basis for each, where it came from, who it is shared with, and retention periods.',
          "",
          "If you did not make this request, contact your company administrator.",
        ].join("\n"),
      );
      setLawfulDialogOpen(true);
    } catch (err: unknown) {
      toast({
        title: "Report failed",
        description: err instanceof Error ? err.message : "Could not build report",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  const sendLawfulBasisReport = async () => {
    if (!selected || !lawfulReport) return;
    setLawfulSending(true);
    try {
      // PDF generated in memory at send time only — never uploaded to storage.
      const pdfBase64 = buildLawfulBasisReportPdfBase64(lawfulReport);
      const html = lawfulBody
        .split("\n")
        .map((line) => (line.trim() ? `<p>${line.replace(/</g, "&lt;")}</p>` : "<br/>"))
        .join("");

      const { data, error } = await supabase.functions.invoke("send-gdpr-lawful-basis-report", {
        body: {
          requestId: selected.id,
          pdfBase64,
          pdfFilename: `lawful-basis-report-${selected.id.slice(0, 8)}.pdf`,
          emailSubject: lawfulSubject,
          emailHtml: html,
        },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);

      toast({ title: "Report emailed", description: `Sent to ${selected.email} and marked fulfilled.` });
      setLawfulDialogOpen(false);
      setLawfulReport(null);
      await load();
      const refreshed = (
        await supabase.from("gdpr_requests").select("*").eq("id", selected.id).maybeSingle()
      ).data;
      setSelected((refreshed as GdprRequest) || null);
      const { data: eventRows } = await supabase
        .from("gdpr_request_events")
        .select("*")
        .eq("request_id", selected.id)
        .order("created_at", { ascending: true });
      setEvents((eventRows as EvidenceEvent[]) || []);
    } catch (err: unknown) {
      toast({
        title: "Send failed",
        description: err instanceof Error ? err.message : "Check BREVO_API_KEY and deploy send-gdpr-lawful-basis-report",
        variant: "destructive",
      });
    } finally {
      setLawfulSending(false);
    }
  };

  const openAccessPackage = async () => {
    if (!selected || !tenant || selected.request_type !== "access") return;
    setLoading(true);
    try {
      const pkg = await buildAccessPackage(supabase, {
        requestId: selected.id,
        requestType: selected.request_type,
        requesterEmail: selected.email,
        additionalText: selected.additional_text,
        subjectUserId: selected.user_id,
        companyName: tenant.company_name || tenant.id,
      });
      setAccessPackage(pkg);
      setAccessSubject(`Your access / copy of my data request (${selected.id}) — fulfilled`);
      setAccessBody(
        [
          "Hello,",
          "",
          "Your access / copy of my data request has been fulfilled.",
          "",
          `Request number: ${selected.id}`,
          `Request type: Access / copy of my data`,
          `Request details: ${selected.additional_text || "None provided"}`,
          "",
          'The attached PDF is marked "REQUEST FULFILLED" and contains a copy of the personal data held for you.',
          "",
          "If you did not make this request, contact your company administrator.",
        ].join("\n"),
      );
      setAccessDialogOpen(true);
    } catch (err: unknown) {
      toast({
        title: "Package failed",
        description: err instanceof Error ? err.message : "Could not build data package",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  const sendAccessPackage = async () => {
    if (!selected || !accessPackage) return;
    setAccessSending(true);
    try {
      // PDF generated in memory at send time only — never uploaded to storage.
      const pdfBase64 = buildAccessPackagePdfBase64(accessPackage);
      const html = accessBody
        .split("\n")
        .map((line) => (line.trim() ? `<p>${line.replace(/</g, "&lt;")}</p>` : "<br/>"))
        .join("");

      const { data, error } = await supabase.functions.invoke("send-gdpr-access-package", {
        body: {
          requestId: selected.id,
          pdfBase64,
          pdfFilename: `access-data-package-${selected.id.slice(0, 8)}.pdf`,
          emailSubject: accessSubject,
          emailHtml: html,
        },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);

      toast({ title: "Package emailed", description: `Sent to ${selected.email} and marked fulfilled.` });
      setAccessDialogOpen(false);
      setAccessPackage(null);
      await load();
      const refreshed = (
        await supabase.from("gdpr_requests").select("*").eq("id", selected.id).maybeSingle()
      ).data;
      setSelected((refreshed as GdprRequest) || null);
      const { data: eventRows } = await supabase
        .from("gdpr_request_events")
        .select("*")
        .eq("request_id", selected.id)
        .order("created_at", { ascending: true });
      setEvents((eventRows as EvidenceEvent[]) || []);
    } catch (err: unknown) {
      toast({
        title: "Send failed",
        description: err instanceof Error ? err.message : "Check BREVO_API_KEY and deploy send-gdpr-access-package",
        variant: "destructive",
      });
    } finally {
      setAccessSending(false);
    }
  };

  const openErasurePreflight = async () => {
    if (!selected || !tenant || selected.request_type !== "erasure") return;
    setLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke("execute-gdpr-erasure", {
        body: { requestId: selected.id, mode: "preflight" },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);

      const pf = data.preflight as ErasurePreflight;
      setErasurePreflight(pf);
      setErasureSubject(`Your Erasure (Delete Request) (${selected.id}) — fulfilled`);
      setErasureBody(
        [
          "Hello,",
          "",
          "Your Erasure (Delete Request) has been completed.",
          "",
          `Request number: ${selected.id}`,
          `Request type: Erasure (Delete Request)`,
          `Account track: ${pf.track === "active" ? "Active user" : "Inactive user"}`,
          "",
          'The attached PDF is marked "REQUEST FULFILLED" and summarizes what was anonymized, permanently deleted (including storage files and authentication credentials), and retained in anonymized form for 6-year UK tax compliance.',
          "",
          "This action is permanent and irreversible. Returning to the platform requires full re-onboarding. System backups roll off under our 90-day retention policy.",
        ].join("\n"),
      );
      setErasureDialogOpen(true);
    } catch (err: unknown) {
      toast({
        title: "Pre-flight failed",
        description: err instanceof Error ? err.message : "Could not load erasure pre-flight",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  const executeErasure = async () => {
    if (!selected || !erasurePreflight) return;
    setErasureExecuting(true);
    try {
      const pdfBase64 = buildErasureReportPdfBase64({
        requestId: selected.id,
        requesterEmail: selected.email,
        companyName: erasurePreflight.companyName,
        track: erasurePreflight.track,
        operatorId: erasurePreflight.operatorId,
        anonymizedEmail: erasurePreflight.anonymizedEmail ?? null,
        additionalText: selected.additional_text,
        generatedAt: new Date().toISOString(),
        anonymized: erasurePreflight.willAnonymize,
        deleted: erasurePreflight.willDelete,
        retained: erasurePreflight.willRetain,
        storageFiles: erasurePreflight.storageFiles,
        authHardDeleted: erasurePreflight.authWillDelete,
      });

      const html = erasureBody
        .split("\n")
        .map((line) => (line.trim() ? `<p>${line.replace(/</g, "&lt;")}</p>` : "<br/>"))
        .join("");

      const { data, error } = await supabase.functions.invoke("execute-gdpr-erasure", {
        body: {
          requestId: selected.id,
          mode: "execute",
          pdfBase64,
          pdfFilename: `erasure-confirmation-${selected.id.slice(0, 8)}.pdf`,
          emailSubject: erasureSubject,
          emailHtml: html,
        },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);

      toast({
        title: "Erasure completed",
        description: `Anonymized/deleted records, removed ${data.storageFilesDeleted ?? 0} file(s), and emailed ${selected.email}.`,
      });
      setErasureDialogOpen(false);
      setErasurePreflight(null);
      await load();
      const refreshed = (
        await supabase.from("gdpr_requests").select("*").eq("id", selected.id).maybeSingle()
      ).data;
      setSelected((refreshed as GdprRequest) || null);
      const { data: eventRows } = await supabase
        .from("gdpr_request_events")
        .select("*")
        .eq("request_id", selected.id)
        .order("created_at", { ascending: true });
      setEvents((eventRows as EvidenceEvent[]) || []);
    } catch (err: unknown) {
      toast({
        title: "Erasure failed",
        description: err instanceof Error ? err.message : "Check BREVO_API_KEY and deploy execute-gdpr-erasure",
        variant: "destructive",
      });
    } finally {
      setErasureExecuting(false);
    }
  };

  const openRestrictionResponse = () => {
    if (!selected || !tenant || selected.request_type !== "restriction") return;
    const companyName = tenant.company_name || "our company";
    setRestrictionSubject(`Your Restriction of Processing request (${selected.id})`);
    setRestrictionBody(
      [
        "Hello,",
        "",
        `Thank you for your restriction of processing request (Request ID: ${selected.id}).`,
        "",
        `Your personal data at ${companyName} is stored solely for payroll and administrative purposes. Access to your records is limited to authorized staff through row-level security policies, and no marketing or profiling is performed.`,
        "",
        "No changes have been made to your underlying records.",
        "",
        "If you would like your personal data removed entirely, you can raise an Erasure (Delete Request) at any time through the Data Request page.",
        "",
        "Kind regards,",
        companyName,
      ].join("\n"),
    );
    setRestrictionDialogOpen(true);
  };

  const sendRestrictionResponse = async () => {
    if (!selected) return;
    setRestrictionSending(true);
    try {
      const html = restrictionBody
        .split("\n")
        .map((line) => (line.trim() ? `<p>${line.replace(/</g, "&lt;")}</p>` : "<br/>"))
        .join("");

      const { data, error } = await supabase.functions.invoke("send-gdpr-restriction-response", {
        body: {
          requestId: selected.id,
          emailSubject: restrictionSubject,
          emailHtml: html,
        },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);

      toast({
        title: "Response sent",
        description: `Sent restriction response to ${selected.email} and marked fulfilled. No underlying records were modified.`,
      });
      setRestrictionDialogOpen(false);
      await load();
      const refreshed = (
        await supabase.from("gdpr_requests").select("*").eq("id", selected.id).maybeSingle()
      ).data;
      setSelected((refreshed as GdprRequest) || null);
      const { data: eventRows } = await supabase
        .from("gdpr_request_events")
        .select("*")
        .eq("request_id", selected.id)
        .order("created_at", { ascending: true });
      setEvents((eventRows as EvidenceEvent[]) || []);
    } catch (err: unknown) {
      toast({
        title: "Send failed",
        description:
          err instanceof Error
            ? err.message
            : "Check BREVO_API_KEY and deploy send-gdpr-restriction-response",
        variant: "destructive",
      });
    } finally {
      setRestrictionSending(false);
    }
  };

  const openPortabilityExport = async () => {
    if (!selected || !tenant || selected.request_type !== "portability") return;
    setLoading(true);
    try {
      const pkg = await buildPortabilityPackage(supabase, {
        requestId: selected.id,
        requesterEmail: selected.email,
        subjectUserId: selected.user_id,
        tenantId: tenant.id,
        companyName: tenant.company_name || tenant.id,
      });
      setPortabilityPackage(pkg);
      setPortabilitySubject(`Your Data Portability export (${selected.id}) — fulfilled`);
      setPortabilityBody(
        [
          "Hello,",
          "",
          `Your GDPR Data Portability request (${selected.id}) has been fulfilled.`,
          "",
          "Attached to this email are two files containing the personal data you directly provided to us (profile fields, uploaded document metadata, onboarding form responses, and messages you authored):",
          "1. A structured PDF summary marked REQUEST FULFILLED.",
          "2. A clean, machine-readable JSON file suitable for transferring to another data controller.",
          "",
          "System alerts, payslips, invoices, analytics, derived data, and internal admin notes are excluded from portability exports.",
          "",
          "Kind regards,",
          tenant.company_name || "Your company administrator",
        ].join("\n"),
      );
      setPortabilityDialogOpen(true);
    } catch (err: unknown) {
      toast({
        title: "Could not build portability export",
        description: err instanceof Error ? err.message : "Error",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  const sendPortabilityExport = async () => {
    if (!selected || !portabilityPackage) return;
    setPortabilitySending(true);
    try {
      const pdfBase64 = buildPortabilityReportPdfBase64(portabilityPackage);
      const jsonBase64 = buildPortabilityJsonBase64(portabilityPackage);
      const html = portabilityBody
        .split("\n")
        .map((line) => (line.trim() ? `<p>${line.replace(/</g, "&lt;")}</p>` : "<br/>"))
        .join("");

      const shortId = selected.id.slice(0, 8);
      const { data, error } = await supabase.functions.invoke("send-gdpr-portability-export", {
        body: {
          requestId: selected.id,
          pdfBase64,
          jsonBase64,
          pdfFilename: `portability-export-${shortId}.pdf`,
          jsonFilename: `portability-export-${shortId}.json`,
          emailSubject: portabilitySubject,
          emailHtml: html,
        },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);

      toast({
        title: "Portability export sent",
        description: `Sent structured PDF + JSON to ${selected.email} and marked fulfilled.`,
      });
      setPortabilityDialogOpen(false);
      setPortabilityPackage(null);
      await load();
      const refreshed = (
        await supabase.from("gdpr_requests").select("*").eq("id", selected.id).maybeSingle()
      ).data;
      setSelected((refreshed as GdprRequest) || null);
      const { data: eventRows } = await supabase
        .from("gdpr_request_events")
        .select("*")
        .eq("request_id", selected.id)
        .order("created_at", { ascending: true });
      setEvents((eventRows as EvidenceEvent[]) || []);
    } catch (err: unknown) {
      toast({
        title: "Send failed",
        description:
          err instanceof Error
            ? err.message
            : "Check BREVO_API_KEY and deploy send-gdpr-portability-export",
        variant: "destructive",
      });
    } finally {
      setPortabilitySending(false);
    }
  };

  const openObjectionResponse = async () => {
    if (!selected || !tenant || selected.request_type !== "objection") return;
    setLoading(true);
    try {
      const companyName = tenant.company_name || tenant.id;
      const pkg = await buildObjectionPackage(supabase, {
        requestId: selected.id,
        requesterEmail: selected.email,
        additionalText: selected.additional_text,
        subjectUserId: selected.user_id,
        tenantId: tenant.id,
        companyName,
      });
      setObjectionPackage(pkg);
      setObjectionSubject(`Your Objection to Processing request (${selected.id}) — fulfilled`);
      setObjectionBody(
        [
          "Hello,",
          "",
          `We formally acknowledge your Objection to Processing request under Article 21 of the UK GDPR (Request ID: ${selected.id}).`,
          "",
          `We confirm that ${companyName} does not use your personal data for profiling, automated decision-making, or direct marketing. Your personal data is stored solely for payroll, operational administration, and statutory record-keeping, with access restricted to authorized staff via row-level security policies.`,
          "",
          "No changes have been made to your underlying records. Attached are a structured PDF report and a machine-readable JSON copy summarizing this confirmation and the user-provided data held on record.",
          "",
          "If you would like your personal data removed entirely, you can submit an Erasure (Delete Request) at any time through the Data Request page.",
          "",
          "Kind regards,",
          companyName,
        ].join("\n"),
      );
      setObjectionDialogOpen(true);
    } catch (err: unknown) {
      toast({
        title: "Could not build objection response",
        description: err instanceof Error ? err.message : "Error",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  const sendObjectionResponse = async () => {
    if (!selected || !objectionPackage) return;
    setObjectionSending(true);
    try {
      const pdfBase64 = buildObjectionReportPdfBase64(objectionPackage);
      const jsonBase64 = buildObjectionJsonBase64(objectionPackage);
      const html = objectionBody
        .split("\n")
        .map((line) => (line.trim() ? `<p>${line.replace(/</g, "&lt;")}</p>` : "<br/>"))
        .join("");

      const shortId = selected.id.slice(0, 8);
      const { data, error } = await supabase.functions.invoke("send-gdpr-objection-response", {
        body: {
          requestId: selected.id,
          pdfBase64,
          jsonBase64,
          pdfFilename: `objection-response-${shortId}.pdf`,
          jsonFilename: `objection-response-${shortId}.json`,
          emailSubject: objectionSubject,
          emailHtml: html,
        },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);

      toast({
        title: "Objection response sent",
        description: `Sent Article 21 PDF + JSON response to ${selected.email} and marked fulfilled. No underlying records were modified.`,
      });
      setObjectionDialogOpen(false);
      setObjectionPackage(null);
      await load();
      const refreshed = (
        await supabase.from("gdpr_requests").select("*").eq("id", selected.id).maybeSingle()
      ).data;
      setSelected((refreshed as GdprRequest) || null);
      const { data: eventRows } = await supabase
        .from("gdpr_request_events")
        .select("*")
        .eq("request_id", selected.id)
        .order("created_at", { ascending: true });
      setEvents((eventRows as EvidenceEvent[]) || []);
    } catch (err: unknown) {
      toast({
        title: "Send failed",
        description:
          err instanceof Error
            ? err.message
            : "Check BREVO_API_KEY and deploy send-gdpr-objection-response",
        variant: "destructive",
      });
    } finally {
      setObjectionSending(false);
    }
  };

  const buildBreachDraftBody = (
    outcome: BreachOutcome,
    reqId: string,
    companyName: string,
    opts?: {
      summary?: string;
      categories?: string;
      containment?: string;
      icoStatus?: BreachIcoStatus;
      icoRef?: string;
      recommended?: string;
    },
  ) => {
    if (outcome === "no_breach") {
      return [
        "Hello,",
        "",
        `Thank you for your breach notification enquiry (Request ID: ${reqId}).`,
        "",
        `We have reviewed the security, access, and audit logs for ${companyName} and confirm that no personal data breach involving your records has been identified.`,
        "",
        "Your personal data is protected by row-level security policies that restrict access to authorized staff only. Because no reportable breach occurred, no notification to the ICO under Article 33 of the UK GDPR was required.",
        "",
        "If you have a specific concern (such as a suspicious message or suspected unauthorized access), please reply with details so we can investigate immediately. You also have the right to contact the Information Commissioner's Office (ICO) at ico.org.uk.",
        "",
        "Kind regards,",
        companyName,
      ].join("\n");
    }

    const icoLine =
      opts?.icoStatus === "reported_to_ico"
        ? `ICO notification status: Reported to the ICO under Article 33${opts.icoRef ? ` (Reference: ${opts.icoRef})` : ""}.`
        : opts?.icoStatus === "under_assessment"
          ? "ICO notification status: Under 72-hour Article 33 assessment."
          : "ICO notification status: Assessed as not requiring ICO notification.";

    return [
      "Hello,",
      "",
      `We are writing under Article 34 of the UK GDPR in response to your breach notification enquiry (Request ID: ${reqId}).`,
      "",
      `Incident summary & discovery date: ${opts?.summary || "[Enter incident summary and discovery date]"}`,
      `Categories of personal data affected: ${opts?.categories || "[Enter affected data categories]"}`,
      `Containment & remediation steps taken: ${opts?.containment || "[Enter containment and mitigation steps]"}`,
      icoLine,
      `Recommended steps for you: ${opts?.recommended || "We recommend resetting your password and remaining alert for unexpected emails or messages."}`,
      "",
      "Please reply to this email if you have any questions. You also have the right to contact the Information Commissioner's Office (ICO) at ico.org.uk.",
      "",
      "Kind regards,",
      companyName,
    ].join("\n");
  };

  const openBreachResponse = () => {
    if (!selected || !tenant || selected.request_type !== "breach_notification") return;
    const companyName = tenant.company_name || "our company";
    setBreachOutcome("no_breach");
    setBreachIcoStatus("not_required");
    setBreachIcoRef("");
    setBreachSummary("");
    setBreachDataCategories("");
    setBreachContainment("");
    setBreachRecommendedSteps("");
    setBreachSubject(`Your Breach Notification Enquiry (${selected.id}) — fulfilled`);
    setBreachBody(buildBreachDraftBody("no_breach", selected.id, companyName));
    setBreachDialogOpen(true);
  };

  const handleBreachOutcomeChange = (next: BreachOutcome) => {
    setBreachOutcome(next);
    const nextIco: BreachIcoStatus = next === "no_breach" ? "not_required" : "under_assessment";
    setBreachIcoStatus(nextIco);
    if (selected && tenant) {
      setBreachBody(
        buildBreachDraftBody(next, selected.id, tenant.company_name || "our company", {
          summary: breachSummary,
          categories: breachDataCategories,
          containment: breachContainment,
          icoStatus: nextIco,
          icoRef: breachIcoRef,
          recommended: breachRecommendedSteps,
        }),
      );
    }
  };

  const sendBreachResponse = async () => {
    if (!selected || !tenant) return;
    setBreachSending(true);
    try {
      const pdfBase64 = buildBreachReportPdfBase64({
        requestId: selected.id,
        requesterEmail: selected.email,
        companyName: tenant.company_name || tenant.id,
        outcome: breachOutcome,
        icoStatus: breachIcoStatus,
        icoReference: breachIcoRef.trim() || null,
        breachSummary: breachSummary.trim() || null,
        dataCategoriesAffected: breachDataCategories.trim() || null,
        containmentSteps: breachContainment.trim() || null,
        recommendedSteps: breachRecommendedSteps.trim() || null,
        additionalText: selected.additional_text,
        generatedAt: new Date().toISOString(),
      });
      const html = breachBody
        .split("\n")
        .map((line) => (line.trim() ? `<p>${line.replace(/</g, "&lt;")}</p>` : "<br/>"))
        .join("");

      const { data, error } = await supabase.functions.invoke("send-gdpr-breach-response", {
        body: {
          requestId: selected.id,
          pdfBase64,
          pdfFilename: `breach-response-${selected.id.slice(0, 8)}.pdf`,
          emailSubject: breachSubject,
          emailHtml: html,
          outcome: breachOutcome,
          icoStatus: breachIcoStatus,
        },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);

      toast({
        title: "Breach response sent",
        description: `Sent Article 33–34 response PDF to ${selected.email} and marked fulfilled. No underlying records were modified.`,
      });
      setBreachDialogOpen(false);
      await load();
      const refreshed = (
        await supabase.from("gdpr_requests").select("*").eq("id", selected.id).maybeSingle()
      ).data;
      setSelected((refreshed as GdprRequest) || null);
      const { data: eventRows } = await supabase
        .from("gdpr_request_events")
        .select("*")
        .eq("request_id", selected.id)
        .order("created_at", { ascending: true });
      setEvents((eventRows as EvidenceEvent[]) || []);
    } catch (err: unknown) {
      toast({
        title: "Send failed",
        description:
          err instanceof Error
            ? err.message
            : "Check BREVO_API_KEY and deploy send-gdpr-breach-response",
        variant: "destructive",
      });
    } finally {
      setBreachSending(false);
    }
  };

  return (
    <AuthGuard allowedRoles={["admin"]}>
      <div className="mx-auto w-full max-w-6xl min-w-0 space-y-6 overflow-x-hidden p-4 md:p-6">
        <div className="min-w-0">
          <h1 className="break-words text-2xl font-bold md:text-3xl">Data Requests</h1>
          <p className="break-words text-muted-foreground">
            GDPR requests for {tenant?.company_name || "your tenant"} only.
          </p>
        </div>

        <Card className="min-w-0 overflow-hidden">
          <CardHeader className="flex flex-row items-start justify-between gap-2 space-y-0">
            <div>
              <CardTitle>Inbox</CardTitle>
              <CardDescription>{loading ? "Loading…" : `${rows.length} request(s)`}</CardDescription>
            </div>
            <button
              type="button"
              disabled={clearingTokens}
              onClick={() => void clearExpiredTokens()}
              className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground disabled:opacity-50"
            >
              {clearingTokens ? "Clearing…" : "Clear expired tokens"}
            </button>
          </CardHeader>
          <CardContent className="min-w-0 px-2 sm:px-6">
            <div className="w-full max-w-full overflow-x-auto">
              <Table className="min-w-[36rem]">
                <TableHeader>
                  <TableRow>
                    <TableHead>Created</TableHead>
                    <TableHead>Email</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((r) => (
                    <TableRow
                      key={r.id}
                      className="cursor-pointer"
                      onClick={() => setSelected(r)}
                      data-state={selected?.id === r.id ? "selected" : undefined}
                    >
                      <TableCell className="whitespace-nowrap text-sm">
                        {new Date(r.created_at).toLocaleString()}
                      </TableCell>
                      <TableCell className="max-w-[12rem] break-all sm:max-w-none">{r.email}</TableCell>
                      <TableCell className="break-words">{TYPE_LABELS[r.request_type] || r.request_type}</TableCell>
                      <TableCell>
                        <Badge variant="outline">{r.status}</Badge>
                      </TableCell>
                    </TableRow>
                  ))}
                  {rows.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={4} className="text-muted-foreground">
                        No requests yet.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>

        {selected && (
          <Card className="min-w-0 overflow-hidden">
            <CardHeader className="min-w-0">
              <CardTitle className="break-words">
                {TYPE_LABELS[selected.request_type] || selected.request_type}
              </CardTitle>
              <CardDescription className="break-words">
                {selected.email} · {selected.status}
                {selected.additional_text ? ` · Note: ${selected.additional_text}` : ""}
              </CardDescription>
            </CardHeader>
            <CardContent className="min-w-0 space-y-4">
              {selected.request_type === "access" && (
                <div className="space-y-2">
                  <p className="break-words text-sm text-muted-foreground">
                    Build a copy of this person&apos;s personal data, preview the reply (email is taken from the
                    request), then send. The PDF is built at send time only and is not stored.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      className="w-full sm:w-auto"
                      disabled={loading || selected.status === "fulfilled"}
                      onClick={() => void openAccessPackage()}
                    >
                      Build data package
                    </Button>
                    <Button
                      className="w-full sm:w-auto"
                      variant="outline"
                      disabled={loading}
                      onClick={() => invokeFulfill("export")}
                    >
                      Download JSON export
                    </Button>
                  </div>
                </div>
              )}

              {selected.request_type === "portability" && (
                <div className="space-y-2">
                  <p className="break-words text-sm text-muted-foreground">
                    Build a GDPR Article 20 portability export containing only data personally
                    provided by the driver (profile fields, uploaded document metadata, onboarding
                    responses, and driver-authored messages). Preview and send both the structured
                    PDF and machine-readable JSON; driver data stays read-only.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      className="w-full sm:w-auto"
                      disabled={loading || selected.status === "fulfilled"}
                      onClick={() => void openPortabilityExport()}
                    >
                      Build portability export
                    </Button>
                    <Button
                      className="w-full sm:w-auto"
                      variant="outline"
                      disabled={loading}
                      onClick={() => invokeFulfill("export")}
                    >
                      Download JSON export
                    </Button>
                  </div>
                </div>
              )}

              {selected.request_type === "erasure" && (
                <div className="space-y-2">
                  <p className="break-words text-sm text-muted-foreground">
                    Inspect the pre-flight breakdown (what will be anonymized vs deleted vs retained for
                    6-year UK tax compliance) before permanently executing erasure and emailing confirmation.
                  </p>
                  <Button
                    className="w-full sm:w-auto"
                    variant="destructive"
                    disabled={loading || selected.status === "fulfilled"}
                    onClick={() => void openErasurePreflight()}
                  >
                    Review erasure plan
                  </Button>
                </div>
              )}

              {selected.request_type === "rectification" && (
                <div className="w-full max-w-md min-w-0 space-y-3">
                  <p className="text-sm text-muted-foreground">Edit the linked driver profile, then save.</p>
                  {(
                    [
                      ["first_name", "First name"],
                      ["surname", "Surname"],
                      ["email", "Email"],
                      ["contact_phone", "Phone"],
                      ["address_line_1", "Address line 1"],
                      ["postcode", "Postcode"],
                    ] as const
                  ).map(([key, label]) => (
                    <div key={key} className="min-w-0 space-y-1">
                      <Label htmlFor={key}>{label}</Label>
                      <Input
                        id={key}
                        className="w-full min-w-0"
                        value={profileEdit[key]}
                        onChange={(e) => setProfileEdit((p) => ({ ...p, [key]: e.target.value }))}
                      />
                    </div>
                  ))}
                  <Button
                    className="w-full sm:w-auto"
                    disabled={loading}
                    onClick={() => invokeFulfill("rectify", { profilePatch: profileEdit })}
                  >
                    Save rectification
                  </Button>
                </div>
              )}

              {selected.request_type === "lawful_basis" && (
                <div className="space-y-2">
                  <p className="break-words text-sm text-muted-foreground">
                    Run the transparency report for this person, preview the reply (email is taken from the
                    request), then send. The PDF is built at send time only and is not stored.
                  </p>
                  <Button
                    className="w-full sm:w-auto"
                    disabled={loading || selected.status === "fulfilled"}
                    onClick={() => void openLawfulBasisReport()}
                  >
                    Run report
                  </Button>
                </div>
              )}

              {selected.request_type === "restriction" && (
                <div className="space-y-2">
                  <p className="break-words text-sm text-muted-foreground">
                    No underlying data record is modified for restriction of processing requests.
                    Review the auto-drafted response email (explaining payroll/admin-only storage,
                    RLS access controls, no marketing or profiling, and how to raise an erasure
                    request if desired), then send.
                  </p>
                  <Button
                    className="w-full sm:w-auto"
                    disabled={loading || selected.status === "fulfilled"}
                    onClick={openRestrictionResponse}
                  >
                    Review &amp; send response
                  </Button>
                </div>
              )}

              {selected.request_type === "objection" && (
                <div className="space-y-2">
                  <p className="break-words text-sm text-muted-foreground">
                    Formally acknowledge this Article 21 objection and confirm that no profiling,
                    automated decision-making, or direct marketing is performed. Review and send the
                    PDF report and machine-readable JSON; no underlying user records are modified.
                  </p>
                  <Button
                    className="w-full sm:w-auto"
                    disabled={loading || selected.status === "fulfilled"}
                    onClick={() => void openObjectionResponse()}
                  >
                    Review &amp; send objection response
                  </Button>
                </div>
              )}

              {selected.request_type === "breach_notification" && (
                <div className="space-y-2">
                  <p className="break-words text-sm text-muted-foreground">
                    Review your security and access logs, then choose whether a breach was
                    identified (UK GDPR Articles 33–34) and send the response PDF. No underlying
                    user records are modified.
                  </p>
                  <Button
                    className="w-full sm:w-auto"
                    disabled={loading || selected.status === "fulfilled"}
                    onClick={openBreachResponse}
                  >
                    Review &amp; send breach response
                  </Button>
                </div>
              )}

              <div className="flex flex-wrap gap-2 pt-2">
                <Button
                  className="w-full sm:w-auto"
                  variant="secondary"
                  disabled={loading || selected.status === "fulfilled"}
                  onClick={() => invokeFulfill("mark_fulfilled")}
                >
                  Mark fulfilled + email
                </Button>
                <Button
                  className="w-full sm:w-auto"
                  variant="outline"
                  disabled={loading || selected.status === "rejected"}
                  onClick={() => invokeFulfill("mark_rejected")}
                >
                  Mark rejected + email
                </Button>
                <Button className="w-full sm:w-auto" variant="ghost" disabled={loading} onClick={sendCompletionEmail}>
                  Resend completion email
                </Button>
                <Button className="w-full sm:w-auto" disabled={loading} onClick={() => void downloadEvidencePdf()}>
                  Download evidence PDF
                </Button>
              </div>

              <div className="min-w-0 space-y-2">
                <Label>Phase log</Label>
                {events.length === 0 ? (
                  <p className="break-words text-sm text-muted-foreground">
                    No audit events yet. Apply <code className="break-all">06_gdpr_request_events.sql</code> and redeploy
                    edge functions so new actions are recorded.
                  </p>
                ) : (
                  <div className="w-full max-w-full overflow-x-auto">
                    <Table className="min-w-[32rem]">
                      <TableHeader>
                        <TableRow>
                          <TableHead>When</TableHead>
                          <TableHead>Action</TableHead>
                          <TableHead>Phase</TableHead>
                          <TableHead>Who</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {events.map((ev) => (
                          <TableRow key={ev.id}>
                            <TableCell className="whitespace-nowrap text-xs">
                              {new Date(ev.created_at).toLocaleString()}
                            </TableCell>
                            <TableCell className="break-words text-xs">{ev.action || ev.event_type}</TableCell>
                            <TableCell className="break-words text-xs">
                              {ev.from_status || "—"} → {ev.to_status || "—"}
                            </TableCell>
                            <TableCell className="min-w-0 text-xs">
                              <span className="break-all">{ev.actor_email || "—"}</span>
                              {ev.actor_user_id ? (
                                <span className="block break-all text-[10px] text-muted-foreground">{ev.actor_user_id}</span>
                              ) : null}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </div>

              <Textarea
                readOnly
                value={JSON.stringify(selected, null, 2)}
                className="h-40 w-full min-w-0 max-w-full overflow-x-auto font-mono text-xs"
              />
            </CardContent>
          </Card>
        )}

        <Dialog open={lawfulDialogOpen} onOpenChange={setLawfulDialogOpen}>
          <DialogContent className="max-h-[90vh] w-[min(100vw-1.5rem,42rem)] max-w-2xl overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Lawful basis / transparency report</DialogTitle>
              <DialogDescription>
                Review the categories held, then send the fulfilled PDF to the requester. Nothing is stored.
              </DialogDescription>
            </DialogHeader>

            {lawfulReport && (
              <div className="space-y-4">
                <div className="w-full max-w-full overflow-x-auto rounded-md border">
                  <Table className="min-w-[28rem]">
                    <TableHeader>
                      <TableRow>
                        <TableHead>Category</TableHead>
                        <TableHead>Held?</TableHead>
                        <TableHead>Lawful basis</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {lawfulReport.categories.map((c) => (
                        <TableRow key={c.category}>
                          <TableCell className="text-xs font-medium">{c.category}</TableCell>
                          <TableCell className="text-xs">
                            <Badge variant={c.held ? "default" : "outline"}>{c.held ? "Yes" : "No"}</Badge>
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground">{c.lawfulBasis}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>

                <div className="space-y-1">
                  <Label htmlFor="lawful-to">To (from request)</Label>
                  <Input id="lawful-to" readOnly value={selected?.email || ""} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="lawful-subject">Subject</Label>
                  <Input
                    id="lawful-subject"
                    value={lawfulSubject}
                    onChange={(e) => setLawfulSubject(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="lawful-body">Email body (includes request number and details)</Label>
                  <Textarea
                    id="lawful-body"
                    className="min-h-[10rem]"
                    value={lawfulBody}
                    onChange={(e) => setLawfulBody(e.target.value)}
                  />
                </div>
                <p className="text-xs text-muted-foreground">
                  On send: PDF is generated in memory (marked REQUEST FULFILLED), attached to this email,
                  request status becomes <code>fulfilled</code>, and the phase log records who sent it and when.
                </p>
              </div>
            )}

            <DialogFooter className="gap-2 sm:gap-0">
              <Button variant="outline" disabled={lawfulSending} onClick={() => setLawfulDialogOpen(false)}>
                Cancel
              </Button>
              <Button disabled={lawfulSending || !lawfulReport} onClick={() => void sendLawfulBasisReport()}>
                {lawfulSending ? "Sending…" : "Send report & mark fulfilled"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={accessDialogOpen} onOpenChange={setAccessDialogOpen}>
          <DialogContent className="max-h-[90vh] w-[min(100vw-1.5rem,42rem)] max-w-2xl overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Access / copy of my data</DialogTitle>
              <DialogDescription>
                Review the personal data package, then send the fulfilled PDF to the requester. Nothing is stored.
              </DialogDescription>
            </DialogHeader>

            {accessPackage && (
              <div className="space-y-4">
                <div className="w-full max-w-full overflow-x-auto rounded-md border">
                  <Table className="min-w-[28rem]">
                    <TableHeader>
                      <TableRow>
                        <TableHead>Section</TableHead>
                        <TableHead>Table</TableHead>
                        <TableHead>Rows</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {accessPackage.sections.map((s) => (
                        <TableRow key={`${s.schemaTable}-${s.title}`}>
                          <TableCell className="text-xs font-medium">{s.title}</TableCell>
                          <TableCell className="text-xs text-muted-foreground">{s.schemaTable}</TableCell>
                          <TableCell className="text-xs">{s.rowCount}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>

                <div className="space-y-1">
                  <Label htmlFor="access-to">To (from request)</Label>
                  <Input id="access-to" readOnly value={selected?.email || ""} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="access-subject">Subject</Label>
                  <Input
                    id="access-subject"
                    value={accessSubject}
                    onChange={(e) => setAccessSubject(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="access-body">Email body (includes request number and details)</Label>
                  <Textarea
                    id="access-body"
                    className="min-h-[10rem]"
                    value={accessBody}
                    onChange={(e) => setAccessBody(e.target.value)}
                  />
                </div>
                <p className="text-xs text-muted-foreground">
                  On send: PDF is generated in memory (marked REQUEST FULFILLED), attached to this email,
                  request status becomes <code>fulfilled</code>, and the phase log records who sent it and when.
                </p>
              </div>
            )}

            <DialogFooter className="gap-2 sm:gap-0">
              <Button variant="outline" disabled={accessSending} onClick={() => setAccessDialogOpen(false)}>
                Cancel
              </Button>
              <Button disabled={accessSending || !accessPackage} onClick={() => void sendAccessPackage()}>
                {accessSending ? "Sending…" : "Send package & mark fulfilled"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={erasureDialogOpen} onOpenChange={setErasureDialogOpen}>
          <DialogContent className="max-h-[90vh] w-[min(100vw-1.5rem,46rem)] max-w-3xl overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Erasure (Delete Request) — Pre-flight review</DialogTitle>
              <DialogDescription>
                Verify what will be anonymized, permanently deleted, and retained before confirming.
                Anonymization and Auth hard-delete are one-way and irreversible.
              </DialogDescription>
            </DialogHeader>

            {erasurePreflight && (
              <div className="space-y-4">
                <div className="rounded-md border border-yellow-400 bg-yellow-50 px-3 py-2 text-xs text-yellow-950">
                  <strong>Irreversible action:</strong> Once executed, the profile status is set to{" "}
                  <code>deleted</code> (terminal, cannot be reactivated; <code>active = false</code>),
                  personal data is one-way anonymized to <code>deleted user deleted user</code> (
                  <code>{erasurePreflight.anonymizedEmail || "deletedN@dsp.com"}</code>), address/NI/passport/licence
                  fields are scrubbed to standard placeholders, storage files are removed, and Auth
                  credentials are hard-deleted as the final step.
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <Badge variant={erasurePreflight.track === "active" ? "destructive" : "secondary"}>
                    Track: {erasurePreflight.track === "active" ? "Active user" : "Inactive user"}
                  </Badge>
                  <Badge variant="outline">
                    Operator ID: {erasurePreflight.operatorId || "None"}
                  </Badge>
                  <Badge variant="outline">
                    Auth account: {erasurePreflight.authWillDelete ? "Will hard-delete" : "None linked"}
                  </Badge>
                  <Badge variant="outline">
                    Storage files: {erasurePreflight.storageFiles.length}
                  </Badge>
                </div>

                <div className="space-y-3">
                  <div>
                    <Label className="text-xs font-semibold">Will be anonymized (one-way)</Label>
                    <div className="mt-1 w-full max-w-full overflow-x-auto rounded-md border">
                      <Table className="min-w-[24rem]">
                        <TableHeader>
                          <TableRow>
                            <TableHead>Target</TableHead>
                            <TableHead>Rows</TableHead>
                            <TableHead>Detail</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {erasurePreflight.willAnonymize.length > 0 ? (
                            erasurePreflight.willAnonymize.map((item) => (
                              <TableRow key={`anon-${item.target}`}>
                                <TableCell className="text-xs font-medium">{item.target}</TableCell>
                                <TableCell className="text-xs">{item.count}</TableCell>
                                <TableCell className="text-xs text-muted-foreground">{item.detail}</TableCell>
                              </TableRow>
                            ))
                          ) : (
                            <TableRow>
                              <TableCell colSpan={3} className="text-xs text-muted-foreground">
                                None
                              </TableCell>
                            </TableRow>
                          )}
                        </TableBody>
                      </Table>
                    </div>
                  </div>

                  <div>
                    <Label className="text-xs font-semibold">Will be permanently deleted</Label>
                    <div className="mt-1 w-full max-w-full overflow-x-auto rounded-md border">
                      <Table className="min-w-[24rem]">
                        <TableHeader>
                          <TableRow>
                            <TableHead>Target</TableHead>
                            <TableHead>Count</TableHead>
                            <TableHead>Detail</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {erasurePreflight.willDelete.map((item) => (
                            <TableRow key={`del-${item.target}`}>
                              <TableCell className="text-xs font-medium">{item.target}</TableCell>
                              <TableCell className="text-xs">{item.count}</TableCell>
                              <TableCell className="text-xs text-muted-foreground">{item.detail}</TableCell>
                            </TableRow>
                          ))}
                          <TableRow>
                            <TableCell className="text-xs font-medium">Storage buckets</TableCell>
                            <TableCell className="text-xs">{erasurePreflight.storageFiles.length}</TableCell>
                            <TableCell className="text-xs text-muted-foreground">
                              {erasurePreflight.storageFiles.length > 0
                                ? erasurePreflight.storageFiles
                                    .slice(0, 5)
                                    .map((f) => `${f.bucket}/${f.path}`)
                                    .join(", ") +
                                  (erasurePreflight.storageFiles.length > 5
                                    ? ` (+${erasurePreflight.storageFiles.length - 5} more)`
                                    : "")
                                : "No personal files in storage"}
                            </TableCell>
                          </TableRow>
                          <TableRow>
                            <TableCell className="text-xs font-medium">auth.users</TableCell>
                            <TableCell className="text-xs">{erasurePreflight.authWillDelete ? 1 : 0}</TableCell>
                            <TableCell className="text-xs text-muted-foreground">
                              {erasurePreflight.authWillDelete
                                ? "Hard-deleted as final step after anonymization and bucket cleanup"
                                : "No auth user linked"}
                            </TableCell>
                          </TableRow>
                        </TableBody>
                      </Table>
                    </div>
                  </div>

                  <div>
                    <Label className="text-xs font-semibold">Will be retained (6-year UK tax / statutory)</Label>
                    <div className="mt-1 w-full max-w-full overflow-x-auto rounded-md border">
                      <Table className="min-w-[24rem]">
                        <TableHeader>
                          <TableRow>
                            <TableHead>Target</TableHead>
                            <TableHead>Rows</TableHead>
                            <TableHead>Reason</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {erasurePreflight.willRetain.length > 0 ? (
                            erasurePreflight.willRetain.map((item) => (
                              <TableRow key={`ret-${item.target}`}>
                                <TableCell className="text-xs font-medium">{item.target}</TableCell>
                                <TableCell className="text-xs">{item.count}</TableCell>
                                <TableCell className="text-xs text-muted-foreground">{item.detail}</TableCell>
                              </TableRow>
                            ))
                          ) : (
                            <TableRow>
                              <TableCell colSpan={3} className="text-xs text-muted-foreground">
                                No statutory financial or incident rows linked
                              </TableCell>
                            </TableRow>
                          )}
                        </TableBody>
                      </Table>
                    </div>
                  </div>
                </div>

                <div className="space-y-1">
                  <Label htmlFor="erasure-to">Confirmation email To (from request)</Label>
                  <Input id="erasure-to" readOnly value={selected?.email || ""} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="erasure-subject">Subject</Label>
                  <Input
                    id="erasure-subject"
                    value={erasureSubject}
                    onChange={(e) => setErasureSubject(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="erasure-body">Email body</Label>
                  <Textarea
                    id="erasure-body"
                    className="min-h-[9rem]"
                    value={erasureBody}
                    onChange={(e) => setErasureBody(e.target.value)}
                  />
                </div>
                <p className="text-xs text-muted-foreground">
                  On confirm: anonymizes personal data, deletes each storage file with an individual
                  audit entry, hard-deletes Auth last, sends the in-memory REQUEST FULFILLED PDF, and
                  marks the request <code>fulfilled</code>.
                </p>
              </div>
            )}

            <DialogFooter className="gap-2 sm:gap-0">
              <Button variant="outline" disabled={erasureExecuting} onClick={() => setErasureDialogOpen(false)}>
                Cancel
              </Button>
              <Button
                variant="destructive"
                disabled={erasureExecuting || !erasurePreflight}
                onClick={() => void executeErasure()}
              >
                {erasureExecuting ? "Executing erasure…" : "Confirm erasure & send email"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={restrictionDialogOpen} onOpenChange={setRestrictionDialogOpen}>
          <DialogContent className="max-h-[90vh] w-[min(100vw-1.5rem,42rem)] max-w-2xl overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Restriction of processing — Response email</DialogTitle>
              <DialogDescription>
                Review the auto-drafted response before sending. Sending this email marks the
                request fulfilled and does not modify any underlying user records.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-3">
              <div className="space-y-1">
                <Label htmlFor="restriction-to">To (from request)</Label>
                <Input id="restriction-to" readOnly value={selected?.email || ""} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="restriction-subject">Subject</Label>
                <Input
                  id="restriction-subject"
                  value={restrictionSubject}
                  onChange={(e) => setRestrictionSubject(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="restriction-body">Email body</Label>
                <Textarea
                  id="restriction-body"
                  className="min-h-[14rem]"
                  value={restrictionBody}
                  onChange={(e) => setRestrictionBody(e.target.value)}
                />
              </div>
            </div>

            <DialogFooter className="gap-2 sm:gap-0">
              <Button
                variant="outline"
                disabled={restrictionSending}
                onClick={() => setRestrictionDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button
                disabled={restrictionSending}
                onClick={() => void sendRestrictionResponse()}
              >
                {restrictionSending ? "Sending…" : "Send email & mark fulfilled"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={portabilityDialogOpen} onOpenChange={setPortabilityDialogOpen}>
          <DialogContent className="max-h-[90vh] w-[min(100vw-1.5rem,46rem)] max-w-3xl overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Data Portability Export — Preview &amp; Send</DialogTitle>
              <DialogDescription>
                Review the user-provided data before sending. Both a structured PDF and a
                machine-readable JSON file are generated in memory and attached to the email;
                driver data is not modified.
              </DialogDescription>
            </DialogHeader>

            {portabilityPackage && (
              <div className="space-y-4">
                <div className="rounded-md border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                  {portabilityPackage.scopeNote}
                </div>

                <div className="flex flex-wrap gap-2 text-xs">
                  <Badge variant="outline">
                    Profile fields: {portabilityPackage.profileFields.length}
                  </Badge>
                  <Badge variant="outline">
                    Uploaded docs: {portabilityPackage.uploadedDocuments.length}
                  </Badge>
                  <Badge variant="outline">
                    Onboarding forms: {portabilityPackage.onboardingResponses.length}
                  </Badge>
                  <Badge variant="outline">
                    Driver messages: {portabilityPackage.authoredMessages.length}
                  </Badge>
                </div>

                <div className="space-y-2">
                  <Label className="text-xs font-semibold">Included user-provided profile fields</Label>
                  <div className="max-h-40 overflow-y-auto rounded-md border">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Field</TableHead>
                          <TableHead>Value</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {portabilityPackage.profileFields.length > 0 ? (
                          portabilityPackage.profileFields.map((p) => (
                            <TableRow key={p.field}>
                              <TableCell className="text-xs font-medium">{p.field}</TableCell>
                              <TableCell className="text-xs">{p.value}</TableCell>
                            </TableRow>
                          ))
                        ) : (
                          <TableRow>
                            <TableCell colSpan={2} className="text-xs text-muted-foreground">
                              No user-provided profile fields found
                            </TableCell>
                          </TableRow>
                        )}
                      </TableBody>
                    </Table>
                  </div>
                </div>

                <div className="space-y-1">
                  <Label htmlFor="portability-to">To (from request)</Label>
                  <Input id="portability-to" readOnly value={selected?.email || ""} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="portability-subject">Subject</Label>
                  <Input
                    id="portability-subject"
                    value={portabilitySubject}
                    onChange={(e) => setPortabilitySubject(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="portability-body">Email body</Label>
                  <Textarea
                    id="portability-body"
                    className="min-h-[10rem]"
                    value={portabilityBody}
                    onChange={(e) => setPortabilityBody(e.target.value)}
                  />
                </div>
                <p className="text-xs text-muted-foreground">
                  Attachments: <code>portability-export-{selected?.id.slice(0, 8)}.pdf</code> and{" "}
                  <code>portability-export-{selected?.id.slice(0, 8)}.json</code> (generated in
                  memory only). Sending marks the request <code>fulfilled</code>.
                </p>
              </div>
            )}

            <DialogFooter className="gap-2 sm:gap-0">
              <Button
                variant="outline"
                disabled={portabilitySending}
                onClick={() => setPortabilityDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button
                disabled={portabilitySending || !portabilityPackage}
                onClick={() => void sendPortabilityExport()}
              >
                {portabilitySending ? "Sending…" : "Send PDF + JSON & mark fulfilled"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={objectionDialogOpen} onOpenChange={setObjectionDialogOpen}>
          <DialogContent className="max-h-[90vh] w-[min(100vw-1.5rem,46rem)] max-w-3xl overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Objection to Processing (Article 21) — Preview &amp; Send</DialogTitle>
              <DialogDescription>
                Review the formal Article 21 response confirming no profiling or automated
                decision-making is performed. Both PDF and JSON are generated in memory; driver
                data is not modified.
              </DialogDescription>
            </DialogHeader>

            {objectionPackage && (
              <div className="space-y-4">
                <div className="rounded-md border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                  {objectionPackage.formalDetermination}
                </div>

                <div className="flex flex-wrap gap-2 text-xs">
                  <Badge variant="outline">Profiling: Not performed</Badge>
                  <Badge variant="outline">Automated decisions: Not performed</Badge>
                  <Badge variant="outline">Direct marketing: Not performed</Badge>
                  <Badge variant="outline">
                    Profile fields: {objectionPackage.profileFields.length}
                  </Badge>
                  <Badge variant="outline">
                    Uploaded docs: {objectionPackage.uploadedDocuments.length}
                  </Badge>
                </div>

                <div className="space-y-1">
                  <Label htmlFor="objection-to">To (from request)</Label>
                  <Input id="objection-to" readOnly value={selected?.email || ""} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="objection-subject">Subject</Label>
                  <Input
                    id="objection-subject"
                    value={objectionSubject}
                    onChange={(e) => setObjectionSubject(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="objection-body">Email body</Label>
                  <Textarea
                    id="objection-body"
                    className="min-h-[12rem]"
                    value={objectionBody}
                    onChange={(e) => setObjectionBody(e.target.value)}
                  />
                </div>
                <p className="text-xs text-muted-foreground">
                  Attachments: <code>objection-response-{selected?.id.slice(0, 8)}.pdf</code> and{" "}
                  <code>objection-response-{selected?.id.slice(0, 8)}.json</code> (generated in
                  memory only). Sending marks the request <code>fulfilled</code> and writes only
                  audit events.
                </p>
              </div>
            )}

            <DialogFooter className="gap-2 sm:gap-0">
              <Button
                variant="outline"
                disabled={objectionSending}
                onClick={() => setObjectionDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button
                disabled={objectionSending || !objectionPackage}
                onClick={() => void sendObjectionResponse()}
              >
                {objectionSending ? "Sending…" : "Send PDF + JSON & mark fulfilled"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={breachDialogOpen} onOpenChange={setBreachDialogOpen}>
          <DialogContent className="max-h-[90vh] w-[min(100vw-1.5rem,46rem)] max-w-3xl overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Breach Notification Enquiry (Articles 33–34) — Response</DialogTitle>
              <DialogDescription>
                Select the investigation outcome, review the drafted reply, and send with the
                in-memory REQUEST FULFILLED PDF. No driver records are modified.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-4">
              <div className="space-y-1.5">
                <Label>Investigation outcome</Label>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant={breachOutcome === "no_breach" ? "default" : "outline"}
                    onClick={() => handleBreachOutcomeChange("no_breach")}
                  >
                    No breach identified
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={breachOutcome === "breach_confirmed" ? "destructive" : "outline"}
                    onClick={() => handleBreachOutcomeChange("breach_confirmed")}
                  >
                    Breach confirmed / under investigation
                  </Button>
                </div>
              </div>

              {breachOutcome === "breach_confirmed" && (
                <div className="space-y-3 rounded-md border p-3">
                  <div className="space-y-1">
                    <Label htmlFor="breach-summary">Incident summary &amp; discovery date</Label>
                    <Input
                      id="breach-summary"
                      value={breachSummary}
                      onChange={(e) => setBreachSummary(e.target.value)}
                      placeholder="e.g. Unauthorized access detected on 2026-12-09..."
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="breach-categories">Categories of data affected</Label>
                    <Input
                      id="breach-categories"
                      value={breachDataCategories}
                      onChange={(e) => setBreachDataCategories(e.target.value)}
                      placeholder="e.g. Contact details, driving licence number..."
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="breach-containment">Containment &amp; remediation steps</Label>
                    <Input
                      id="breach-containment"
                      value={breachContainment}
                      onChange={(e) => setBreachContainment(e.target.value)}
                      placeholder="e.g. Revoked sessions, rotated keys, patched RLS..."
                    />
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                      <Label htmlFor="breach-ico">ICO notification status (Article 33)</Label>
                      <select
                        id="breach-ico"
                        className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                        value={breachIcoStatus}
                        onChange={(e) => setBreachIcoStatus(e.target.value as BreachIcoStatus)}
                      >
                        <option value="under_assessment">Under 72-hour assessment</option>
                        <option value="reported_to_ico">Reported to ICO</option>
                        <option value="not_required">Not required (low risk)</option>
                      </select>
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="breach-ico-ref">ICO reference (optional)</Label>
                      <Input
                        id="breach-ico-ref"
                        value={breachIcoRef}
                        onChange={(e) => setBreachIcoRef(e.target.value)}
                        placeholder="ICO case reference"
                      />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="breach-recommended">Recommended steps for the driver</Label>
                    <Input
                      id="breach-recommended"
                      value={breachRecommendedSteps}
                      onChange={(e) => setBreachRecommendedSteps(e.target.value)}
                      placeholder="e.g. Reset password, watch for phishing..."
                    />
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      if (!selected || !tenant) return;
                      setBreachBody(
                        buildBreachDraftBody(
                          "breach_confirmed",
                          selected.id,
                          tenant.company_name || "our company",
                          {
                            summary: breachSummary,
                            categories: breachDataCategories,
                            containment: breachContainment,
                            icoStatus: breachIcoStatus,
                            icoRef: breachIcoRef,
                            recommended: breachRecommendedSteps,
                          },
                        ),
                      );
                    }}
                  >
                    Refresh email draft from fields
                  </Button>
                </div>
              )}

              <div className="space-y-1">
                <Label htmlFor="breach-to">To (from request)</Label>
                <Input id="breach-to" readOnly value={selected?.email || ""} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="breach-subject">Subject</Label>
                <Input
                  id="breach-subject"
                  value={breachSubject}
                  onChange={(e) => setBreachSubject(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="breach-body">Email body</Label>
                <Textarea
                  id="breach-body"
                  className="min-h-[12rem]"
                  value={breachBody}
                  onChange={(e) => setBreachBody(e.target.value)}
                />
              </div>
            </div>

            <DialogFooter className="gap-2 sm:gap-0">
              <Button
                variant="outline"
                disabled={breachSending}
                onClick={() => setBreachDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button disabled={breachSending} onClick={() => void sendBreachResponse()}>
                {breachSending ? "Sending…" : "Send response & mark fulfilled"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </AuthGuard>
  );
}
