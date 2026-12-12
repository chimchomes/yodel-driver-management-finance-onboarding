import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export default function SubscribeSuccess() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [searchParams] = useSearchParams();
  const sessionId = searchParams.get("session_id") || "";

  const [loadingStatus, setLoadingStatus] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [adminEmailHint, setAdminEmailHint] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [adminReady, setAdminReady] = useState(false);
  const [adminEmail, setAdminEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [statusError, setStatusError] = useState("");

  useEffect(() => {
    if (!sessionId) {
      setLoadingStatus(false);
      setStatusError("Missing checkout session. Return to Subscribe and try again.");
      return;
    }

    let cancelled = false;
    let attempts = 0;

    const loadStatus = async () => {
      attempts += 1;
      try {
        const { data, error } = await supabase.functions.invoke("complete-paid-signup", {
          body: { mode: "status", session_id: sessionId },
        });
        if (error) throw error;
        if (data?.error) throw new Error(data.error);
        if (cancelled) return;
        setAdminEmailHint(String(data?.adminEmail || ""));
        setCompanyName(String(data?.companyName || ""));
        setAdminReady(Boolean(data?.adminReady));
        setStatusError("");
        setLoadingStatus(false);
      } catch (err: unknown) {
        if (cancelled) return;
        // Webhook may still be creating the tenant — retry briefly.
        if (attempts < 8) {
          window.setTimeout(() => {
            void loadStatus();
          }, 1500);
          return;
        }
        setStatusError(err instanceof Error ? err.message : "Could not load signup status.");
        setLoadingStatus(false);
      }
    };

    void loadStatus();
    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sessionId) return;

    if (!adminEmail.trim()) {
      toast({
        title: "Confirm admin email",
        description: "Enter the admin email address used at checkout.",
        variant: "destructive",
      });
      return;
    }
    if (password.length < 8) {
      toast({
        title: "Password too short",
        description: "Use at least 8 characters.",
        variant: "destructive",
      });
      return;
    }
    if (password !== confirmPassword) {
      toast({
        title: "Passwords do not match",
        description: "Enter the same password in both fields.",
        variant: "destructive",
      });
      return;
    }

    setSubmitting(true);
    try {
      const { data, error } = await supabase.functions.invoke("complete-paid-signup", {
        body: {
          mode: "complete",
          session_id: sessionId,
          admin_email: adminEmail.trim(),
          password,
          confirm_password: confirmPassword,
        },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);

      toast({
        title: "Admin password saved",
        description:
          data?.message ||
          "Sign in with this email and password. You will be asked to choose a new password on first login.",
      });
      navigate("/login");
    } catch (err: unknown) {
      toast({
        title: "Could not save password",
        description: err instanceof Error ? err.message : "Try again.",
        variant: "destructive",
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4 py-10">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>Payment received</CardTitle>
          <CardDescription>
            {adminReady
              ? "Your admin account is ready. Sign in with the password you set — you will change it on first login."
              : companyName
                ? `Set the initial password for the admin of ${companyName}. On first login they will be asked to choose a new password.`
                : "Set the initial admin password to finish creating your company account."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {loadingStatus && (
            <p className="text-sm text-muted-foreground">Confirming payment and company setup…</p>
          )}

          {!loadingStatus && statusError && (
            <div className="space-y-3">
              <p className="text-sm text-destructive">{statusError}</p>
              <Button asChild variant="outline" className="w-full">
                <Link to="/subscribe">Back to Subscribe</Link>
              </Button>
            </div>
          )}

          {!loadingStatus && !statusError && adminReady && (
            <Button asChild className="w-full">
              <Link to="/login">Go to sign in</Link>
            </Button>
          )}

          {!loadingStatus && !statusError && !adminReady && (
            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="admin_email">Confirm admin email</Label>
                <Input
                  id="admin_email"
                  type="email"
                  autoComplete="username"
                  value={adminEmail}
                  onChange={(e) => setAdminEmail(e.target.value)}
                  placeholder={adminEmailHint || "admin@company.com"}
                  required
                />
                <p className="text-xs text-muted-foreground">
                  Must match the admin email entered before checkout
                  {adminEmailHint ? ` (${adminEmailHint})` : ""}.
                </p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="password">Initial admin password</Label>
                <Input
                  id="password"
                  type="password"
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  minLength={8}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="confirm_password">Confirm password</Label>
                <Input
                  id="confirm_password"
                  type="password"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  required
                  minLength={8}
                />
              </div>
              <Button type="submit" className="w-full" disabled={submitting}>
                {submitting ? "Saving…" : "Save password and continue"}
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
