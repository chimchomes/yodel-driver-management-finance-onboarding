import { useEffect, useState } from "react";
import { Link, useNavigate, useLocation } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/use-toast";
import { Lock, LogIn } from "lucide-react";
import { PasswordChangePrompt } from "@/components/PasswordChangePrompt";
import { rejectIfTenantDisabled, showTenantDisabledNotice } from "@/lib/tenantAccess";

export default function OnboardingLogin() {
  const navigate = useNavigate();
  const location = useLocation() as { state?: { email?: string; first_name?: string; surname?: string } };
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [showPasswordChange, setShowPasswordChange] = useState(false);

  useEffect(() => {
    showTenantDisabledNotice();
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);

    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });
      // #region agent log
      fetch('http://127.0.0.1:7338/ingest/6f9ced61-9c48-4ada-ab63-05319ecba97d',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'0c3999'},body:JSON.stringify({sessionId:'0c3999',runId:'run1',hypothesisId:'A,E',location:'OnboardingLogin.tsx:signIn',message:'onboarding login result',data:{emailHasPlus:email.includes('+'),error:error?.message ?? null,status:(error as any)?.status ?? null,code:(error as any)?.code ?? null,emailConfirmed:!!data?.user?.email_confirmed_at},timestamp:Date.now()})}).catch(()=>{});
      // #endregion

      if (error) {
        if (/email[\s_-]*not[\s_-]*confirmed/i.test(error.message || "")) {
          toast({
            title: "Confirm your email",
            description: "Enter the eight-digit code sent to your email before you can log in.",
            variant: "destructive",
          });
          return;
        }
        throw error;
      }
      if (!data.user) throw new Error("No user data returned");

      if (!data.user.email_confirmed_at) {
        try {
          await supabase.auth.signOut();
        } catch {
          // Still refuse entry if sign-out fails.
        }
        toast({
          title: "Confirm your email",
          description: "Enter the eight-digit code sent to your email before you can log in.",
          variant: "destructive",
        });
        return;
      }

      if (await rejectIfTenantDisabled()) {
        showTenantDisabledNotice();
        setIsLoading(false);
        return;
      }

      const requiresPasswordChange = data.user?.user_metadata?.requires_password_change;
      if (requiresPasswordChange) {
        setShowPasswordChange(true);
        setIsLoading(false);
        return;
      }

      // Check user role to ensure they're an onboarding user
      const { data: roles } = await supabase
        .from("user_roles")
        .select("role")
        .eq("user_id", data.user.id);

      let hasOnboardingRole = roles?.some(r => r.role === "onboarding");
      
      // If user doesn't have onboarding role but is new, assign it
      // This handles the case where account was created but role wasn't assigned yet
      if (!hasOnboardingRole) {
        const { error: assignError } = await supabase.rpc("assign_user_role", {
          p_user_id: data.user.id,
          p_role: "onboarding",
        });
        
        if (!assignError) {
          hasOnboardingRole = true;
        } else {
          // If they're not an onboarding user and we can't assign the role, deny access
          toast({ 
            title: "Access denied", 
            description: "This login is only for onboarding applicants",
            variant: "destructive"
          });
          setIsLoading(false);
          return;
        }
      }

      // Check for existing onboarding session
      const { data: session } = await supabase
        .from("onboarding_sessions")
        .select("*")
        .eq("user_id", data.user.id)
        .maybeSingle();

      toast({ title: "Welcome back!" });
      
      // If there's a saved session, redirect to onboarding page with auto-load
      if (session) {
        navigate("/onboarding?autoload=true");
      } else {
        // No saved session: create a starter session and prefill names when available
        const first_name = (location?.state as any)?.first_name || (data.user.user_metadata as any)?.first_name || null;
        const surname = (location?.state as any)?.surname || (data.user.user_metadata as any)?.surname || null;

        try {
          const { error: upsertError } = await supabase.functions.invoke("upsert-onboarding-session", {
            body: {
              email: data.user.email,
              fullName: [first_name, surname].filter(Boolean).join(" ") || null,
              ownershipType: "own",
              current_step: 1,
              data: {
                first_name: first_name || null,
                surname: surname || null,
              },
            },
          });
          if (upsertError) {
            let detail = upsertError.message;
            try { const body = await (upsertError as any).context?.json?.(); if (body?.error) detail = body.error; } catch {}
            throw new Error(detail);
          }
        } catch (e) {
          // non-fatal: continue navigation even if prefill fails
        }
        navigate("/onboarding?autoload=true");
      }
    } catch (error: any) {
      toast({ title: "Login failed", description: error.message, variant: "destructive" });
    } finally {
      setIsLoading(false);
    }
  };

  const handlePasswordChangeComplete = async () => {
    setShowPasswordChange(false);
    
    // Sign out the user
    await supabase.auth.signOut();
    
    toast({ 
      title: "Password updated", 
      description: "Please sign in again with your new password." 
    });
    
    // Redirect to onboarding login page
    navigate("/onboarding-login");
  };

  return (
    <>
      <PasswordChangePrompt open={showPasswordChange} onComplete={handlePasswordChangeComplete} />
      <div className="relative flex min-h-screen min-w-0 w-full max-w-[100vw] items-center justify-center overflow-x-hidden bg-gradient-to-br from-background via-muted/20 to-background p-4 sm:p-6">
        <div className="relative z-10 w-full max-w-md min-w-0 animate-fade-in">
          <div className="rounded-2xl border-2 border-border bg-card p-5 shadow-modern-lg sm:p-8">
            <div className="mb-6 flex items-center justify-center animate-slide-up sm:mb-8">
              <div className="rounded-2xl bg-primary/10 p-3 sm:p-4">
                <img 
                  src="/logo.png" 
                  alt="DSP Logo" 
                  className="h-20 w-auto max-h-[18vh] max-w-full sm:h-24"
                  onError={(e) => {
                    const target = e.target as HTMLImageElement;
                    target.style.display = 'none';
                  }}
                />
              </div>
            </div>

            <div className="mb-6 text-center animate-slide-up sm:mb-8">
              <h1 className="mb-3 text-3xl font-bold text-foreground sm:text-4xl">Continue Application</h1>
              <p className="text-base font-medium text-muted-foreground">
                Log in with your email and password to resume your onboarding.
              </p>
            </div>
            
            <form onSubmit={handleLogin} className="space-y-5 animate-slide-up">
              <div className="space-y-2">
                <Label htmlFor="email" className="text-base font-semibold text-foreground">Email</Label>
                <Input
                  id="email"
                  type="email"
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  className="h-12 text-base font-medium bg-background border-2 border-border focus:ring-2 focus:ring-primary transition-all"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="password" className="text-base font-semibold text-foreground">Password</Label>
                <Input
                  id="password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  className="h-12 text-base font-medium bg-background border-2 border-border focus:ring-2 focus:ring-primary transition-all"
                />
                <Link
                  to="/forgot-password?from=onboarding"
                  className="inline-block text-xs font-normal text-muted-foreground hover:text-muted-foreground/80 hover:underline"
                >
                  Forgot your password?
                </Link>
              </div>

              <Button type="submit" className="w-full h-12 text-base font-bold shadow-modern hover:shadow-modern-lg transition-all duration-200 bg-primary hover:bg-primary/90" disabled={isLoading}>
                <LogIn className="mr-2 h-4 w-4" />
                {isLoading ? "Signing in..." : "Sign In"}
              </Button>

              <Button type="button" variant="outline" className="w-full h-12 text-base font-semibold border-2 hover:bg-muted/50 transition-all duration-200" onClick={() => navigate("/onboarding")}>
                Back to Onboarding
              </Button>

              <p className="pt-2 text-center text-xs text-muted-foreground">
                <Link to="/data-request" className="underline hover:text-foreground">
                  Data Request
                </Link>
              </p>
            </form>
          </div>
        </div>
      </div>
    </>
  );
}
