import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/use-toast";
import { UserPlus, ArrowLeft } from "lucide-react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";

const accountSchema = z
  .object({
    first_name: z.string().min(2, "First name must be at least 2 characters").max(100, "First name is too long"),
    surname: z.string().min(2, "Surname must be at least 2 characters").max(100, "Surname is too long"),
    email: z.string().email("Please enter a valid admin email address").max(255, "Email is too long"),
    confirm_admin_email: z.string().email("Please confirm the admin email address").max(255, "Email is too long"),
    password: z.string().min(8, "Temporary password must be at least 8 characters"),
  })
  .refine((vals) => vals.email.trim().toLowerCase() === vals.confirm_admin_email.trim().toLowerCase(), {
    path: ["confirm_admin_email"],
    message: "Admin emails do not match",
  });

type AccountFormData = z.infer<typeof accountSchema>;

export default function CreateOnboardingAccount() {
  const navigate = useNavigate();
  const [isLoading, setIsLoading] = useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<AccountFormData>({
    resolver: zodResolver(accountSchema),
  });

  const onSubmit = async (data: AccountFormData) => {
    setIsLoading(true);

    try {
      const fullName = `${data.first_name} ${data.surname}`.trim();
      const { data: fnData, error: fnError } = await supabase.functions.invoke("create-onboarding-account", {
        body: {
          email: data.email.trim().toLowerCase(),
          fullName,
          firstName: data.first_name,
          surname: data.surname,
          password: data.password,
        },
      });
      if (fnError) {
        let detail = fnError.message;
        try {
          const body = await (fnError as { context?: { json?: () => Promise<{ error?: string }> } }).context?.json?.();
          if (body?.error) detail = body.error;
        } catch {
          /* keep generic */
        }
        throw new Error(detail);
      }

      const loginState = { email: data.email, first_name: data.first_name, surname: data.surname };

      if (fnData?.exists) {
        toast({ title: "Account already exists", description: "You can log in now." });
        navigate("/onboarding-login", { state: loginState });
        return;
      }

      toast({
        title: "Account created",
        description: "Enter the eight-digit code sent to your email.",
      });
      navigate("/verify-onboarding-email", {
        state: {
          email: data.email,
          password: data.password,
          first_name: data.first_name,
          surname: data.surname,
        },
      });
    } catch (error: unknown) {
      console.error("Account creation error:", error);
      toast({
        title: "Account creation failed",
        description: error instanceof Error ? error.message : "An error occurred. Please try again.",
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
              <UserPlus className="w-8 h-8 text-primary" />
            </div>
          </div>

          <h1 className="text-2xl font-bold text-center mb-2">Create Your Account</h1>
          <p className="text-muted-foreground text-center mb-6">
            Start your driver onboarding application by creating an account.
          </p>

          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            <div className="space-y-1 border-b border-border pb-2">
              <h2 className="text-sm font-semibold tracking-tight">First admin</h2>
              <p className="text-xs text-muted-foreground">Confirm your details and temporary password.</p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="first_name">
                First name <span className="text-destructive">*</span>
              </Label>
              <Input id="first_name" type="text" placeholder="John" {...register("first_name")} disabled={isLoading} />
              {errors.first_name && <p className="text-sm text-destructive">{errors.first_name.message}</p>}
            </div>

            <div className="space-y-2">
              <Label htmlFor="surname">
                Surname <span className="text-destructive">*</span>
              </Label>
              <Input id="surname" type="text" placeholder="Doe" {...register("surname")} disabled={isLoading} />
              {errors.surname && <p className="text-sm text-destructive">{errors.surname.message}</p>}
            </div>

            <div className="space-y-2">
              <Label htmlFor="email">
                Admin email <span className="text-destructive">*</span>
              </Label>
              <Input
                id="email"
                type="email"
                placeholder="you@example.com"
                autoComplete="email"
                {...register("email")}
                disabled={isLoading}
              />
              {errors.email && <p className="text-sm text-destructive">{errors.email.message}</p>}
            </div>

            <div className="space-y-2">
              <Label htmlFor="confirm_admin_email">
                Confirm admin email <span className="text-destructive">*</span>
              </Label>
              <Input
                id="confirm_admin_email"
                type="email"
                placeholder="you@example.com"
                autoComplete="email"
                {...register("confirm_admin_email")}
                disabled={isLoading}
              />
              {errors.confirm_admin_email && (
                <p className="text-sm text-destructive">{errors.confirm_admin_email.message}</p>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="password">
                Temporary password <span className="text-destructive">*</span>
              </Label>
              <Input
                id="password"
                type="password"
                placeholder="••••••••"
                autoComplete="new-password"
                {...register("password")}
                disabled={isLoading}
              />
              {errors.password && <p className="text-sm text-destructive">{String(errors.password.message)}</p>}
            </div>

            <Button type="submit" className="w-full" disabled={isLoading}>
              <UserPlus className="mr-2 h-4 w-4" />
              {isLoading ? "Creating account..." : "Create Account"}
            </Button>

            <Button
              type="button"
              variant="outline"
              className="w-full"
              onClick={() => navigate("/onboarding")}
              disabled={isLoading}
            >
              <ArrowLeft className="mr-2 h-4 w-4" />
              Back to Onboarding
            </Button>
          </form>
        </div>
      </div>
    </div>
  );
}
