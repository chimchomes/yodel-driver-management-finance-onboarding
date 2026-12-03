import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/use-toast";
import { KeyRound } from "lucide-react";

const RECOVERY_FLAG = "dsp-password-recovery";

function hashHasRecoveryType(hash: string) {
  const params = new URLSearchParams(hash.startsWith("#") ? hash.slice(1) : hash);
  return params.get("type") === "recovery";
}

export default function ResetPassword() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const fromOnboarding = searchParams.get("from") === "onboarding";
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [checking, setChecking] = useState(true);
  const [hasRecoverySession, setHasRecoverySession] = useState(false);
  const captured = useRef(false);
  const recoveryExpected = useRef(false);

  if (!captured.current) {
    captured.current = true;
    const fromHash = hashHasRecoveryType(window.location.hash);
    if (fromHash) sessionStorage.setItem(RECOVERY_FLAG, "1");
    recoveryExpected.current = fromHash || sessionStorage.getItem(RECOVERY_FLAG) === "1";
  }

  const loginPath = fromOnboarding ? "/onboarding-login" : "/login";
  const forgotPath = fromOnboarding ? "/forgot-password?from=onboarding" : "/forgot-password";

  useEffect(() => {
    let active = true;

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      if (event === "PASSWORD_RECOVERY" && session) {
        sessionStorage.setItem(RECOVERY_FLAG, "1");
        setHasRecoverySession(true);
        setChecking(false);
      }
    });

    void supabase.auth.getSession().then(({ data }) => {
      if (!active) return;
      const allowed = recoveryExpected.current || sessionStorage.getItem(RECOVERY_FLAG) === "1";
      if (allowed && data.session) {
        setHasRecoverySession(true);
      } else {
        sessionStorage.removeItem(RECOVERY_FLAG);
        setHasRecoverySession(false);
      }
      setChecking(false);
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  const onSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (password.length < 8) {
      toast({
        title: "Password is too short",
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

    setIsLoading(true);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      if (!sessionData.session) {
        setHasRecoverySession(false);
        sessionStorage.removeItem(RECOVERY_FLAG);
        toast({
          title: "Reset link expired",
          description: "Request a new password reset email.",
          variant: "destructive",
        });
        return;
      }

      const { error } = await supabase.auth.updateUser({
        password,
        data: { requires_password_change: false },
      });
      if (error) throw error;

      sessionStorage.removeItem(RECOVERY_FLAG);
      const { error: signOutError } = await supabase.auth.signOut();
      if (signOutError) throw signOutError;

      toast({
        title: "Password updated",
        description: "Sign in with your new password.",
      });
      navigate(loginPath, { replace: true });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "Please try again.";
      toast({
        title: "Could not update password",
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
              <KeyRound className="w-8 h-8 text-primary" />
            </div>
          </div>

          <h1 className="text-2xl font-bold text-center mb-2">Choose a new password</h1>
          <p className="text-muted-foreground text-center mb-6">
            Enter a new password for your account. It must be at least 8 characters.
          </p>

          {checking ? (
            <p className="text-sm text-center text-muted-foreground">Checking your reset link...</p>
          ) : hasRecoverySession ? (
            <form onSubmit={onSubmit} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="password">
                  New password <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="password"
                  type="password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  disabled={isLoading}
                  autoComplete="new-password"
                  minLength={8}
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="confirm_password">
                  Confirm password <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="confirm_password"
                  type="password"
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                  disabled={isLoading}
                  autoComplete="new-password"
                  minLength={8}
                  required
                />
              </div>
              <Button type="submit" className="w-full" disabled={isLoading}>
                {isLoading ? "Updating password..." : "Update password"}
              </Button>
            </form>
          ) : (
            <div className="space-y-4">
              <p className="text-sm text-center text-muted-foreground">
                This reset link is invalid or has expired. Request a new one from the forgot password page.
              </p>
              <Button asChild className="w-full">
                <Link to={forgotPath}>Request a new link</Link>
              </Button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
