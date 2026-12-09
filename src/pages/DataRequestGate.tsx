import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

interface TenantOption {
  id: string;
  company_name: string;
}

export default function DataRequestGate() {
  const { toast } = useToast();
  const [tenants, setTenants] = useState<TenantOption[]>([]);
  const [tenantId, setTenantId] = useState("");
  const [email, setEmail] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [notFoundMessage, setNotFoundMessage] = useState<string | null>(null);
  const [linkSentTo, setLinkSentTo] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      const { data, error } = await supabase.functions.invoke("list-active-tenants", { body: {} });
      if (error) {
        toast({
          title: "Could not load companies",
          description: error.message,
          variant: "destructive",
        });
        return;
      }
      setTenants((data?.tenants as TenantOption[]) || []);
    })();
  }, [toast]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim().toLowerCase();
    if (!tenantId) {
      toast({ title: "Select a company", variant: "destructive" });
      return;
    }
    if (!cleanEmail || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(cleanEmail)) {
      toast({ title: "Enter a valid email address", variant: "destructive" });
      return;
    }

    setIsLoading(true);
    setNotFoundMessage(null);
    try {
      const { data, error } = await supabase.functions.invoke("gdpr-request-access-link", {
        body: {
          mode: "request",
          tenantId,
          email: cleanEmail,
          origin: window.location.origin,
        },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);

      if (data?.found === false) {
        setNotFoundMessage(
          data.message || "We don't have this email on file for the selected company.",
        );
        return;
      }

      setLinkSentTo(cleanEmail);
    } catch (err: unknown) {
      toast({
        title: "Request failed",
        description: err instanceof Error ? err.message : "Could not check your email right now.",
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-background px-4 py-8 md:py-12">
      <div className="mx-auto max-w-xl">
        <div className="mb-4">
          <Link to="/login" className="text-sm text-muted-foreground underline hover:text-foreground">
            Back to sign in
          </Link>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>GDPR Data Request</CardTitle>
            <CardDescription>
              Select your company and enter the email address we hold on your driver profile. We will
              email you a secure link to open the Data Request form.
            </CardDescription>
          </CardHeader>

          <CardContent>
            {linkSentTo ? (
              <div className="space-y-4">
                <div className="rounded-md border bg-muted/40 p-4 text-sm space-y-2">
                  <p className="font-medium">Check your email</p>
                  <p className="text-muted-foreground">
                    We sent a secure link to <strong>{linkSentTo}</strong>. Open that link to access
                    the GDPR Data Request form. The link expires in 30 minutes.
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setLinkSentTo(null);
                    setNotFoundMessage(null);
                  }}
                >
                  Use a different email
                </Button>
              </div>
            ) : (
              <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
                <div className="space-y-2">
                  <Label>Company</Label>
                  <Select
                    value={tenantId}
                    onValueChange={(val) => {
                      setTenantId(val);
                      setNotFoundMessage(null);
                    }}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Select company" />
                    </SelectTrigger>
                    <SelectContent>
                      {tenants.map((t) => (
                        <SelectItem key={t.id} value={t.id}>
                          {t.company_name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="gate-email">Email</Label>
                  <Input
                    id="gate-email"
                    type="email"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      setNotFoundMessage(null);
                    }}
                    placeholder="you@example.com"
                    required
                  />
                </div>

                {notFoundMessage && (
                  <div
                    role="status"
                    className="rounded-md border bg-muted/50 px-3.5 py-2.5 text-sm text-muted-foreground"
                  >
                    {notFoundMessage}
                  </div>
                )}

                <Button type="submit" className="w-full" disabled={isLoading}>
                  {isLoading ? "Checking…" : "Send secure form link"}
                </Button>
              </form>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
