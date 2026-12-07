import { useCallback, useEffect, useState } from "react";
import { AuthGuard } from "@/components/AuthGuard";
import { useTenant } from "@/contexts/TenantContext";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

type GdprRequest = {
  id: string;
  user_id: string | null;
  tenant_id: string;
  request_type: string;
  additional_text: string | null;
  email: string;
  email_verified: boolean;
  status: string;
  created_at: string;
  fulfilled_at: string | null;
};

const TYPE_LABELS: Record<string, string> = {
  lawful_basis: "Lawful basis",
  access: "Access",
  rectification: "Rectification",
  erasure: "Erasure",
  restriction: "Restriction",
  portability: "Portability",
  objection: "Objection",
  breach_notification: "Breach notification",
};

export default function DataRequestsAdmin() {
  const { tenant } = useTenant();
  const { toast } = useToast();
  const [rows, setRows] = useState<GdprRequest[]>([]);
  const [selected, setSelected] = useState<GdprRequest | null>(null);
  const [loading, setLoading] = useState(false);
  const [profileEdit, setProfileEdit] = useState({
    first_name: "",
    surname: "",
    email: "",
    contact_phone: "",
    address_line_1: "",
    postcode: "",
  });

  const load = useCallback(async () => {
    if (!tenant?.id) return;
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from("gdpr_requests")
        .select("*")
        .eq("tenant_id", tenant.id)
        .order("created_at", { ascending: false });
      if (error) throw error;
      setRows((data as GdprRequest[]) || []);
    } catch (err: unknown) {
      toast({
        title: "Failed to load requests",
        description: err instanceof Error ? err.message : "Error",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  }, [tenant?.id, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!selected?.user_id || selected.request_type !== "rectification") return;
    void (async () => {
      const { data } = await supabase
        .from("driver_profiles")
        .select("first_name, surname, email, contact_phone, address_line_1, postcode")
        .eq("user_id", selected.user_id)
        .maybeSingle();
      if (data) {
        setProfileEdit({
          first_name: data.first_name || "",
          surname: data.surname || "",
          email: data.email || "",
          contact_phone: data.contact_phone || "",
          address_line_1: data.address_line_1 || "",
          postcode: data.postcode || "",
        });
      }
    })();
  }, [selected]);

  const invokeFulfill = async (action: string, extra?: Record<string, unknown>) => {
    if (!selected) return;
    setLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke("fulfill-gdpr-request", {
        body: { requestId: selected.id, action, ...extra },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);

      if (action === "export" && data?.export) {
        const blob = new Blob([JSON.stringify(data.export, null, 2)], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `gdpr-export-${selected.id}.json`;
        a.click();
        URL.revokeObjectURL(url);
        toast({ title: "Export downloaded" });
      } else if (action === "erase") {
        toast({ title: "Erasure cascade completed" });
      } else if (action === "rectify") {
        toast({ title: "Record updated" });
      } else {
        toast({ title: "Status updated" });
      }
      await load();
      const refreshed = (await supabase.from("gdpr_requests").select("*").eq("id", selected.id).maybeSingle()).data;
      setSelected((refreshed as GdprRequest) || null);
    } catch (err: unknown) {
      toast({
        title: "Action failed",
        description: err instanceof Error ? err.message : "Error",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  const sendCompletionEmail = async () => {
    if (!selected) return;
    setLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke("send-gdpr-completion-email", {
        body: { requestId: selected.id },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      toast({ title: "Completion email sent" });
    } catch (err: unknown) {
      toast({
        title: "Email failed",
        description: err instanceof Error ? err.message : "Check RESEND_API_KEY secret",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthGuard allowedRoles={["admin"]}>
      <div className="p-4 md:p-6 max-w-6xl mx-auto space-y-6">
        <div>
          <h1 className="text-2xl md:text-3xl font-bold">Data Requests</h1>
          <p className="text-muted-foreground">
            GDPR requests for {tenant?.company_name || "your tenant"} only.
          </p>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Inbox</CardTitle>
            <CardDescription>{loading ? "Loading…" : `${rows.length} request(s)`}</CardDescription>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Created</TableHead>
                  <TableHead>Email</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow
                    key={r.id}
                    className="cursor-pointer"
                    onClick={() => setSelected(r)}
                    data-state={selected?.id === r.id ? "selected" : undefined}
                  >
                    <TableCell>{new Date(r.created_at).toLocaleString()}</TableCell>
                    <TableCell>{r.email}</TableCell>
                    <TableCell>{TYPE_LABELS[r.request_type] || r.request_type}</TableCell>
                    <TableCell>
                      <Badge variant="outline">{r.status}</Badge>
                    </TableCell>
                  </TableRow>
                ))}
                {rows.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={4} className="text-muted-foreground">
                      No requests yet.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        {selected && (
          <Card>
            <CardHeader>
              <CardTitle>{TYPE_LABELS[selected.request_type] || selected.request_type}</CardTitle>
              <CardDescription>
                {selected.email} · {selected.status}
                {selected.additional_text ? ` · Note: ${selected.additional_text}` : ""}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {(selected.request_type === "access" || selected.request_type === "portability") && (
                <Button disabled={loading} onClick={() => invokeFulfill("export")}>
                  Download export file
                </Button>
              )}

              {selected.request_type === "erasure" && (
                <Button
                  variant="destructive"
                  disabled={loading || selected.status === "fulfilled"}
                  onClick={() => {
                    if (confirm("Cascade-delete this subject's data and Auth user? This cannot be undone.")) {
                      void invokeFulfill("erase");
                    }
                  }}
                >
                  Run erasure cascade
                </Button>
              )}

              {selected.request_type === "rectification" && (
                <div className="space-y-3 max-w-md">
                  <p className="text-sm text-muted-foreground">Edit the linked driver profile, then save.</p>
                  {(
                    [
                      ["first_name", "First name"],
                      ["surname", "Surname"],
                      ["email", "Email"],
                      ["contact_phone", "Phone"],
                      ["address_line_1", "Address line 1"],
                      ["postcode", "Postcode"],
                    ] as const
                  ).map(([key, label]) => (
                    <div key={key} className="space-y-1">
                      <Label htmlFor={key}>{label}</Label>
                      <Input
                        id={key}
                        value={profileEdit[key]}
                        onChange={(e) => setProfileEdit((p) => ({ ...p, [key]: e.target.value }))}
                      />
                    </div>
                  ))}
                  <Button
                    disabled={loading}
                    onClick={() => invokeFulfill("rectify", { profilePatch: profileEdit })}
                  >
                    Save rectification
                  </Button>
                </div>
              )}

              {(selected.request_type === "lawful_basis" ||
                selected.request_type === "restriction" ||
                selected.request_type === "objection" ||
                selected.request_type === "breach_notification") && (
                <p className="text-sm text-muted-foreground">
                  Handle this request operationally, then mark fulfilled or rejected and notify the requester.
                </p>
              )}

              <div className="flex flex-wrap gap-2 pt-2">
                <Button
                  variant="secondary"
                  disabled={loading || selected.status === "fulfilled"}
                  onClick={() => invokeFulfill("mark_fulfilled")}
                >
                  Mark fulfilled + email
                </Button>
                <Button
                  variant="outline"
                  disabled={loading || selected.status === "rejected"}
                  onClick={() => invokeFulfill("mark_rejected")}
                >
                  Mark rejected + email
                </Button>
                <Button variant="ghost" disabled={loading} onClick={sendCompletionEmail}>
                  Resend completion email
                </Button>
              </div>

              <Textarea readOnly value={JSON.stringify(selected, null, 2)} className="font-mono text-xs h-40" />
            </CardContent>
          </Card>
        )}
      </div>
    </AuthGuard>
  );
}
