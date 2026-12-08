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

// TEMPORARY GDPR TESTING BYPASS:
// Keep the OTP flow in this file, but skip requiring it while GDPR request testing is in progress.
// Turn this back off when the email verification flow is fixed for real requesters.
const TEMP_GDPR_EMAIL_VERIFICATION_BYPASS = true;

interface TenantOption {
  id: string;
  company_name: string;
}

export default function DataRequest() {
  const { toast } = useToast();
  const [tenants, setTenants] = useState<TenantOption[]>([]);
  const [tenantId, setTenantId] = useState("");
  const [email, setEmail] = useState("");
  const [notes, setNotes] = useState("");
  const [selected, setSelected] = useState<Record<RequestTypeId, boolean>>(
    () => Object.fromEntries(REQUEST_TYPES.map((t) => [t.id, false])) as Record<RequestTypeId, boolean>,
  );
  const [otpSent, setOtpSent] = useState(false);
  const [otp, setOtp] = useState("");
  const [emailVerified, setEmailVerified] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [submitted, setSubmitted] = useState(false);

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

  const sendOtp = async () => {
    const trimmed = email.trim().toLowerCase();
    if (!trimmed || !tenantId || selectedTypes.length === 0) {
      toast({
        title: "Missing details",
        description: "Select at least one request type, a company, and your email.",
        variant: "destructive",
      });
      return;
    }
    setIsLoading(true);
    try {
      const { error } = await supabase.auth.signInWithOtp({
        email: trimmed,
        options: { shouldCreateUser: false },
      });
      if (error) throw error;
      setOtpSent(true);
      toast({
        title: "Check your email",
        description: "Enter the eight-digit code we sent to verify your email.",
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Could not send code";
      toast({
        title: "Could not send code",
        description: `${message}. You need an existing account email for this form.`,
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
    }
  };

  const verifyOtp = async () => {
    const trimmed = email.trim().toLowerCase();
    if (!/^\d{8}$/.test(otp)) {
      toast({ title: "Enter the eight-digit code", variant: "destructive" });
      return;
    }
    setIsLoading(true);
    try {
      const { error } = await supabase.auth.verifyOtp({
        email: trimmed,
        token: otp,
        type: "email",
      });
      if (error) throw error;
      setEmailVerified(true);
      toast({ title: "Email verified" });
    } catch (err: unknown) {
      toast({
        title: "Verification failed",
        description: err instanceof Error ? err.message : "Invalid code",
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
    }
  };

  const submitRequests = async () => {
    if (!TEMP_GDPR_EMAIL_VERIFICATION_BYPASS && !emailVerified) {
      toast({ title: "Verify your email first", variant: "destructive" });
      return;
    }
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
      if (TEMP_GDPR_EMAIL_VERIFICATION_BYPASS) {
        const { data, error } = await supabase.functions.invoke("submit-gdpr-request", {
          body: {
            tenantId,
            email: email.trim().toLowerCase(),
            notes: notes.trim() || null,
            requestTypes: selectedTypes,
          },
        });
        if (error) throw error;
        if (data?.error) throw new Error(data.error);

        setSubmitted(true);
        toast({
          title: "Request submitted",
          description: `${selectedTypes.length} request(s) recorded with the temporary GDPR testing bypass.`,
        });
        return;
      }

      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) throw new Error("Not signed in after verification");

      const rows = selectedTypes.map((request_type) => ({
        user_id: user.id,
        tenant_id: tenantId,
        request_type,
        additional_text: notes.trim() || null,
        email: email.trim().toLowerCase(),
        email_verified: true,
        status: "pending",
      }));

      const { error } = await supabase.from("gdpr_requests").insert(rows);
      if (error) throw error;

      setSubmitted(true);
      toast({ title: "Request submitted", description: `${rows.length} request(s) recorded.` });
    } catch (err: unknown) {
      toast({
        title: "Submit failed",
        description: err instanceof Error ? err.message : "Could not create request",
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
            Exercise your GDPR rights for data held by a company on this platform. Tick every right that applies.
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
          ) : (
            <>
              <div className="space-y-3">
                <Label>Request types</Label>
                {REQUEST_TYPES.map((t) => (
                  <label key={t.id} className="flex min-w-0 items-start gap-3 text-sm">
                    <Checkbox
                      checked={!!selected[t.id]}
                      onCheckedChange={(v) => toggleType(t.id, v === true)}
                      disabled={emailVerified}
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
                  disabled={emailVerified}
                  placeholder="Optional context for the administrator"
                />
              </div>

              <div className="space-y-2">
                <Label>Company</Label>
                <Select value={tenantId} onValueChange={setTenantId} disabled={emailVerified}>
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
                  disabled={emailVerified && !TEMP_GDPR_EMAIL_VERIFICATION_BYPASS}
                />
              </div>

              {TEMP_GDPR_EMAIL_VERIFICATION_BYPASS && (
                <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                  Temporary GDPR testing bypass is active. Email verification is being skipped for this form only.
                </p>
              )}

              {!TEMP_GDPR_EMAIL_VERIFICATION_BYPASS && !emailVerified && !otpSent && (
                <Button type="button" className="w-full" disabled={isLoading} onClick={sendOtp}>
                  {isLoading ? "Sending…" : "Send verification code"}
                </Button>
              )}

              {!TEMP_GDPR_EMAIL_VERIFICATION_BYPASS && !emailVerified && otpSent && (
                <div className="space-y-3">
                  <Label htmlFor="otp">Eight-digit code</Label>
                  <Input
                    id="otp"
                    inputMode="numeric"
                    maxLength={8}
                    value={otp}
                    onChange={(e) => setOtp(e.target.value.replace(/\D/g, "").slice(0, 8))}
                    placeholder="12345678"
                  />
                  <Button type="button" className="w-full" disabled={isLoading} onClick={verifyOtp}>
                    {isLoading ? "Verifying…" : "Verify email"}
                  </Button>
                </div>
              )}

              {(emailVerified || TEMP_GDPR_EMAIL_VERIFICATION_BYPASS) && (
                <Button type="button" className="w-full" disabled={isLoading} onClick={submitRequests}>
                  {isLoading ? "Submitting…" : "Submit data request"}
                </Button>
              )}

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
