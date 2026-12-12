import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { AuthGuard } from "@/components/AuthGuard";
import { useTenant } from "@/contexts/TenantContext";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  DOWNGRADE_BLOCKED_MESSAGE,
  TIER_DRIVER_LIMITS,
  TIER_LABELS,
  TIER_PRICES,
  driverLimitForPlan,
  isActiveDriverStatus,
  normalizePlan,
  type SubscriptionTier,
} from "@/lib/subscriptionTiers";

export default function Subscription() {
  const { tenant, refreshTenant } = useTenant();
  const { toast } = useToast();
  const [searchParams] = useSearchParams();
  const [loading, setLoading] = useState(false);
  const [activeDrivers, setActiveDrivers] = useState(0);

  const plan = normalizePlan(tenant?.subscription_plan);
  const limit = driverLimitForPlan(tenant?.subscription_plan, tenant?.max_users);

  useEffect(() => {
    if (searchParams.get("upgraded") === "1") {
      toast({ title: "Plan updated", description: "Your subscription was upgraded." });
      void refreshTenant?.();
    }
  }, [searchParams, toast, refreshTenant]);

  useEffect(() => {
    void (async () => {
      if (!tenant?.id) return;
      const { data } = await supabase
        .from("driver_profiles")
        .select("status, active")
        .eq("tenant_id", tenant.id);
      setActiveDrivers((data || []).filter((d) => isActiveDriverStatus(d.status, d.active)).length);
    })();
  }, [tenant?.id]);

  const changePlan = async (tier: SubscriptionTier) => {
    if (!tenant?.id) return;
    if (activeDrivers > TIER_DRIVER_LIMITS[tier]) {
      toast({
        title: "Cannot switch plan",
        description: DOWNGRADE_BLOCKED_MESSAGE,
        variant: "destructive",
      });
      return;
    }
    setLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke("change-subscription", {
        body: { tier, origin: window.location.origin },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      if (data?.url) {
        window.location.href = data.url as string;
        return;
      }
      toast({ title: "Plan updated", description: data?.message || "Done." });
      await refreshTenant?.();
    } catch (err: unknown) {
      toast({
        title: "Could not change plan",
        description: err instanceof Error ? err.message : "Try again.",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  const openPortal = async () => {
    setLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke("create-billing-portal", {
        body: { origin: window.location.origin },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      if (!data?.url) throw new Error("No portal URL.");
      window.location.href = data.url as string;
    } catch (err: unknown) {
      toast({
        title: "Billing portal",
        description: err instanceof Error ? err.message : "Try again.",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthGuard allowedRoles={["admin"]}>
      <div className="mx-auto max-w-3xl space-y-6 p-4 md:p-6">
        <div>
          <h1 className="text-2xl font-bold md:text-3xl">Subscription</h1>
          <p className="text-muted-foreground">
            Current plan for {tenant?.company_name || "your company"}.
          </p>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>{TIER_LABELS[plan]}</CardTitle>
            <CardDescription>
              {activeDrivers} of {limit} driver seats used
              {tenant?.subscription_current_period_end
                ? ` · Renews / period ends ${new Date(tenant.subscription_current_period_end).toLocaleDateString()}`
                : ""}
              {tenant?.subscription_status ? ` · Status: ${tenant.subscription_status}` : ""}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-3">
              {(["free", "tier2", "tier3"] as SubscriptionTier[]).map((id) => (
                <button
                  key={id}
                  type="button"
                  disabled={loading || id === plan}
                  onClick={() => void changePlan(id)}
                  className={`rounded-lg border p-4 text-left disabled:opacity-60 ${
                    id === plan ? "border-primary ring-2 ring-primary/30" : "hover:border-foreground/30"
                  }`}
                >
                  <p className="font-semibold">{TIER_LABELS[id]}</p>
                  <p className="text-sm text-muted-foreground">{TIER_PRICES[id]}</p>
                  <p className="mt-2 text-sm">Up to {TIER_DRIVER_LIMITS[id]} drivers</p>
                  {id === plan ? (
                    <p className="mt-2 text-xs text-primary">Current</p>
                  ) : (
                    <p className="mt-2 text-xs text-muted-foreground">Switch</p>
                  )}
                </button>
              ))}
            </div>

            <Button type="button" variant="outline" disabled={loading} onClick={() => void openPortal()}>
              Manage card &amp; cancellations (Stripe)
            </Button>
            <p className="text-xs text-muted-foreground">
              Card updates and cancellations use the Stripe customer portal. Master Admin can disable
              access if a subscription lapses.
            </p>
          </CardContent>
        </Card>
      </div>
    </AuthGuard>
  );
}
