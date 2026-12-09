import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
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
  buildRectificationReportPdfBase64,
  labelForField,
  type RectificationChange,
} from "@/lib/gdprRectificationReport";

const REQUEST_TYPES = [
  { id: "lawful_basis", label: "Lawful basis / transparency" },
  { id: "access", label: "Access (copy of my data)" },
  { id: "rectification", label: "Rectification (correct my data)" },
  { id: "erasure", label: "Erasure (delete my data)" },
  { id: "restriction", label: "Restriction of processing" },
  { id: "portability", label: "Portability (machine-readable export)" },
  { id: "objection", label: "Objection to processing" },
  { id: "breach_notification", label: "Breach notification enquiry" },
] as const;

type RequestTypeId = (typeof REQUEST_TYPES)[number]["id"];

interface TenantOption {
  id: string;
  company_name: string;
}

type ProfileFields = Record<string, string>;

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

export default function DataRequest() {
  const { toast } = useToast();
  const [tenants, setTenants] = useState<TenantOption[]>([]);
  const [tenantId, setTenantId] = useState("");
  const [email, setEmail] = useState("");
  const [notes, setNotes] = useState("");
  const [selected, setSelected] = useState<Record<RequestTypeId, boolean>>(
    () => Object.fromEntries(REQUEST_TYPES.map((t) => [t.id, false])) as Record<RequestTypeId, boolean>,
  );
  const [isLoading, setIsLoading] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [rectificationStep, setRectificationStep] = useState<"form" | "edit">("form");
  const [profileId, setProfileId] = useState<string | null>(null);
  const [profileUserId, setProfileUserId] = useState<string | null>(null);
  const [companyName, setCompanyName] = useState("");
  const [originalFields, setOriginalFields] = useState<ProfileFields>({});
  const [editFields, setEditFields] = useState<ProfileFields>({});
  const [editableFieldKeys, setEditableFieldKeys] = useState<string[]>(DEFAULT_EDITABLE);

  useEffect(() => {
    void (async () => {
      const { data, error } = await supabase.functions.invoke("list-active-tenants", { body: {} });
      if (error) {
        toast({ title: "Could not load companies", description: error.message, variant: "destructive" });
        return;
      }
      setTenants((data?.tenants as TenantOption[]) || []);
    })();
  }, [toast]);

  const toggleType = (id: RequestTypeId, checked: boolean) => {
    setSelected((prev) => ({ ...prev, [id]: checked }));
  };

  const selectedTypes = REQUEST_TYPES.filter((t) => selected[t.id]).map((t) => t.id);
  const wantsRectification = selected.rectification;
  const otherTypes = selectedTypes.filter((t) => t !== "rectification");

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
        setRectificationStep("edit");
        toast({
          title: "Profile loaded",
          description: "Review the details we hold and correct anything that is wrong.",
        });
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

      setSubmitted(true);
      setRectificationStep("form");
      toast({
        title: "Corrections saved",
        description: "Your profile was updated and a confirmation email was sent.",
      });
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

  return (
    <div className="min-h-screen min-w-0 w-full max-w-[100vw] overflow-x-hidden bg-background px-4 py-8 sm:py-10">
      <Card className="mx-auto w-full max-w-xl min-w-0">
        <CardHeader className="space-y-1 px-4 sm:px-6">
          <CardTitle className="break-words text-xl sm:text-2xl">Data request</CardTitle>
          <CardDescription className="break-words">
            {rectificationStep === "edit"
              ? "Review the driver profile we hold and correct anything that is wrong."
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
          ) : rectificationStep === "edit" ? (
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
                onClick={() => setRectificationStep("form")}
              >
                Back
              </Button>
            </>
          ) : (
            <>
              <div className="space-y-3">
                <Label>Request types</Label>
                {REQUEST_TYPES.map((t) => (
                  <label key={t.id} className="flex min-w-0 items-start gap-3 text-sm">
                    <Checkbox
                      checked={!!selected[t.id]}
                      onCheckedChange={(v) => toggleType(t.id, v === true)}
                      className="mt-0.5 shrink-0"
                    />
                    <span className="min-w-0 break-words leading-snug">{t.label}</span>
                  </label>
                ))}
              </div>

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
                <Select value={tenantId} onValueChange={setTenantId}>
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
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>

              <Button type="button" className="w-full" disabled={isLoading} onClick={() => void beginOrSubmit()}>
                {isLoading
                  ? "Working…"
                  : wantsRectification
                    ? "Continue to correct my data"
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
