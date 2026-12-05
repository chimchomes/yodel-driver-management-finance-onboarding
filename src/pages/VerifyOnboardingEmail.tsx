import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/use-toast";
import { ArrowLeft, Mail } from "lucide-react";

type AccountIdentity = {
  email: string;
  first_name: string;
  surname: string;
};

function textValue(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function accountIdentityFromUser(
  user: { email?: string | null; user_metadata?: unknown } | null | undefined,
  fallback: { email?: string; first_name?: string; surname?: string },
): AccountIdentity {
  const meta = (user?.user_metadata ?? {}) as Record<string, unknown>;
  const fullNameParts = textValue(meta.full_name).split(/\s+/).filter(Boolean);
  return {
    email: textValue(user?.email) || textValue(fallback.email),
    first_name: textValue(meta.first_name) || textValue(fallback.first_name) || fullNameParts[0] || "",
    surname:
      textValue(meta.surname) ||
      textValue(fallback.surname) ||
      (fullNameParts.length > 1 ? fullNameParts.slice(1).join(" ") : ""),
  };
}

export default function VerifyOnboardingEmail() {
  const navigate = useNavigate();
  const location = useLocation() as {
    state?: { email?: string; password?: string; first_name?: string; surname?: string };
  };
  const email = location.state?.email?.trim() ?? "";
  const passwordFromState = typeof location.state?.password === "string" ? location.state.password : "";
  const accountIdentity = useRef<AccountIdentity>({
    email,
    first_name: textValue(location.state?.first_name),
    surname: textValue(location.state?.surname),
  });
  const [code, setCode] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [isResending, setIsResending] = useState(false);
  const [needsPassword, setNeedsPassword] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [isSavingPassword, setIsSavingPassword] = useState(false);

  const sendCode = async () => {
    if (!email) return;
    setIsResending(true);
    try {
      const { error } = await supabase.auth.resend({ type: "signup", email });
      // #region agent log
      fetch('http://127.0.0.1:7338/ingest/6f9ced61-9c48-4ada-ab63-05319ecba97d',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'0c3999'},body:JSON.stringify({sessionId:'0c3999',runId:'run1',hypothesisId:'C',location:'VerifyOnboardingEmail.tsx:sendCode',message:'resend signup code result',data:{emailHasPlus:email.includes('+'),error:error?.message ?? null,status:(error as any)?.status ?? null,code:(error as any)?.code ?? null},timestamp:Date.now()})}).catch(()=>{});
      // #endregion
      if (error) throw error;
      toast({
        title: "Code sent",
        description: `Check ${email} for an eight-digit code.`,
      });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "Please try again in a minute.";
      toast({
        title: "Could not send code",
        description: message,
        variant: "destructive",
      });
    } finally {
      setIsResending(false);
    }
  };

  useEffect(() => {
    if (!email) return;
    const key = `verify-onboarding-email:${email}`;
    const last = Number(sessionStorage.getItem(key) || 0);
    if (Date.now() - last < 2000) return;
    sessionStorage.setItem(key, String(Date.now()));
    void sendCode();
    // Send once when this page opens. The Resend button calls sendCode directly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [email]);

  const finishOnboarding = () => {
    const identity = accountIdentity.current;
    toast({
      title: "Email confirmed",
      description: "Continue your onboarding application.",
    });
    navigate("/onboarding?autoload=true", {
      state: {
        email: identity.email,
        first_name: identity.first_name,
        surname: identity.surname,
      },
    });
  };

  const onSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!email) return;
    if (!/^\d{8}$/.test(code)) {
      toast({
        title: "Enter the eight-digit code",
        description: "The code is the eight digits from the confirmation email.",
        variant: "destructive",
      });
      return;
    }

    setIsLoading(true);
    try {
      const { data, error } = await supabase.auth.verifyOtp({
        email,
        token: code,
        type: "signup",
      });
      // #region agent log
      fetch('http://127.0.0.1:7338/ingest/6f9ced61-9c48-4ada-ab63-05319ecba97d',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'0c3999'},body:JSON.stringify({sessionId:'0c3999',runId:'run1',hypothesisId:'D',location:'VerifyOnboardingEmail.tsx:verifyOtp',message:'verifyOtp result',data:{codeLen:code.length,hasSession:!!data?.session,error:error?.message ?? null,status:(error as any)?.status ?? null,code:(error as any)?.code ?? null,hasPasswordFromState:!!passwordFromState},timestamp:Date.now()})}).catch(()=>{});
      // #endregion
      if (error) throw error;
      if (!data.session) {
        throw new Error("Email confirmed, but no session was returned. Try the code again.");
      }

      accountIdentity.current = accountIdentityFromUser(data.user ?? data.session.user, {
        email,
        first_name: location.state?.first_name,
        surname: location.state?.surname,
      });

      if (passwordFromState) {
        const { error: updateError } = await supabase.auth.updateUser({ password: passwordFromState });
        // #region agent log
        fetch('http://127.0.0.1:7338/ingest/6f9ced61-9c48-4ada-ab63-05319ecba97d',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'0c3999'},body:JSON.stringify({sessionId:'0c3999',runId:'run1',hypothesisId:'E',location:'VerifyOnboardingEmail.tsx:updateUser',message:'save password result',data:{error:updateError?.message ?? null,status:(updateError as any)?.status ?? null},timestamp:Date.now()})}).catch(()=>{});
        // #endregion
        if (updateError) {
          toast({
            title: "Could not save password",
            description: updateError.message || "Set a password below before continuing.",
            variant: "destructive",
          });
          setNeedsPassword(true);
          return;
        }
        finishOnboarding();
        return;
      }

      setNeedsPassword(true);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "That code is invalid or expired.";
      toast({
        title: "Verification failed",
        description: message,
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
    }
  };

  const onSavePassword = async (event: React.FormEvent) => {
    event.preventDefault();
    if (newPassword.length < 8) {
      toast({
        title: "Password must be at least 8 characters",
        description: "Choose a longer password to continue.",
        variant: "destructive",
      });
      return;
    }
    if (newPassword !== confirmPassword) {
      toast({
        title: "Passwords do not match",
        description: "Enter the same password in both fields.",
        variant: "destructive",
      });
      return;
    }

    setIsSavingPassword(true);
    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) throw error;
      finishOnboarding();
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "Could not save that password.";
      toast({
        title: "Could not save password",
        description: message,
        variant: "destructive",
      });
    } finally {
      setIsSavingPassword(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-background p-4">
      <div className="w-full max-w-md">
        <div className="bg-card rounded-lg shadow-xl p-8">
          <div className="flex items-center justify-center mb-6">
            <div className="rounded-full p-3 bg-primary/10">
              <Mail className="w-8 h-8 text-primary" />
            </div>
          </div>

          <h1 className="text-2xl font-bold text-center mb-2">
            {needsPassword ? "Set your password" : "Confirm your email"}
          </h1>
          <p className="text-muted-foreground text-center mb-6">
            {needsPassword
              ? "Email confirmed. Choose a password with at least 8 characters to continue."
              : email
                ? `Enter the eight-digit code sent to ${email}.`
                : "Open this page from account creation so we know which email to confirm."}
          </p>

          {email && !needsPassword ? (
            <form onSubmit={onSubmit} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="code">
                  Confirmation code <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  placeholder="12345678"
                  value={code}
                  onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 8))}
                  disabled={isLoading}
                  maxLength={8}
                />
              </div>

              <Button type="submit" className="w-full" disabled={isLoading || isResending}>
                {isLoading ? "Confirming..." : "Confirm email"}
              </Button>

              <p className="text-sm text-muted-foreground text-center">
                If you haven't received the code, please check that {email} is the right email address and try again,
                or resend the code.
              </p>

              <Button
                type="button"
                variant="outline"
                className="w-full"
                onClick={() => void sendCode()}
                disabled={isLoading || isResending}
              >
                {isResending ? "Sending code..." : "Resend code"}
              </Button>

              <Button
                type="button"
                variant="outline"
                className="w-full"
                onClick={() => navigate("/create-account")}
                disabled={isLoading}
              >
                <ArrowLeft className="mr-2 h-4 w-4" />
                Back to create account
              </Button>
            </form>
          ) : email && needsPassword ? (
            <form onSubmit={onSavePassword} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="new-password">
                  Password <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="new-password"
                  type="password"
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(event) => setNewPassword(event.target.value)}
                  disabled={isSavingPassword}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="confirm-password">
                  Confirm password <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="confirm-password"
                  type="password"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                  disabled={isSavingPassword}
                />
              </div>
              <Button type="submit" className="w-full" disabled={isSavingPassword}>
                {isSavingPassword ? "Saving password..." : "Save password and continue"}
              </Button>
            </form>
          ) : (
            <Button type="button" className="w-full" onClick={() => navigate("/create-account")}>
              <ArrowLeft className="mr-2 h-4 w-4" />
              Back to create account
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
