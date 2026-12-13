import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

type StoredAdmin = { admin_email?: string; admin_password?: string };

function readStoredAdmin(): StoredAdmin | null {
  try {
    const raw = sessionStorage.getItem("paid_signup_admin");
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredAdmin;
    if (!parsed?.admin_email || !parsed?.admin_password) return null;
    return parsed;
  } catch {
    return null;
  }
}

function clearStoredAdmin() {
  try {
    sessionStorage.removeItem("paid_signup_admin");
  } catch {
    /* ignore */
  }
}

type FunctionsHttpErrorLike = {
  message?: string;
  context?: { json?: () => Promise<{ error?: string } | null> };
};

async function detailFromInvoke(
  error: unknown,
  data?: { error?: string } | null,
): Promise<string> {
  if (data?.error) return data.error;
  const ctx = error as FunctionsHttpErrorLike | null;
  try {
    const body = await ctx?.context?.json?.();
    if (body?.error) return body.error;
  } catch {
    /* keep fallback */
  }
  if (error instanceof Error && error.message) return error.message;
  return "Could not finish admin setup.";
}

export default function SubscribeSuccess() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [searchParams] = useSearchParams();
  const sessionId = searchParams.get("session_id") || "";

  const [loadingStatus, setLoadingStatus] = useState(true);
  const [completing, setCompleting] = useState(false);
  const [companyName, setCompanyName] = useState("");
  const [adminReady, setAdminReady] = useState(false);
  const [statusError, setStatusError] = useState("");
  const [missingPassword, setMissingPassword] = useState(false);

  useEffect(() => {
    if (!sessionId) {
      setLoadingStatus(false);
      setStatusError("Missing checkout session. Return to Subscribe and try again.");
      return;
    }

    let cancelled = false;
    let attempts = 0;

    const finishWithStoredPassword = async (adminEmailHint: string) => {
      const stored = readStoredAdmin();
      if (!stored?.admin_password) {
        setMissingPassword(true);
        return;
      }
      setCompleting(true);
      try {
        const { data, error } = await supabase.functions.invoke("complete-paid-signup", {
          body: {
            mode: "complete",
            session_id: sessionId,
            admin_email: (stored.admin_email || adminEmailHint).trim(),
            password: stored.admin_password,
            confirm_password: stored.admin_password,
          },
        });
        if (error || data?.error) {
          throw new Error(await detailFromInvoke(error, data));
        }
        clearStoredAdmin();
        setAdminReady(true);
        toast({
          title: "Admin account ready",
          description:
            data?.message ||
            "Sign in with the email and temporary password you set before payment. You will change it on first login.",
        });
      } catch (err: unknown) {
        setStatusError(err instanceof Error ? err.message : "Could not finish admin setup.");
      } finally {
        setCompleting(false);
      }
    };

    const loadStatus = async () => {
      attempts += 1;
      try {
        const { data, error } = await supabase.functions.invoke("complete-paid-signup", {
          body: { mode: "status", session_id: sessionId },
        });
        if (error || data?.error) {
          throw new Error(await detailFromInvoke(error, data));
        }
        if (cancelled) return;
        setCompanyName(String(data?.companyName || ""));
        const ready = Boolean(data?.adminReady);
        setAdminReady(ready);
        setStatusError("");
        setLoadingStatus(false);
        if (!ready) {
          await finishWithStoredPassword(String(data?.adminEmail || ""));
        } else {
          clearStoredAdmin();
        }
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
  }, [sessionId, toast]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4 py-10">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>Payment received</CardTitle>
          <CardDescription>
            {adminReady
              ? "Your admin account is ready. Sign in with the temporary password you set before payment — you will change it on first login."
              : companyName
                ? `Finishing setup for ${companyName}…`
                : "Confirming payment and finishing your company account…"}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {(loadingStatus || completing) && (
            <p className="text-sm text-muted-foreground">
              {completing ? "Creating your admin account…" : "Confirming payment and company setup…"}
            </p>
          )}

          {!loadingStatus && !completing && statusError && (
            <div className="space-y-3">
              <p className="text-sm text-destructive">{statusError}</p>
              <Button asChild variant="outline" className="w-full">
                <Link to="/subscribe">Back to Subscribe</Link>
              </Button>
            </div>
          )}

          {!loadingStatus && !completing && !statusError && missingPassword && !adminReady && (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">
                Payment succeeded, but the temporary password from Subscribe was not available in this browser session.
                Return to Subscribe and complete checkout again from the same browser, or contact support.
              </p>
              <Button asChild variant="outline" className="w-full">
                <Link to="/subscribe">Back to Subscribe</Link>
              </Button>
            </div>
          )}

          {!loadingStatus && !completing && !statusError && adminReady && (
            <Button className="w-full" onClick={() => navigate("/login")}>
              Go to sign in
            </Button>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
