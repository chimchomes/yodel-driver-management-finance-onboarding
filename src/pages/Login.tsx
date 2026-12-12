import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/use-toast";
import { PasswordChangePrompt } from "@/components/PasswordChangePrompt";
import { resolveDriverStatus } from "@/lib/driverStatus";
import { rejectIfTenantDisabled, showTenantDisabledNotice } from "@/lib/tenantAccess";

const FEATURES = [
  "Driver onboarding",
  "Driver & Staff management",
  "Incident and expense",
  "Pay rates allocation",
  "Invoice and payslips",
  "VAT tracking",
  "Company metrics & insights",
] as const;

const WORKFLOW = [
  {
    title: "Assign Operator ID",
    body: "Link each driver to their Yodel operator ID and tour.",
  },
  {
    title: "Set Rates",
    body: "Set tour rates and per-driver overrides for the pay run.",
  },
  {
    title: "Upload Invoice",
    body: "Upload the weekly Yodel invoice PDF for processing.",
  },
  {
    title: "Allocate Adjustments",
    body: "Apply premiums, deductions and other adjustments.",
  },
  {
    title: "Generate Payslip",
    body: "Publish payslips drivers can open in the app.",
  },
] as const;

const SHOTS = [
  { src: "/login-shots/driver-invoices.png", alt: "Driver invoices insights" },
  { src: "/login-shots/expenses.png", alt: "Internal expenses and VAT" },
  { src: "/login-shots/profitability.png", alt: "Company metrics & insights" },
  { src: "/login-shots/supplier-payout.png", alt: "Supplier payout insight" },
] as const;

export default function Login() {
  const navigate = useNavigate();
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

      if (error) {
        console.error("Authentication error:", error);
        const message = error.message || "";
        if (/email[\s_-]*not[\s_-]*confirmed/i.test(message)) {
          toast({
            title: "Confirm your email",
            description: "Enter the eight-digit code sent to your email before you can log in.",
            variant: "destructive",
          });
          setIsLoading(false);
          return;
        }
        // Provide more specific error messages
        if (message.includes("Invalid login credentials") || message.includes("email") || message.includes("password")) {
          toast({
            title: "Login failed",
            description: "Invalid email or password. Please check your credentials and try again.",
            variant: "destructive",
          });
        } else {
          toast({
            title: "Login failed",
            description: error.message || "An error occurred during login. Please try again.",
            variant: "destructive",
          });
        }
        setIsLoading(false);
        return;
      }
      
      if (!data.user) {
        toast({
          title: "Login failed",
          description: "No user data returned. Please try again.",
          variant: "destructive",
        });
        setIsLoading(false);
        return;
      }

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
        setIsLoading(false);
        return;
      }

      if (await rejectIfTenantDisabled()) {
        showTenantDisabledNotice();
        setIsLoading(false);
        return;
      }

      // Check if password change is required
      const requiresPasswordChange = data.user?.user_metadata?.requires_password_change;
      
      if (requiresPasswordChange) {
        setShowPasswordChange(true);
        setIsLoading(false);
        return;
      }

      // Log the login activity (non-blocking - don't fail login if this fails)
      // Fire and forget - errors won't block login since we're not awaiting
      void supabase.rpc('log_activity', {
        p_action_type: 'login',
        p_resource_type: null,
        p_resource_id: null,
        p_action_details: null
      });

      // Check for returnTo parameter (for continuing onboarding)
      const params = new URLSearchParams(window.location.search);
      const returnTo = params.get('returnTo');
      
      if (returnTo === 'onboarding') {
        // Check if user has an onboarding session
        const { data: sessionData } = await supabase
          .from("onboarding_sessions")
          .select("*")
          .eq("user_id", data.user.id)
          .eq("completed", false)
          .maybeSingle();

        if (sessionData) {
          toast({
            title: "Welcome back!",
            description: "Continuing your application.",
          });
          navigate("/onboarding");
          return;
        }
      }

      // Check user roles to determine redirect
      const { data: roles, error: rolesError } = await supabase
        .from("user_roles")
        .select("role")
        .eq("user_id", data.user.id);

      // Check if user is a driver by user_id (RLS-safe) - do this regardless of roles query result
      const { data: driverData, error: driverError } = await supabase
        .from("driver_profiles")
        .select("*")
        .eq("user_id", data.user.id)
        .maybeSingle();

      const roleList = roles?.map(r => r.role) || [];
      
      console.log("User ID:", data.user.id);
      console.log("User email:", data.user.email);
      console.log("User roles:", roleList);
      console.log("Driver data:", driverData);
      console.log("Roles error:", rolesError);
      console.log("Driver error:", driverError);

      toast({
        title: "Welcome back!",
        description: "Successfully logged in.",
      });

      // Redirect based on role priority: Admin > Finance > HR > Driver > Inactive
      // If roles query failed, try to infer from driver record or other data
      
      // If we have roles, use them
      if (!rolesError && roles && roles.length > 0) {
        if (roleList.includes("master_admin")) {
          navigate("/masteradmin");
          return;
        } else if (roleList.includes("admin")) {
          navigate("/admin");
          return;
        } else if (roleList.includes("finance")) {
          navigate("/finance");
          return;
        } else if (roleList.includes("hr")) {
          navigate("/hr");
          return;
        } else if (roleList.includes("inactive")) {
          toast({
            title: "Access denied",
            description: "Your account is inactive. Please contact support.",
            variant: "destructive",
          });
          setIsLoading(false);
          return;
        } else if (roleList.includes("driver")) {
        if (driverData) {
          const driverStatus = resolveDriverStatus(driverData as Record<string, unknown>);
          if (driverStatus === "deleted" || driverStatus === "inactive") {
            toast({
              title: "Access denied",
              description:
                driverStatus === "deleted"
                  ? "This account has been permanently deleted."
                  : "Your account is inactive. Please contact support.",
              variant: "destructive",
            });
            setIsLoading(false);
            return;
          }
          navigate("/dashboard");
        } else {
            navigate("/dashboard");
          }
          return;
        } else if (roleList.includes("onboarding")) {
          navigate("/onboarding");
          return;
        }
      }
      
      // If roles query failed or no roles found, try to infer from driver record
      if (driverData && !driverError) {
        // User has driver record - likely a driver
        const driverStatus = resolveDriverStatus(driverData as Record<string, unknown>);
        if (driverStatus === "deleted" || driverStatus === "inactive") {
          toast({
            title: "Access denied",
            description:
              driverStatus === "deleted"
                ? "This account has been permanently deleted."
                : "Your account is inactive. Please contact support.",
            variant: "destructive",
          });
          setIsLoading(false);
          return;
        }
        navigate("/dashboard");
        return;
      }
      
      // If roles query failed, try alternative: check via role_profiles view
      if (rolesError) {
        try {
          const { data: roleProfile } = await supabase
            .from("role_profiles")
            .select("role")
            .eq("user_id", data.user.id)
            .limit(1)
            .maybeSingle();
          
          if (roleProfile) {
            const inferredRole = roleProfile.role;
            if (inferredRole === "admin") {
              navigate("/admin");
              return;
            } else if (inferredRole === "finance") {
              navigate("/finance");
              return;
            } else if (inferredRole === "hr") {
              navigate("/hr");
              return;
            } else if (inferredRole === "driver") {
              navigate("/dashboard");
              return;
            } else if (inferredRole === "onboarding") {
              navigate("/onboarding");
              return;
            }
          }
        } catch (altError) {
          console.error("Alternative role check also failed:", altError);
        }
      }
      
      // Last resort: if we have no roles and no driver record, show error
      if (!rolesError && (!roles || roles.length === 0)) {
        toast({
          title: "Access denied",
          description: `Your account (${data.user.email}) has no assigned role. Please contact support to have a role assigned.`,
          variant: "destructive",
        });
        setIsLoading(false);
        return;
      } else if (rolesError) {
        toast({
          title: "Login issue",
          description: `Unable to verify your account roles. Error: ${rolesError.message}. Please contact support.`,
          variant: "destructive",
        });
        setIsLoading(false);
        return;
      }
    } catch (error: any) {
      toast({
        title: "Login failed",
        description: error.message,
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
    }
  };

  const handlePasswordChangeComplete = async () => {
    setShowPasswordChange(false);
    toast({
      title: "Password updated",
      description: "Your password has been changed successfully.",
    });
    
    // Get user roles to redirect appropriately
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      navigate("/login");
      return;
    }

    const { data: roles } = await supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", user.id);

    // Check if user is a driver
    const { data: driverData } = await supabase
      .from("driver_profiles")
      .select("id")
      .eq("user_id", user.id)
      .maybeSingle();

          if (roles?.some(r => r.role === "master_admin")) {
            navigate("/masteradmin");
          } else if (roles?.some(r => r.role === "admin")) {
            navigate("/admin");
          } else if (roles?.some(r => r.role === "finance")) {
            navigate("/finance");
          } else if (roles?.some(r => r.role === "hr")) {
            navigate("/hr");
          } else if (roles?.some(r => r.role === "inactive")) {
            toast({
              title: "Access denied",
              description: "Your account is inactive. Please contact support.",
              variant: "destructive",
            });
            navigate("/login");
          } else if (driverData) {
            navigate("/dashboard");
          } else if (roles?.some(r => r.role === "onboarding")) {
            navigate("/onboarding");
          } else {
            navigate("/dashboard");
          }
  };

  return (
    <>
      <PasswordChangePrompt open={showPasswordChange} onComplete={handlePasswordChangeComplete} />
      <div className="relative min-h-screen min-w-0 w-full max-w-[100vw] overflow-x-hidden bg-background text-foreground">
        {/* Desktop / large: top-right CTAs (unchanged placement) */}
        <div className="absolute right-4 top-4 z-20 hidden flex-wrap items-center justify-end gap-2 md:flex sm:right-6 sm:top-6">
          <Button
            asChild
            className="h-10 px-4 text-sm font-bold shadow-modern transition-all duration-200 bg-[#f4f4f5] text-black hover:bg-[#e4e4e7]"
          >
            <Link to="/subscribe">Subscribe</Link>
          </Button>
          <Button
            asChild
            className="h-10 px-4 text-sm font-bold shadow-modern transition-all duration-200 bg-primary text-primary-foreground hover:bg-primary/90 hover:shadow-modern-lg"
          >
            <a href="#sign-in">Sign in</a>
          </Button>
          <Button
            asChild
            variant="outline"
            className="h-10 border-2 border-[hsl(142_64%_45%)] px-4 text-sm font-semibold text-foreground transition-all duration-200 hover:bg-muted/50"
          >
            <Link to="/onboarding">Onboarding</Link>
          </Button>
        </div>
        <main className="mx-auto flex w-full min-w-0 max-w-5xl flex-col items-stretch px-4 pb-12 pt-4 sm:px-6 sm:pt-6 md:px-8 md:pt-8">
          {/* Brand + hero copy (former left-column top) */}
          <header className="mb-8 min-w-0 text-center sm:mb-10">
            <div className="mb-5 flex min-w-0 flex-col items-start gap-3 sm:mb-6">
              <div className="flex min-w-0 items-center justify-start gap-3 text-left text-base font-bold tracking-tight sm:text-lg">
                <img
                  src="/logo.png"
                  alt="DSP Onboard"
                  className="h-8 w-auto max-w-full shrink-0 rounded-lg sm:h-10"
                  onError={(e) => {
                    (e.target as HTMLImageElement).style.display = "none";
                  }}
                />
                <span className="min-w-0 break-words">DSP Onboard</span>
              </div>
              {/* Mobile: CTAs under logo so they never collide */}
              <div className="flex w-full min-w-0 flex-wrap items-center justify-start gap-2 md:hidden">
                <Button
                  asChild
                  className="h-9 shrink-0 px-3 text-sm font-bold shadow-modern transition-all duration-200 bg-[#f4f4f5] text-black hover:bg-[#e4e4e7]"
                >
                  <Link to="/subscribe">Subscribe</Link>
                </Button>
                <Button
                  asChild
                  className="h-9 shrink-0 px-3 text-sm font-bold shadow-modern transition-all duration-200 bg-primary text-primary-foreground hover:bg-primary/90 hover:shadow-modern-lg"
                >
                  <a href="#sign-in">Sign in</a>
                </Button>
                <Button
                  asChild
                  variant="outline"
                  className="h-9 shrink-0 border-2 border-[hsl(142_64%_45%)] px-3 text-sm font-semibold text-foreground transition-all duration-200 hover:bg-muted/50"
                >
                  <Link to="/onboarding">Onboarding</Link>
                </Button>
              </div>
            </div>
            <h1 className="mx-auto mb-3 max-w-3xl text-balance text-3xl font-bold leading-[1.08] tracking-tight sm:text-4xl md:text-5xl">
              From first application to{" "}
              <span className="text-[hsl(142_64%_45%)]">payday</span>, without the paperwork.
            </h1>
            <p className="mx-auto mb-6 max-w-2xl text-base leading-relaxed text-muted-foreground md:text-lg">
              Drivers apply from their phone. Your office reviews, approves and pays them from one system built for delivery service partners.
            </p>
            <ul className="mx-auto grid max-w-2xl gap-2 text-left sm:grid-cols-2 sm:gap-3">
              {FEATURES.map((item) => (
                <li key={item} className="flex min-w-0 items-start gap-3 font-semibold">
                  <span
                    aria-hidden
                    className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-md bg-[hsl(142_64%_45%)] text-xs font-extrabold text-primary-foreground"
                  >
                    ✓
                  </span>
                  <span className="min-w-0 break-words text-sm sm:text-base">{item}</span>
                </li>
              ))}
            </ul>
          </header>

          {/* Centered login — focal point */}
          <section
            id="sign-in"
            aria-label="Sign in"
            className="relative mx-auto mb-10 w-full max-w-md min-w-0 scroll-mt-24 sm:mb-12"
          >
            <div className="pointer-events-none absolute -inset-4 -z-10 rounded-[2rem] bg-[linear-gradient(135deg,hsl(var(--primary)/0.18),hsl(142_64%_45%/0.10)_55%,transparent)] blur-sm sm:-inset-6" />
            <div className="w-full min-w-0 animate-fade-in rounded-2xl border-2 border-border bg-card p-5 shadow-modern-lg sm:p-8">
              <div className="mb-5 flex items-center justify-center animate-slide-up sm:mb-6">
                <div className="rounded-2xl bg-primary/10 p-3 sm:p-4">
                  <img
                    src="/logo.png"
                    alt="DSP Logo"
                    className="h-16 w-auto max-h-[16vh] max-w-full sm:h-20"
                    onError={(e) => {
                      (e.target as HTMLImageElement).style.display = "none";
                    }}
                  />
                </div>
              </div>

              <div className="mb-5 text-center animate-slide-up sm:mb-6">
                <h2 className="mb-2 text-2xl font-bold text-foreground sm:text-3xl">DSP Portal</h2>
                <p className="text-sm font-medium text-muted-foreground sm:text-base">
                  Sign in to access your deliveries
                </p>
              </div>

              <form onSubmit={handleLogin} className="space-y-5 animate-slide-up">
                <div className="space-y-2">
                  <Label htmlFor="email" className="text-base font-semibold text-foreground">Email</Label>
                  <Input
                    id="email"
                    type="email"
                    placeholder="driver@example.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                    className="h-12 w-full min-w-0 text-base font-medium bg-background border-2 border-border focus:ring-2 focus:ring-primary transition-all"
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
                    className="h-12 w-full min-w-0 text-base font-medium bg-background border-2 border-border focus:ring-2 focus:ring-primary transition-all"
                  />
                  <Link
                    to="/forgot-password"
                    className="inline-block text-xs font-normal text-muted-foreground hover:text-muted-foreground/80 hover:underline"
                  >
                    Forgot your password?
                  </Link>
                </div>

                <Button
                  type="submit"
                  className="w-full h-12 text-base font-bold shadow-modern hover:shadow-modern-lg transition-all duration-200 bg-primary hover:bg-primary/90"
                  disabled={isLoading}
                >
                  {isLoading ? "Signing in..." : "Sign In"}
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  className="w-full h-12 text-base font-semibold border-2 border-[hsl(142_64%_45%)] text-foreground hover:bg-muted/50 transition-all duration-200"
                  onClick={() => navigate("/onboarding")}
                >
                  Onboarding
                </Button>
              </form>

              <div className="mt-5 flex flex-wrap justify-center gap-2">
                {["Drivers", "HR", "Finance", "Admins"].map((role) => (
                  <span
                    key={role}
                    className="rounded-full border border-border px-2.5 py-1 text-xs text-muted-foreground"
                  >
                    {role}
                  </span>
                ))}
              </div>
            </div>
          </section>

          {/* One record / invoice-to-payday route — below login */}
          <section className="min-w-0 border-t border-border pt-10">
            <h2 className="mb-1 text-center text-xl font-bold tracking-tight sm:text-2xl">
              One record, from invite to payday
            </h2>
            <p className="mx-auto mb-8 max-w-2xl text-center text-muted-foreground">
              Every step updates the same driver record, so nothing gets typed twice.
            </p>
            <div className="relative grid min-w-0 gap-6 md:grid-cols-5">
              <div
                aria-hidden
                className="pointer-events-none absolute left-[6%] right-[6%] top-[1.15rem] hidden h-0.5 bg-gradient-to-r from-primary to-[hsl(142_64%_45%)] md:block"
              />
              {WORKFLOW.map((step, index) => {
                const isLast = index === WORKFLOW.length - 1;
                return (
                  <div
                    key={step.title}
                    className="relative grid min-w-0 grid-cols-[2.3rem_minmax(0,1fr)] gap-3 text-left md:block md:text-center"
                  >
                    <div
                      className={`mx-0 mb-0 grid h-9 w-9 shrink-0 place-items-center rounded-full border-2 bg-background text-sm font-extrabold md:mx-auto md:mb-3 ${
                        isLast
                          ? "border-[hsl(142_64%_45%)] text-[hsl(142_64%_45%)]"
                          : "border-primary text-primary"
                      }`}
                    >
                      {isLast ? "£" : index + 1}
                    </div>
                    <div className="min-w-0">
                      <h3 className="mb-1 break-words text-sm font-bold md:text-[0.95rem]">{step.title}</h3>
                      <p className="break-words text-xs leading-snug text-muted-foreground md:text-[0.8rem]">
                        {step.body}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Product shots — 2x2 at typical 100% zoom; four-across from xl (~90% / wide viewports) */}
          <section className="min-w-0 pt-10">
            <h2 className="mb-1 text-center text-xl font-bold tracking-tight sm:text-2xl">App insights</h2>
            <p className="mb-6 text-center text-muted-foreground">
              Rates, invoices and expenses — from the live product.
            </p>
            <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {SHOTS.map((shot) => (
                <figure
                  key={shot.src}
                  className="group relative z-0 flex min-w-0 flex-col overflow-hidden rounded-xl border-2 border-border bg-card shadow-modern transition-all duration-300 ease-out hover:z-10 hover:-translate-y-1 hover:scale-[1.02] hover:shadow-[0_18px_36px_-10px_rgba(0,0,0,0.55),0_0_0_1px_hsl(var(--primary)/0.25)]"
                >
                  <div className="relative aspect-[16/10] w-full min-h-[11rem] max-w-full overflow-hidden bg-[hsl(222_47%_8%)]">
                    <img
                      src={shot.src}
                      alt={shot.alt}
                      loading="lazy"
                      decoding="async"
                      className="absolute inset-0 m-auto box-border h-full w-full max-h-full max-w-full object-contain object-center p-1.5 transition-transform duration-300 ease-out will-change-transform group-hover:scale-[1.02]"
                    />
                  </div>
                  <figcaption className="break-words border-t border-border px-3 py-2 text-xs text-muted-foreground">
                    {shot.alt}
                  </figcaption>
                </figure>
              ))}
            </div>
          </section>
        </main>
      </div>
    </>
  );
}
