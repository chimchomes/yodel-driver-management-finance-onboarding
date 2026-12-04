import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/use-toast";
import { ArrowLeft, Mail } from "lucide-react";

export default function VerifyOnboardingEmail() {
  const navigate = useNavigate();
  const location = useLocation() as { state?: { email?: string } };
  const email = location.state?.email?.trim() ?? "";
  const [code, setCode] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [isResending, setIsResending] = useState(false);

  const sendCode = async () => {
    if (!email) return;
    setIsResending(true);
    try {
      const { error } = await supabase.auth.resend({ type: "signup", email });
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
      if (error) throw error;
      if (!data.session) {
        throw new Error("Email confirmed, but no session was returned. Try the code again.");
      }

      toast({
        title: "Email confirmed",
        description: "Continue your onboarding application.",
      });
      navigate("/onboarding?autoload=true");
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

  return (
    <div className="min-h-screen flex items-center justify-center bg-background p-4">
      <div className="w-full max-w-md">
        <div className="bg-card rounded-lg shadow-xl p-8">
          <div className="flex items-center justify-center mb-6">
            <div className="rounded-full p-3 bg-primary/10">
              <Mail className="w-8 h-8 text-primary" />
            </div>
          </div>

          <h1 className="text-2xl font-bold text-center mb-2">Confirm your email</h1>
          <p className="text-muted-foreground text-center mb-6">
            {email
              ? `Enter the eight-digit code sent to ${email}.`
              : "Open this page from account creation so we know which email to confirm."}
          </p>

          {email ? (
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
