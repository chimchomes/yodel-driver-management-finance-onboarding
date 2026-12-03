import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/use-toast";
import { ArrowLeft, KeyRound } from "lucide-react";

export default function ForgotPassword() {
  const [searchParams] = useSearchParams();
  const fromOnboarding = searchParams.get("from") === "onboarding";
  const [email, setEmail] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [sent, setSent] = useState(false);

  const loginPath = fromOnboarding ? "/onboarding-login" : "/login";

  const onSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = email.trim();
    if (!trimmed) return;

    setIsLoading(true);
    try {
      const redirectUrl = new URL("/reset-password", window.location.origin);
      if (fromOnboarding) {
        redirectUrl.searchParams.set("from", "onboarding");
      }

      const { error } = await supabase.auth.resetPasswordForEmail(trimmed, {
        redirectTo: redirectUrl.toString(),
      });
      if (error) throw error;

      setSent(true);
      toast({
        title: "Check your email",
        description: "Check your email for a password reset link.",
      });
    } catch (error: unknown) {
      console.error("Password reset request failed:", error);
      toast({
        title: "Could not send reset email",
        description: "Please wait a minute and try again.",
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

          <h1 className="text-2xl font-bold text-center mb-2">Reset your password</h1>
          <p className="text-muted-foreground text-center mb-6">
            Enter your email and we will send you a link to choose a new password.
          </p>

          {sent ? (
            <div className="space-y-4">
              <p className="text-sm text-center text-muted-foreground">
                Check your email for a password reset link. You can close this page after it arrives.
              </p>
              <Button asChild variant="outline" className="w-full">
                <Link to={loginPath}>
                  <ArrowLeft className="mr-2 h-4 w-4" />
                  Back to sign in
                </Link>
              </Button>
            </div>
          ) : (
            <form onSubmit={onSubmit} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="email">
                  Email Address <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="email"
                  type="email"
                  placeholder="you@example.com"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  disabled={isLoading}
                  required
                  autoComplete="email"
                />
              </div>

              <Button type="submit" className="w-full" disabled={isLoading}>
                {isLoading ? "Sending link..." : "Send reset link"}
              </Button>

              <Button asChild variant="outline" className="w-full">
                <Link to={loginPath}>
                  <ArrowLeft className="mr-2 h-4 w-4" />
                  Back to sign in
                </Link>
              </Button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
