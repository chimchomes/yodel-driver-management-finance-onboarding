import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/use-toast";
import { PasswordChangePrompt } from "@/components/PasswordChangePrompt";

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
  { src: "/login-shots/supplier-payout.png", alt: "Supplier payout insight" },
] as const;

export default function Login() {
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [showPasswordChange, setShowPasswordChange] = useState(false);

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
        .select("id, active")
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
          if (driverData.active === false) {
            toast({
              title: "Access denied",
              description: "Your account is inactive. Please contact support.",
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
        if (driverData.active === false) {
          toast({
            title: "Access denied",
            description: "Your account is inactive. Please contact support.",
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
      <div className="min-h-screen grid lg:grid-cols-[minmax(0,2fr)_minmax(22rem,1fr)] bg-background text-foreground">
        {/* Marketing column — mockup C layout with OneNote copy + real screenshots */}
        <main className="pb-12">
          <div className="border-b border-border bg-[linear-gradient(135deg,hsl(var(--primary)/0.22),hsl(142_64%_45%/0.12)_70%,transparent),hsl(var(--sidebar-background))] px-6 py-10 md:px-14 md:py-12">
            <div className="mb-10 flex items-center gap-3 text-lg font-bold tracking-tight">
              <img
                src="/logo.png"
                alt="DSP Onboard"
                className="h-10 w-auto rounded-lg"
                onError={(e) => {
                  (e.target as HTMLImageElement).style.display = "none";
                }}
              />
              <span>DSP Onboard</span>
            </div>

            <div className="grid items-center gap-10 lg:grid-cols-[1.2fr_1fr]">
              <div>
                <h1 className="mb-4 text-4xl font-bold leading-[1.08] tracking-tight md:text-5xl">
                  From first application to{" "}
                  <span className="text-[hsl(142_64%_45%)]">payday</span>, without the paperwork.
                </h1>
                <p className="mb-6 text-base leading-relaxed text-muted-foreground md:text-lg">
                  Drivers apply from their phone. Your office reviews, approves and pays them from one system built for delivery service partners.
                </p>
                <ul className="grid gap-3">
                  {FEATURES.map((item) => (
                    <li key={item} className="flex items-center gap-3 font-semibold">
                      <span
                        aria-hidden
                        className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-[hsl(142_64%_45%)] text-xs font-extrabold text-primary-foreground"
                      >
                        ✓
                      </span>
                      {item}
                    </li>
                  ))}
                </ul>
              </div>

              <div className="justify-self-center w-full max-w-md">
                <div className="group relative z-0 overflow-hidden rounded-2xl border-2 border-border bg-card shadow-modern-lg transition-all duration-300 ease-out hover:z-10 hover:-translate-y-2 hover:scale-[1.06] hover:shadow-[0_20px_40px_-12px_rgba(0,0,0,0.55),0_0_0_1px_hsl(var(--primary)/0.25)]">
                  <img
                    src="/login-shots/profitability.png"
                    alt="Financial reports and profitability breakdown"
                    className="block h-56 w-full object-cover object-top transition-transform duration-300 ease-out will-change-transform group-hover:scale-[1.03] md:h-64"
                  />
                </div>
                <p className="mt-3 text-center text-xs text-muted-foreground">
                  Company metrics &amp; insights
                </p>
              </div>
            </div>
          </div>

          <section className="px-6 pt-12 md:px-14">
            <h2 className="mb-1 text-2xl font-bold tracking-tight">One record, from invite to payday</h2>
            <p className="mb-8 text-muted-foreground">
              Every step updates the same driver record, so nothing gets typed twice.
            </p>
            <div className="relative grid gap-6 md:grid-cols-5">
              <div
                aria-hidden
                className="pointer-events-none absolute left-[6%] right-[6%] top-[1.15rem] hidden h-0.5 bg-gradient-to-r from-primary to-[hsl(142_64%_45%)] md:block"
              />
              {WORKFLOW.map((step, index) => {
                const isLast = index === WORKFLOW.length - 1;
                return (
                  <div key={step.title} className="relative grid grid-cols-[2.3rem_1fr] gap-3 text-left md:block md:text-center">
                    <div
                      className={`mx-0 mb-0 grid h-9 w-9 place-items-center rounded-full border-2 bg-background text-sm font-extrabold md:mx-auto md:mb-3 ${
                        isLast
                          ? "border-[hsl(142_64%_45%)] text-[hsl(142_64%_45%)]"
                          : "border-primary text-primary"
                      }`}
                    >
                      {isLast ? "£" : index + 1}
                    </div>
                    <div>
                      <h3 className="mb-1 text-sm font-bold md:text-[0.95rem]">{step.title}</h3>
                      <p className="text-xs leading-snug text-muted-foreground md:text-[0.8rem]">{step.body}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="px-6 pt-12 md:px-14">
            <h2 className="mb-1 text-2xl font-bold tracking-tight">App insights</h2>
            <p className="mb-6 text-muted-foreground">Rates, invoices and expenses — from the live product.</p>
            <div className="grid gap-4 md:grid-cols-3">
              {SHOTS.map((shot) => (
                <figure
                  key={shot.src}
                  className="group relative z-0 overflow-hidden rounded-xl border-2 border-border bg-card shadow-modern transition-all duration-300 ease-out hover:z-10 hover:-translate-y-2 hover:scale-[1.07] hover:shadow-[0_18px_36px_-10px_rgba(0,0,0,0.55),0_0_0_1px_hsl(var(--primary)/0.25)]"
                >
                  <div className="h-44 w-full overflow-hidden bg-muted/30">
                    <img
                      src={shot.src}
                      alt={shot.alt}
                      className="block h-full w-full object-cover object-top transition-transform duration-300 ease-out will-change-transform group-hover:scale-[1.04]"
                    />
                  </div>
                  <figcaption className="border-t border-border px-3 py-2 text-xs text-muted-foreground">
                    {shot.alt}
                  </figcaption>
                </figure>
              ))}
            </div>
          </section>
        </main>

        {/* Login panel — same behaviour as before, old logo kept */}
        <aside className="flex flex-col justify-center border-t border-border bg-card p-6 lg:sticky lg:top-0 lg:h-screen lg:border-l lg:border-t-0 lg:order-none order-first">
          <div className="mx-auto w-full max-w-md animate-fade-in rounded-2xl border-2 border-border bg-background p-8 shadow-modern-lg">
            <div className="mb-8 flex items-center justify-center animate-slide-up">
              <div className="rounded-2xl bg-primary/10 p-4">
                <img
                  src="/logo.png"
                  alt="DSP Logo"
                  className="h-32 w-auto"
                  onError={(e) => {
                    (e.target as HTMLImageElement).style.display = "none";
                  }}
                />
              </div>
            </div>

            <div className="mb-8 text-center animate-slide-up">
              <h1 className="mb-3 text-4xl font-bold text-foreground">DSP Portal</h1>
              <p className="text-base font-medium text-muted-foreground">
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
          </div>

          <div className="mx-auto mt-5 flex max-w-md flex-wrap justify-center gap-2">
            {["Drivers", "HR", "Finance", "Admins"].map((role) => (
              <span
                key={role}
                className="rounded-full border border-border px-2.5 py-1 text-xs text-muted-foreground"
              >
                {role}
              </span>
            ))}
          </div>

          <p className="mx-auto mt-4 max-w-md text-center text-xs text-muted-foreground">
            <Link to="/data-request" className="underline hover:text-foreground">
              Data Request
            </Link>
          </p>
        </aside>
      </div>
    </>
  );
}
