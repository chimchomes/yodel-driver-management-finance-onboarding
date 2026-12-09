import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { Info } from "lucide-react";
import {
  buildRectificationReportPdfBase64,
  labelForField,
  type RectificationChange,
} from "@/lib/gdprRectificationReport";

const REQUEST_TYPES = [
  {
    id: "lawful_basis",
    label: "Lawful basis / transparency",
    law: "UK GDPR Articles 6, 13 & 14 (Lawful basis & transparency)",
  },
  {
    id: "access",
    label: "Access (copy of my data)",
    law: "UK GDPR Article 15 / Data Protection Act 2018 s.45 (Right of access)",
  },
  {
    id: "rectification",
    label: "Rectification (correct my data)",
    law: "UK GDPR Article 16 / Data Protection Act 2018 s.46 (Right to rectification)",
  },
  {
    id: "erasure",
    label: "Erasure (Delete Request)",
    law: "UK GDPR Article 17 / Data Protection Act 2018 s.47 (Right to erasure)",
  },
  {
    id: "restriction",
    label: "Restriction of processing",
    law: "UK GDPR Article 18 / Data Protection Act 2018 s.47 (Right to restriction of processing)",
  },
  {
    id: "portability",
    label: "Portability (machine-readable export)",
    law: "UK GDPR Article 20 (Right to data portability)",
  },
  {
    id: "objection",
    label: "Objection to processing",
    law: "UK GDPR Article 21 (Right to object to processing)",
  },
  {
    id: "breach_notification",
    label: "Breach notification enquiry",
    law: "UK GDPR Articles 33 & 34 / Data Protection Act 2018 s.67–68 (Personal data breach notification)",
  },
] as const;

type RequestTypeId = (typeof REQUEST_TYPES)[number]["id"];

interface TenantOption {
  id: string;
  company_name: string;
}

type ProfileFields = Record<string, string>;

type ErasureLookupInfo = {
  found: boolean;
  companyName: string;
  name: string | null;
  operatorId: string | null;
  track: "active" | "inactive";
};

const DEFAULT_EDITABLE = [
  "first_name",
  "surname",
  "email",
  "contact_phone",
  "address_line_1",
  "address_line_2",
  "address_line_3",
  "postcode",
  "emergency_contact_name",
  "emergency_contact_phone",
  "national_insurance",
  "passport_number",
  "license_number",
];

function ErasureWarningBanner() {
  return (
    <div
      role="alert"
      className="rounded-md border border-yellow-400 bg-yellow-50 px-3.5 py-3 text-sm text-yellow-950"
    >
      <p className="font-semibold">Permanent &amp; irreversible erasure</p>
      <p className="mt-1">
        Your personal data and sign-in credentials will be permanently removed or one-way anonymized.
        This action is <strong>not reversible</strong> — even by administrators — and you cannot
        return to the platform unless you complete full re-onboarding. Financial records (payslips,
        invoices, expenses) are retained in anonymized form for 6-year UK tax compliance; backups
        roll off under our 90-day retention policy.
      </p>
    </div>
  );
}

export default function DataRequest() {
  const { toast } = useToast();
  const [searchParams] = useSearchParams();
  const accessToken = searchParams.get("token")?.trim() || "";
  const [tokenStatus, setTokenStatus] = useState<"checking" | "valid" | "invalid">("checking");
  const [tokenError, setTokenError] = useState<string | null>(null);
  const [tenants, setTenants] = useState<TenantOption[]>([]);
  const [tenantId, setTenantId] = useState("");
  const [email, setEmail] = useState("");
  const [notes, setNotes] = useState("");
  const [selected, setSelected] = useState<Record<RequestTypeId, boolean>>(
    () => Object.fromEntries(REQUEST_TYPES.map((t) => [t.id, false])) as Record<RequestTypeId, boolean>,
  );
  const [isLoading, setIsLoading] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [step, setStep] = useState<"form" | "rectify" | "erasure">("form");
  const [profileId, setProfileId] = useState<string | null>(null);
  const [profileUserId, setProfileUserId] = useState<string | null>(null);
  const [companyName, setCompanyName] = useState("");
  const [originalFields, setOriginalFields] = useState<ProfileFields>({});
  const [editFields, setEditFields] = useState<ProfileFields>({});
  const [editableFieldKeys, setEditableFieldKeys] = useState<string[]>(DEFAULT_EDITABLE);
  const [erasureInfo, setErasureInfo] = useState<ErasureLookupInfo | null>(null);
  const [erasureConfirmed, setErasureConfirmed] = useState(false);

  useEffect(() => {
    void (async () => {
      if (!accessToken) {
        setTokenStatus("invalid");
        setTokenError("A verified email link is required to open the Data Request form.");
        return;
      }
      setTokenStatus("checking");
      const { data, error } = await supabase.functions.invoke("gdpr-request-access-link", {
        body: { mode: "verify", token: accessToken },
      });
      if (error || !data?.ok) {
        setTokenStatus("invalid");
        setTokenError(
          data?.error ||
            error?.message ||
            "This access link is invalid or has expired. Please request a new link.",
        );
        return;
      }

      const verifiedTenantId = String(data.tenantId);
      const verifiedCompanyName = String(data.companyName || "");
      const verifiedEmail = String(data.email || "");
      setTenantId(verifiedTenantId);
      setCompanyName(verifiedCompanyName);
      setEmail(verifiedEmail);
      setTenants([{ id: verifiedTenantId, company_name: verifiedCompanyName }]);
      setTokenStatus("valid");
    })();
  }, [accessToken]);

  const toggleType = (id: RequestTypeId, checked: boolean) => {
    setSelected((prev) => ({ ...prev, [id]: checked }));
  };

  const selectedTypes = REQUEST_TYPES.filter((t) => selected[t.id]).map((t) => t.id);
  const wantsRectification = selected.rectification;
  const wantsErasure = selected.erasure;
  const otherTypes = selectedTypes.filter((t) => t !== "rectification" && t !== "erasure");

  const openErasureStep = async (overrideEmail?: string) => {
    const selectedTenant = tenants.find((t) => t.id === tenantId);
    const activeEmail = (overrideEmail ?? email).trim().toLowerCase();
    const { data, error } = await supabase.functions.invoke("lookup-gdpr-profile", {
      body: {
        accessToken,
        tenantId,
        email: activeEmail,
      },
    });

    if (!error && data && !data.error) {
      setCompanyName(String(data.companyName || selectedTenant?.company_name || ""));
      setErasureInfo({
        found: true,
        companyName: String(data.companyName || selectedTenant?.company_name || ""),
        name: data.name ? String(data.name) : null,
        operatorId: data.operatorId ? String(data.operatorId) : null,
        track: data.track === "inactive" ? "inactive" : "active",
      });
    } else {
      setCompanyName(selectedTenant?.company_name || "");
      setErasureInfo({
        found: false,
        companyName: selectedTenant?.company_name || "",
        name: null,
        operatorId: null,
        track: "inactive",
      });
    }
    setErasureConfirmed(false);
    setStep("erasure");
  };

  const beginOrSubmit = async () => {
    if (!tenantId || !email.trim() || selectedTypes.length === 0) {
      toast({
        title: "Missing details",
        description: "Select at least one request type, a company, and your email.",
        variant: "destructive",
      });
      return;
    }
    setIsLoading(true);
    try {
      if (otherTypes.length > 0) {
        const { data, error } = await supabase.functions.invoke("submit-gdpr-request", {
          body: {
            accessToken,
            consumeToken: !wantsRectification && !wantsErasure,
            tenantId,
            email: email.trim().toLowerCase(),
            notes: notes.trim() || null,
            requestTypes: otherTypes,
          },
        });
        if (error) throw error;
        if (data?.error) throw new Error(data.error);
      }

      if (wantsRectification) {
        const { data, error } = await supabase.functions.invoke("lookup-gdpr-profile", {
          body: {
            accessToken,
            tenantId,
            email: email.trim().toLowerCase(),
          },
        });
        if (error) throw error;
        if (data?.error) throw new Error(data.error);

        const fields = (data.fields as ProfileFields) || {};
        setProfileId(String(data.profileId));
        setProfileUserId(data.userId ? String(data.userId) : null);
        setCompanyName(String(data.companyName || ""));
        setOriginalFields(fields);
        setEditFields({ ...fields });
        setEditableFieldKeys(
          Array.isArray(data.editableFields) && data.editableFields.length
            ? data.editableFields.map(String)
            : DEFAULT_EDITABLE,
        );
        setStep("rectify");
        toast({
          title: "Profile loaded",
          description: "Review the details we hold and correct anything that is wrong.",
        });
        return;
      }

      if (wantsErasure) {
        await openErasureStep();
        return;
      }

      setSubmitted(true);
      toast({
        title: "Request submitted",
        description: `${otherTypes.length} request(s) recorded.`,
      });
    } catch (err: unknown) {
      toast({
        title: "Submit failed",
        description: err instanceof Error ? err.message : "Could not continue",
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
    }
  };

  const saveRectification = async () => {
    if (!profileId || !tenantId) return;
    setIsLoading(true);
    try {
      const changes: RectificationChange[] = editableFieldKeys
        .filter((key) => (originalFields[key] || "") !== (editFields[key] || ""))
        .map((field) => ({
          field,
          label: labelForField(field),
          before: originalFields[field] || "",
          after: editFields[field] || "",
        }));

      if (changes.length === 0) {
        toast({
          title: "No changes",
          description: "Edit at least one field before saving.",
          variant: "destructive",
        });
        return;
      }

      const subjectName =
        [editFields.first_name, editFields.surname].filter(Boolean).join(" ").trim() || null;

      const corrections: Record<string, string> = {};
      for (const key of editableFieldKeys) {
        corrections[key] = editFields[key] ?? "";
      }

      // Apply corrections first so the confirmation PDF can include the real request number.
      const { data: applied, error: applyError } = await supabase.functions.invoke(
        "submit-gdpr-rectification",
        {
          body: {
            accessToken,
            consumeToken: false,
            tenantId,
            email: email.trim().toLowerCase(),
            notes: notes.trim() || null,
            profileId,
            corrections,
            deferEmail: true,
          },
        },
      );
      if (applyError) throw applyError;
      if (applied?.error) throw new Error(applied.error);

      const requestId = String(applied.requestId);
      const pdfBase64 = buildRectificationReportPdfBase64({
        requestId,
        requesterEmail: email.trim().toLowerCase(),
        companyName: companyName || String(applied.companyName || tenantId),
        subjectName,
        subjectUserId: profileUserId,
        additionalText: notes.trim() || null,
        generatedAt: new Date().toISOString(),
        changes,
      });

      const html = [
        "Hello,",
        "",
        "Your rectification / correct my data request has been fulfilled.",
        "",
        `Request number: ${requestId}`,
        `Request type: Rectification / correct my data`,
        `Request details: ${notes.trim() || "None provided"}`,
        "",
        'The attached PDF is marked "REQUEST FULFILLED" and lists the before-and-after values for each corrected field.',
        "",
        "If you did not make this request, contact your company administrator.",
      ]
        .map((line) => (line.trim() ? `<p>${line.replace(/</g, "&lt;")}</p>` : "<br/>"))
        .join("");

      const { data: emailed, error: emailError } = await supabase.functions.invoke(
        "submit-gdpr-rectification",
        {
          body: {
            accessToken,
            consumeToken: !wantsErasure,
            tenantId,
            email: email.trim().toLowerCase(),
            requestId,
            pdfBase64,
            pdfFilename: `rectification-confirmation-${requestId.slice(0, 8)}.pdf`,
            emailSubject: `Your rectification request (${requestId}) — fulfilled`,
            emailHtml: html,
            sendEmailOnly: true,
          },
        },
      );
      if (emailError) throw emailError;
      if (emailed?.error) throw new Error(emailed.error);

      const updatedEmail = (editFields.email || "").trim().toLowerCase();
      if (updatedEmail && updatedEmail !== email.trim().toLowerCase()) {
        setEmail(updatedEmail);
      }

      toast({
        title: "Corrections saved",
        description: "Your profile was updated and a confirmation email was sent.",
      });

      if (wantsErasure) {
        await openErasureStep(updatedEmail || email);
        return;
      }

      setSubmitted(true);
      setStep("form");
    } catch (err: unknown) {
      toast({
        title: "Save failed",
        description: err instanceof Error ? err.message : "Could not apply corrections",
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
    }
  };

  const submitErasure = async () => {
    if (!tenantId || !email.trim()) return;
    if (!erasureConfirmed) {
      toast({
        title: "Confirmation required",
        description: "Tick the box to confirm permanent and irreversible erasure.",
        variant: "destructive",
      });
      return;
    }
    setIsLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke("submit-gdpr-erasure", {
        body: {
          accessToken,
          consumeToken: true,
          tenantId,
          email: email.trim().toLowerCase(),
          notes: notes.trim() || null,
          confirmedPermanent: true,
        },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);

      setSubmitted(true);
      setStep("form");
      toast({
        title: "Erasure request submitted",
        description:
          "Your administrator has been notified and will review and complete erasure. You will receive a confirmation email once finished.",
      });
    } catch (err: unknown) {
      toast({
        title: "Erasure request failed",
        description: err instanceof Error ? err.message : "Could not submit erasure request",
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
    }
  };

  if (tokenStatus !== "valid") {
    return (
      <div className="min-h-screen min-w-0 w-full max-w-[100vw] overflow-x-hidden bg-background px-4 py-8 sm:py-10">
        <Card className="mx-auto w-full max-w-xl min-w-0">
          <CardHeader className="space-y-1 px-4 sm:px-6">
            <CardTitle className="break-words text-xl sm:text-2xl">Data request</CardTitle>
            <CardDescription className="break-words">
              {tokenStatus === "checking"
                ? "Verifying your secure access link…"
                : "Access link required"}
            </CardDescription>
          </CardHeader>
          <CardContent className="min-w-0 space-y-4 px-4 sm:px-6 text-sm">
            {tokenStatus === "checking" ? (
              <p className="text-muted-foreground">Please wait a moment.</p>
            ) : (
              <>
                <p className="text-muted-foreground">
                  {tokenError ||
                    "This access link is invalid or has expired. Request a new link using your company and email."}
                </p>
                <Button asChild className="w-full sm:w-auto">
                  <Link to="/data-request">Request a new link</Link>
                </Button>
              </>
            )}
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="min-h-screen min-w-0 w-full max-w-[100vw] overflow-x-hidden bg-background px-4 py-8 sm:py-10">
      <Card className="mx-auto w-full max-w-xl min-w-0">
        <CardHeader className="space-y-1 px-4 sm:px-6">
          <CardTitle className="break-words text-xl sm:text-2xl">Data request</CardTitle>
          <CardDescription className="break-words">
            {step === "rectify"
              ? "Review the driver profile we hold and correct anything that is wrong."
              : step === "erasure"
                ? "Confirm your Erasure (Delete Request). An administrator will run pre-flight verification before permanent removal."
                : "Exercise your GDPR rights for data held by a company on this platform. Tick every right that applies."}
          </CardDescription>
        </CardHeader>
        <CardContent className="min-w-0 space-y-6 px-4 sm:px-6">
          {submitted ? (
            <div className="space-y-4 text-sm">
              <p>Your request has been submitted to the company administrator.</p>
              <Button asChild variant="outline" className="w-full sm:w-auto">
                <Link to="/login">Back to login</Link>
              </Button>
            </div>
          ) : step === "rectify" ? (
            <>
              <p className="text-sm text-muted-foreground">
                Company: {companyName || "—"} · Email: {email}
                {originalFields && Object.keys(originalFields).length > 0
                  ? " · Inactive and active drivers both see the same held data."
                  : ""}
              </p>
              <div className="space-y-3">
                {editableFieldKeys.map((key) => (
                  <div key={key} className="min-w-0 space-y-1">
                    <Label htmlFor={`rectify-${key}`}>{labelForField(key)}</Label>
                    <Input
                      id={`rectify-${key}`}
                      className="w-full min-w-0"
                      value={editFields[key] ?? ""}
                      onChange={(e) =>
                        setEditFields((prev) => ({ ...prev, [key]: e.target.value }))
                      }
                      disabled={isLoading}
                    />
                  </div>
                ))}
              </div>
              <div className="space-y-2">
                <Label htmlFor="rectify-notes">Additional notes</Label>
                <Textarea
                  id="rectify-notes"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Optional context for the administrator"
                  disabled={isLoading}
                />
              </div>
              <Button type="button" className="w-full" disabled={isLoading} onClick={() => void saveRectification()}>
                {isLoading ? "Saving…" : "Save corrections & send confirmation"}
              </Button>
              <Button
                type="button"
                variant="outline"
                className="w-full"
                disabled={isLoading}
                onClick={() => setStep("form")}
              >
                Back
              </Button>
            </>
          ) : step === "erasure" ? (
            <>
              <ErasureWarningBanner />

              <div className="space-y-2 rounded-md border p-3 text-sm">
                <p>
                  <span className="font-medium">Company:</span> {erasureInfo?.companyName || companyName || "—"}
                </p>
                <p>
                  <span className="font-medium">Email:</span> {email}
                </p>
                {erasureInfo?.found ? (
                  <>
                    <p>
                      <span className="font-medium">Matched account:</span>{" "}
                      {erasureInfo.name || "Driver profile"} (
                      {erasureInfo.track === "active" ? "Active user" : "Inactive user"})
                    </p>
                    {erasureInfo.operatorId ? (
                      <p className="text-xs text-muted-foreground">
                        System Operator ID ({erasureInfo.operatorId}) will be retained for statutory
                        financial records; all personal identifiers will be anonymized.
                      </p>
                    ) : null}
                    <p className="text-xs text-muted-foreground">
                      {erasureInfo.track === "active"
                        ? "Active user track: profile status is permanently set to \"deleted\" (terminal, cannot be reactivated), personal details are scrubbed to standard placeholders, sessions/messages/storage uploads and sign-in credentials are deleted, and financial records remain anonymized for 6-year UK tax retention."
                        : "Inactive user track: profile status is permanently set to \"deleted\" (terminal, cannot be reactivated), personal details are scrubbed to standard placeholders (\"deleted user deleted user\"), personal files are removed from storage, and sign-in credentials are hard-deleted; financial records stay anonymized for 6-year UK tax retention."}
                    </p>
                  </>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    No driver profile was matched directly by email. Your request will still be sent
                    to the company administrator to check and process.
                  </p>
                )}
              </div>

              <div className="space-y-2">
                <Label htmlFor="erasure-notes">Additional notes</Label>
                <Textarea
                  id="erasure-notes"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Optional context for the administrator"
                  disabled={isLoading}
                />
              </div>

              <label className="flex min-w-0 items-start gap-3 text-sm">
                <Checkbox
                  checked={erasureConfirmed}
                  onCheckedChange={(v) => setErasureConfirmed(v === true)}
                  disabled={isLoading}
                  className="mt-0.5 shrink-0"
                />
                <span className="min-w-0 break-words leading-snug">
                  I understand my data will be permanently removed or anonymized, this cannot be
                  reversed, and I cannot return without re-onboarding.
                </span>
              </label>

              <Button
                type="button"
                variant="destructive"
                className="w-full"
                disabled={isLoading || !erasureConfirmed}
                onClick={() => void submitErasure()}
              >
                {isLoading ? "Submitting…" : "Submit Erasure (Delete Request)"}
              </Button>
              <Button
                type="button"
                variant="outline"
                className="w-full"
                disabled={isLoading}
                onClick={() => setStep("form")}
              >
                Back
              </Button>
            </>
          ) : (
            <>
              <TooltipProvider delayDuration={150}>
                <div className="space-y-3">
                  <Label>Request types</Label>
                  {REQUEST_TYPES.map((t) => (
                    <div key={t.id} className="flex min-w-0 items-start gap-2 text-sm">
                      <label className="flex min-w-0 flex-1 items-start gap-3 cursor-pointer">
                        <Checkbox
                          checked={!!selected[t.id]}
                          onCheckedChange={(v) => toggleType(t.id, v === true)}
                          className="mt-0.5 shrink-0"
                        />
                        <span className="min-w-0 break-words leading-snug">{t.label}</span>
                      </label>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <button
                            type="button"
                            aria-label={`Law for ${t.label}`}
                            className="mt-0.5 shrink-0 text-muted-foreground hover:text-foreground focus:outline-none"
                          >
                            <Info className="h-3.5 w-3.5" />
                          </button>
                        </TooltipTrigger>
                        <TooltipContent side="right" className="max-w-xs text-xs">
                          {t.law}
                        </TooltipContent>
                      </Tooltip>
                    </div>
                  ))}
                </div>
              </TooltipProvider>

              {wantsErasure && <ErasureWarningBanner />}

              <div className="space-y-2">
                <Label htmlFor="notes">Additional notes</Label>
                <Textarea
                  id="notes"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Optional context for the administrator"
                />
              </div>

              <div className="space-y-2">
                <Label>Company</Label>
                <Select value={tenantId} onValueChange={setTenantId} disabled>
                  <SelectTrigger>
                    <SelectValue placeholder="Select company" />
                  </SelectTrigger>
                  <SelectContent>
                    {tenants.map((t) => (
                      <SelectItem key={t.id} value={t.id}>
                        {t.company_name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label htmlFor="email">Email</Label>
                <Input
                  id="email"
                  type="email"
                  value={email}
                  readOnly
                  disabled
                />
              </div>

              <Button type="button" className="w-full" disabled={isLoading} onClick={() => void beginOrSubmit()}>
                {isLoading
                  ? "Working…"
                  : wantsRectification
                    ? "Continue to correct my data"
                    : wantsErasure
                      ? "Continue to Erasure (Delete Request)"
                      : "Submit data request"}
              </Button>

              <p className="text-center text-xs text-muted-foreground">
                <Link to="/login" className="underline">
                  Back to login
                </Link>
              </p>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
