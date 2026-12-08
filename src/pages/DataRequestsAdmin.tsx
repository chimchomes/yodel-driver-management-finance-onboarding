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
import {
  downloadGdprRequestEvidencePdf,
  type EvidenceEvent,
  type EvidenceRequest,
} from "@/lib/gdprRequestEvidencePdf";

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
  const [events, setEvents] = useState<EvidenceEvent[]>([]);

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
    if (!selected) {
      setEvents([]);
      return;
    }
    void (async () => {
      const { data } = await supabase
        .from("gdpr_request_events")
        .select("*")
        .eq("request_id", selected.id)
        .order("created_at", { ascending: true });
      setEvents((data as EvidenceEvent[]) || []);

      if (selected.user_id && selected.request_type === "rectification") {
        const { data: profile } = await supabase
          .from("driver_profiles")
          .select("first_name, surname, email, contact_phone, address_line_1, postcode")
          .eq("user_id", selected.user_id)
          .maybeSingle();
        if (profile) {
          setProfileEdit({
            first_name: profile.first_name || "",
            surname: profile.surname || "",
            email: profile.email || "",
            contact_phone: profile.contact_phone || "",
            address_line_1: profile.address_line_1 || "",
            postcode: profile.postcode || "",
          });
        }
      }
    })();
  }, [selected]);

  const downloadEvidencePdf = async () => {
    if (!selected || !tenant) return;
    setLoading(true);
    try {
      let submitterName: string | null = null;
      if (selected.user_id) {
        const { data: dp } = await supabase
          .from("driver_profiles")
          .select("name, first_name, surname")
          .eq("user_id", selected.user_id)
          .maybeSingle();
        submitterName =
          dp?.name ||
          [dp?.first_name, dp?.surname].filter(Boolean).join(" ") ||
          null;
        if (!submitterName) {
          const { data: sp } = await supabase
            .from("staff_profiles")
            .select("full_name, first_name, surname")
            .eq("user_id", selected.user_id)
            .maybeSingle();
          submitterName =
            sp?.full_name ||
            [sp?.first_name, sp?.surname].filter(Boolean).join(" ") ||
            null;
        }
      }

      let fulfilledByEmail: string | null = null;
      if (selected.fulfilled_by) {
        const { data: closer } = await supabase
          .from("staff_profiles")
          .select("email, full_name")
          .eq("user_id", selected.fulfilled_by)
          .maybeSingle();
        fulfilledByEmail = closer?.email || closer?.full_name || null;
      }

      const { data: eventRows } = await supabase
        .from("gdpr_request_events")
        .select("*")
        .eq("request_id", selected.id)
        .order("created_at", { ascending: true });

      downloadGdprRequestEvidencePdf({
        request: selected as EvidenceRequest,
        events: (eventRows as EvidenceEvent[]) || [],
        companyName: tenant.company_name || tenant.id,
        submitterName,
        fulfilledByEmail,
      });
      toast({ title: "Evidence PDF downloaded" });
    } catch (err: unknown) {
      toast({
        title: "PDF failed",
        description: err instanceof Error ? err.message : "Error",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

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
      const { data: eventRows } = await supabase
        .from("gdpr_request_events")
        .select("*")
        .eq("request_id", selected.id)
        .order("created_at", { ascending: true });
      setEvents((eventRows as EvidenceEvent[]) || []);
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
      <div className="mx-auto w-full max-w-6xl min-w-0 space-y-6 overflow-x-hidden p-4 md:p-6">
        <div className="min-w-0">
          <h1 className="break-words text-2xl font-bold md:text-3xl">Data Requests</h1>
          <p className="break-words text-muted-foreground">
            GDPR requests for {tenant?.company_name || "your tenant"} only.
          </p>
        </div>

        <Card className="min-w-0 overflow-hidden">
          <CardHeader>
            <CardTitle>Inbox</CardTitle>
            <CardDescription>{loading ? "Loading…" : `${rows.length} request(s)`}</CardDescription>
          </CardHeader>
          <CardContent className="min-w-0 px-2 sm:px-6">
            <div className="w-full max-w-full overflow-x-auto">
              <Table className="min-w-[36rem]">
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
                      <TableCell className="whitespace-nowrap text-sm">
                        {new Date(r.created_at).toLocaleString()}
                      </TableCell>
                      <TableCell className="max-w-[12rem] break-all sm:max-w-none">{r.email}</TableCell>
                      <TableCell className="break-words">{TYPE_LABELS[r.request_type] || r.request_type}</TableCell>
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
            </div>
          </CardContent>
        </Card>

        {selected && (
          <Card className="min-w-0 overflow-hidden">
            <CardHeader className="min-w-0">
              <CardTitle className="break-words">
                {TYPE_LABELS[selected.request_type] || selected.request_type}
              </CardTitle>
              <CardDescription className="break-words">
                {selected.email} · {selected.status}
                {selected.additional_text ? ` · Note: ${selected.additional_text}` : ""}
              </CardDescription>
            </CardHeader>
            <CardContent className="min-w-0 space-y-4">
              {(selected.request_type === "access" || selected.request_type === "portability") && (
                <Button className="w-full sm:w-auto" disabled={loading} onClick={() => invokeFulfill("export")}>
                  Download export file
                </Button>
              )}

              {selected.request_type === "erasure" && (
                <Button
                  className="w-full sm:w-auto"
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
                <div className="w-full max-w-md min-w-0 space-y-3">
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
                    <div key={key} className="min-w-0 space-y-1">
                      <Label htmlFor={key}>{label}</Label>
                      <Input
                        id={key}
                        className="w-full min-w-0"
                        value={profileEdit[key]}
                        onChange={(e) => setProfileEdit((p) => ({ ...p, [key]: e.target.value }))}
                      />
                    </div>
                  ))}
                  <Button
                    className="w-full sm:w-auto"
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
                <p className="break-words text-sm text-muted-foreground">
                  Handle this request operationally, then mark fulfilled or rejected and notify the requester.
                </p>
              )}

              <div className="flex flex-wrap gap-2 pt-2">
                <Button
                  className="w-full sm:w-auto"
                  variant="secondary"
                  disabled={loading || selected.status === "fulfilled"}
                  onClick={() => invokeFulfill("mark_fulfilled")}
                >
                  Mark fulfilled + email
                </Button>
                <Button
                  className="w-full sm:w-auto"
                  variant="outline"
                  disabled={loading || selected.status === "rejected"}
                  onClick={() => invokeFulfill("mark_rejected")}
                >
                  Mark rejected + email
                </Button>
                <Button className="w-full sm:w-auto" variant="ghost" disabled={loading} onClick={sendCompletionEmail}>
                  Resend completion email
                </Button>
                <Button className="w-full sm:w-auto" disabled={loading} onClick={() => void downloadEvidencePdf()}>
                  Download evidence PDF
                </Button>
              </div>

              <div className="min-w-0 space-y-2">
                <Label>Phase log</Label>
                {events.length === 0 ? (
                  <p className="break-words text-sm text-muted-foreground">
                    No audit events yet. Apply <code className="break-all">06_gdpr_request_events.sql</code> and redeploy
                    edge functions so new actions are recorded.
                  </p>
                ) : (
                  <div className="w-full max-w-full overflow-x-auto">
                    <Table className="min-w-[32rem]">
                      <TableHeader>
                        <TableRow>
                          <TableHead>When</TableHead>
                          <TableHead>Action</TableHead>
                          <TableHead>Phase</TableHead>
                          <TableHead>Who</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {events.map((ev) => (
                          <TableRow key={ev.id}>
                            <TableCell className="whitespace-nowrap text-xs">
                              {new Date(ev.created_at).toLocaleString()}
                            </TableCell>
                            <TableCell className="break-words text-xs">{ev.action || ev.event_type}</TableCell>
                            <TableCell className="break-words text-xs">
                              {ev.from_status || "—"} → {ev.to_status || "—"}
                            </TableCell>
                            <TableCell className="min-w-0 text-xs">
                              <span className="break-all">{ev.actor_email || "—"}</span>
                              {ev.actor_user_id ? (
                                <span className="block break-all text-[10px] text-muted-foreground">{ev.actor_user_id}</span>
                              ) : null}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </div>

              <Textarea
                readOnly
                value={JSON.stringify(selected, null, 2)}
                className="h-40 w-full min-w-0 max-w-full overflow-x-auto font-mono text-xs"
              />
            </CardContent>
          </Card>
        )}
      </div>
    </AuthGuard>
  );
}
