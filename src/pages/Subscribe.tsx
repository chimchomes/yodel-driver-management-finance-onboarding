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
  confirm_admin_email: "",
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
    if (!form.admin_first_name || !form.admin_surname || !form.admin_email || !form.confirm_admin_email) {
      toast({
        title: "Missing admin details",
        description: "Admin name, email, confirm email, and temporary password are required.",
        variant: "destructive",
      });
      return;
    }
    const adminEmail = form.admin_email.trim().toLowerCase();
    const confirmAdminEmail = form.confirm_admin_email.trim().toLowerCase();
    if (adminEmail !== confirmAdminEmail) {
      toast({
        title: "Admin emails do not match",
        description: "Confirm admin email must match admin email.",
        variant: "destructive",
      });
      return;
    }
    if (form.admin_password.length < 8) {
      toast({
        title: "Password too short",
        description: "Temporary password must be at least 8 characters.",
        variant: "destructive",
      });
      return;
    }

    setLoading(true);
    try {
      if (tier === "free") {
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
      if (!data?.accessToken || typeof data.accessToken !== "string") {
        throw new Error("Checkout did not return an access token. Check JWT_SECRET is set on Edge Function secrets.");
      }
      // Password + short-lived JWT for complete-paid-signup (never send password in Stripe metadata).
      try {
        sessionStorage.setItem(
          "paid_signup_admin",
          JSON.stringify({
            admin_email: form.admin_email.trim(),
            admin_password: form.admin_password,
            access_token: data.accessToken,
            session_id: typeof data.sessionId === "string" ? data.sessionId : "",
          }),
        );
      } catch {
        /* ignore quota / private mode */
      }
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

          <Card data-testid="admin-details">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-lg">
                <User className="h-5 w-5" /> First admin
              </CardTitle>
              <CardDescription>
                Confirm the admin name and email, and set a temporary password. On first login the admin must choose a
                new password.
              </CardDescription>
            </CardHeader>
            <CardContent className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="admin_first_name">First name *</Label>
                <Input
                  id="admin_first_name"
                  value={form.admin_first_name}
                  onChange={(e) => update("admin_first_name", e.target.value)}
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="admin_surname">Surname *</Label>
                <Input
                  id="admin_surname"
                  value={form.admin_surname}
                  onChange={(e) => update("admin_surname", e.target.value)}
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="admin_email">Admin email *</Label>
                <Input
                  id="admin_email"
                  type="email"
                  value={form.admin_email}
                  onChange={(e) => update("admin_email", e.target.value)}
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="confirm_admin_email">Confirm admin email *</Label>
                <Input
                  id="confirm_admin_email"
                  type="email"
                  value={form.confirm_admin_email}
                  onChange={(e) => update("confirm_admin_email", e.target.value)}
                  required
                />
              </div>
              <div className="space-y-2 md:col-span-2">
                <Label htmlFor="admin_password">Temporary password *</Label>
                <Input
                  id="admin_password"
                  type="password"
                  autoComplete="new-password"
                  value={form.admin_password}
                  onChange={(e) => update("admin_password", e.target.value)}
                  required
                  minLength={8}
                />
              </div>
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
