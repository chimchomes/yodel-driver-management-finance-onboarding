import { useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  TIER_DRIVER_LIMITS,
  TIER_LABELS,
  TIER_PRICES,
  type SubscriptionTier,
} from "@/lib/subscriptionTiers";
import { Building2, User } from "lucide-react";

const emptyForm = {
  company_name: "",
  trading_name: "",
  company_number: "",
  vat_registration_number: "",
  primary_email: "",
  primary_phone: "",
  website: "",
  address_line_1: "",
  address_line_2: "",
  city: "",
  county: "",
  postcode: "",
  country: "United Kingdom",
  admin_first_name: "",
  admin_surname: "",
  admin_email: "",
  admin_password: "",
};

export default function Subscribe() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [searchParams] = useSearchParams();
  const [tier, setTier] = useState<SubscriptionTier>("free");
  const [form, setForm] = useState(emptyForm);
  const [loading, setLoading] = useState(false);

  const cancelled = searchParams.get("cancelled") === "1";

  const tiers = useMemo(
    () =>
      (["free", "tier2", "tier3"] as SubscriptionTier[]).map((id) => ({
        id,
        label: TIER_LABELS[id],
        price: TIER_PRICES[id],
        drivers: TIER_DRIVER_LIMITS[id],
      })),
    [],
  );

  const update = (field: string, value: string) => {
    setForm((prev) => ({ ...prev, [field]: value }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.company_name || !form.primary_email) {
      toast({
        title: "Missing company details",
        description: "Company name and primary email are required.",
        variant: "destructive",
      });
      return;
    }
    if (!form.admin_first_name || !form.admin_surname || !form.admin_email) {
      toast({
        title: "Missing admin details",
        description: "Admin name and email are required.",
        variant: "destructive",
      });
      return;
    }

    setLoading(true);
    try {
      if (tier === "free") {
        if (form.admin_password.length < 8) {
          toast({
            title: "Password too short",
            description: "Admin password must be at least 8 characters.",
            variant: "destructive",
          });
          return;
        }
        const { data, error } = await supabase.functions.invoke("create-free-tenant", {
          body: { ...form, tier: "free" },
        });
        if (error) throw error;
        if (data?.error) throw new Error(data.error);
        toast({
          title: "Free plan ready",
          description: "Sign in with your admin email and password.",
        });
        navigate("/login");
        return;
      }

      const { data, error } = await supabase.functions.invoke("create-checkout-session", {
        body: { ...form, tier, origin: window.location.origin },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      if (!data?.url) throw new Error("No checkout URL returned.");
      window.location.href = data.url as string;
    } catch (err: unknown) {
      toast({
        title: "Could not continue",
        description: err instanceof Error ? err.message : "Try again.",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-background px-4 py-8 sm:py-10">
      <div className="mx-auto max-w-3xl space-y-6">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Subscribe</h1>
            <p className="text-sm text-muted-foreground">
              Choose a plan, enter your company and first admin, then start using the DSP app.
            </p>
          </div>
          <Button asChild variant="outline">
            <Link to="/login">Sign in</Link>
          </Button>
        </div>

        {cancelled && (
          <p className="rounded-md border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
            Checkout was cancelled. You can pick a plan and try again.
          </p>
        )}

        <div className="grid gap-3 sm:grid-cols-3">
          {tiers.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTier(t.id)}
              className={`rounded-lg border p-4 text-left transition ${
                tier === t.id ? "border-primary ring-2 ring-primary/30" : "hover:border-foreground/30"
              }`}
            >
              <p className="font-semibold">{t.label}</p>
              <p className="text-sm text-muted-foreground">{t.price}</p>
              <p className="mt-2 text-sm">Up to {t.drivers} drivers</p>
            </button>
          ))}
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-lg">
                <Building2 className="h-5 w-5" /> Company details
              </CardTitle>
              <CardDescription>Same details used when a company is registered on the platform.</CardDescription>
            </CardHeader>
            <CardContent className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <Label>Company name *</Label>
                <Input value={form.company_name} onChange={(e) => update("company_name", e.target.value)} required />
              </div>
              <div className="space-y-2">
                <Label>Trading name</Label>
                <Input value={form.trading_name} onChange={(e) => update("trading_name", e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label>Company number</Label>
                <Input value={form.company_number} onChange={(e) => update("company_number", e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label>VAT number</Label>
                <Input
                  value={form.vat_registration_number}
                  onChange={(e) => update("vat_registration_number", e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label>Primary email *</Label>
                <Input
                  type="email"
                  value={form.primary_email}
                  onChange={(e) => update("primary_email", e.target.value)}
                  required
                />
              </div>
              <div className="space-y-2">
                <Label>Primary phone</Label>
                <Input value={form.primary_phone} onChange={(e) => update("primary_phone", e.target.value)} />
              </div>
              <div className="space-y-2 md:col-span-2">
                <Label>Address line 1</Label>
                <Input value={form.address_line_1} onChange={(e) => update("address_line_1", e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label>City</Label>
                <Input value={form.city} onChange={(e) => update("city", e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label>Postcode</Label>
                <Input value={form.postcode} onChange={(e) => update("postcode", e.target.value)} />
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-lg">
                <User className="h-5 w-5" /> First admin
              </CardTitle>
              <CardDescription>
                {tier === "free"
                  ? "This admin signs in immediately with the password you set (must change on first login)."
                  : "After payment you will set an initial admin password on screen. On first login the admin must choose a new password."}
              </CardDescription>
            </CardHeader>
            <CardContent className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <Label>First name *</Label>
                <Input
                  value={form.admin_first_name}
                  onChange={(e) => update("admin_first_name", e.target.value)}
                  required
                />
              </div>
              <div className="space-y-2">
                <Label>Surname *</Label>
                <Input value={form.admin_surname} onChange={(e) => update("admin_surname", e.target.value)} required />
              </div>
              <div className="space-y-2">
                <Label>Admin email *</Label>
                <Input
                  type="email"
                  value={form.admin_email}
                  onChange={(e) => update("admin_email", e.target.value)}
                  required
                />
              </div>
              {tier === "free" && (
                <div className="space-y-2">
                  <Label>Temporary password *</Label>
                  <Input
                    type="password"
                    value={form.admin_password}
                    onChange={(e) => update("admin_password", e.target.value)}
                    required
                    minLength={8}
                  />
                </div>
              )}
            </CardContent>
          </Card>

          <Button type="submit" className="w-full" disabled={loading}>
            {loading
              ? "Please wait…"
              : tier === "free"
                ? "Create Free plan"
                : `Continue to payment (${TIER_PRICES[tier]})`}
          </Button>
        </form>
      </div>
    </div>
  );
}
