import { useCallback, useEffect, useState } from "react";
import { useListPagination } from "@/hooks/useListPagination";
import { ListPaginationBar } from "@/components/ListPaginationBar";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { CheckCircle, XCircle, Eye, RotateCcw } from "lucide-react";
import { useTenant } from "@/contexts/TenantContext";
import { DRIVER_LIMIT_REACHED_MESSAGE, driverLimitForPlan, isActiveDriverStatus } from "@/lib/subscriptionTiers";
import { Textarea } from "@/components/ui/textarea";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface OnboardingSession {
  id: string;
  user_id: string;
  tenant_id?: string;
  full_name: string;
  first_name?: string;
  surname?: string;
  contact_phone: string;
  email: string;
  status: string;
  created_at: string;
  submitted_at?: string;
  // Legacy license fields
  license_number?: string;
  license_expiry?: string;
  // New license fields
  drivers_license_number?: string;
  license_expiry_date?: string;
  // Address fields
  address?: string;
  address_line_1?: string;
  address_line_2?: string;
  address_line_3?: string;
  post_code?: string;
  // Emergency contact
  emergency_contact_name?: string;
  emergency_contact_phone?: string;
  // National Insurance
  national_insurance_number?: string;
  // Additional onboarding fields
  passport_number?: string;
  passport_expiry_date?: string;
  driver_availability?: string;
  dvla_code?: string;
  dbs_check?: boolean;
  license_picture?: string;
  passport_upload?: string;
  photo_upload?: string;
  rejection_comment?: string;
}

export function OnboardingApplications() {
  const [applications, setApplications] = useState<OnboardingSession[]>([]);
  const [selectedApp, setSelectedApp] = useState<OnboardingSession | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [documentUrls, setDocumentUrls] = useState<Record<string, string>>({});
  const [revealedDocs, setRevealedDocs] = useState<Record<string, boolean>>({});
  const [loadingDocs, setLoadingDocs] = useState(false);
  const [showRejectDialog, setShowRejectDialog] = useState(false);
  const [reviewAction, setReviewAction] = useState<"rejected" | "re-submit">("rejected");
  const [rejectingApp, setRejectingApp] = useState<OnboardingSession | null>(null);
  const [rejectionComment, setRejectionComment] = useState("");
  const [isSubmittingReject, setIsSubmittingReject] = useState(false);
  const { toast } = useToast();
  const { tenant, isLoading: tenantLoading, isMasterAdmin } = useTenant();

  const {
    pageItems: pagedApplications,
    page: appsPage,
    totalPages: appsTotalPages,
    totalItems: appsTotal,
    goPrev: appsGoPrev,
    goNext: appsGoNext,
    pageSize: appsPageSize,
  } = useListPagination(applications, String(applications.length));

  const loadApplications = useCallback(async () => {
    if (tenantLoading) return;
    if (!isMasterAdmin && !tenant?.id) {
      setApplications([]);
      setIsLoading(false);
      return;
    }

    try {
      let query = supabase
        .from("onboarding_sessions")
        .select("*")
        .order("created_at", { ascending: false });

      if (!isMasterAdmin && tenant?.id) {
        query = query.eq("tenant_id", tenant.id);
      }

      const { data, error } = await query;

      if (error) throw error;

      setApplications(data || []);
    } catch (error) {
      toast({
        title: "Error loading applications",
        description: (error as Error).message,
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
    }
  }, [tenant?.id, tenantLoading, isMasterAdmin, toast]);

  useEffect(() => {
    if (tenantLoading) return;
    loadApplications();
  }, [tenantLoading, loadApplications]);

  useEffect(() => {
    setRevealedDocs({});
    const loadDocumentUrls = async () => {
      if (!selectedApp) {
        setDocumentUrls({});
        return;
      }

      const docFields = ["license_picture", "passport_upload", "photo_upload"] as const;
      const paths = docFields
        .map((field) => ({ field, path: selectedApp[field] }))
        .filter((x) => !!x.path);

      if (paths.length === 0) {
        setDocumentUrls({});
        return;
      }

      setLoadingDocs(true);
      try {
        const entries = await Promise.all(
          paths.map(async ({ field, path }) => {
            const { data, error } = await supabase.storage
              .from("driver-documents")
              .createSignedUrl(path as string, 3600);
            if (error || !data?.signedUrl) return [field, ""] as const;
            return [field, data.signedUrl] as const;
          })
        );
        setDocumentUrls(Object.fromEntries(entries));
      } finally {
        setLoadingDocs(false);
      }
    };

    void loadDocumentUrls();
  }, [selectedApp]);

  const updateStatus = async (
    id: string,
    status: "accepted" | "rejected" | "re-submit",
    rejectionReason?: string
  ) => {
    try {
      // Get the session to find the user_id
      const session = applications.find(app => app.id === id);
      if (!session) {
        throw new Error("Session not found");
      }

      // Accepting swaps the onboarding role for driver, after which the
      // onboarding_sessions role trigger rejects any further status change.
      if (session.status !== "submitted") {
        throw new Error("Only submitted applications can be accepted, rejected or sent back for resubmission.");
      }

      if (status === "rejected" && !rejectionReason?.trim()) {
        throw new Error("Rejection comment is required.");
      }

      if (status === "re-submit" && !rejectionReason?.trim()) {
        throw new Error("A note telling the applicant what to fix is required.");
      }

      // Update session status
      const { error: updateError } = await supabase
        .from("onboarding_sessions")
        .update({
          status,
          reviewed_by: (await supabase.auth.getUser()).data.user?.id,
          reviewed_at: new Date().toISOString(),
          rejection_comment: status === "accepted" ? null : rejectionReason?.trim(),
        })
        .eq("id", id);

      if (updateError) throw updateError;

      // If accepted, change user role from onboarding to driver and create driver record
      if (status === "accepted") {
        console.log("Processing acceptance for user:", session.user_id, session.email);
        const targetTenantId = session.tenant_id || tenant?.id || null;

        // Check if driver record already exists in driver_profiles
        const { data: existingDriver, error: checkError } = await supabase
          .from("driver_profiles")
          .select("id, user_id, email, name, status, active")
          .eq("user_id", session.user_id)
          .maybeSingle();

        // New seat required when creating a brand-new active driver profile
        if (targetTenantId && !existingDriver) {
          const { data: tenantRow } = await supabase
            .from("tenants")
            .select("subscription_plan, max_users")
            .eq("id", targetTenantId)
            .maybeSingle();
          const { data: drivers } = await supabase
            .from("driver_profiles")
            .select("status, active")
            .eq("tenant_id", targetTenantId);
          const used = (drivers || []).filter((d) => isActiveDriverStatus(d.status, d.active)).length;
          const limit = driverLimitForPlan(tenantRow?.subscription_plan, tenantRow?.max_users);
          if (used >= limit) {
            throw new Error(DRIVER_LIMIT_REACHED_MESSAGE);
          }
        }

        if (checkError) {
          console.error("Error checking for existing driver:", checkError);
          throw new Error(`Failed to check for existing driver: ${checkError.message}`);
        }

        if (existingDriver) {
          console.log("Driver record already exists:", existingDriver.id);
          // Driver already exists, just update role
          const { error: removeError } = await supabase.rpc("remove_user_role", {
            p_user_id: session.user_id,
            p_role: "onboarding",
          });

          if (removeError) {
            console.error("Error removing onboarding role:", removeError);
            // Continue anyway - might already be removed
          }

          const { error: assignError } = await supabase.rpc("assign_user_role", {
            p_user_id: session.user_id,
            p_role: "driver",
          });

          if (assignError) {
            console.error("Error assigning driver role:", assignError);
            throw new Error(`Failed to assign driver role: ${assignError.message}`);
          }

          if (targetTenantId) {
            const { error: roleTenantFixError } = await supabase
              .from("user_roles")
              .update({ tenant_id: targetTenantId })
              .eq("user_id", session.user_id)
              .eq("role", "driver");
            if (roleTenantFixError) throw roleTenantFixError;

            const { error: existingDriverTenantFixError } = await supabase
              .from("driver_profiles")
              .update({ tenant_id: targetTenantId })
              .eq("id", existingDriver.id);
            if (existingDriverTenantFixError) throw existingDriverTenantFixError;
          }

          toast({
            title: "Application approved",
            description: `Driver role assigned. ${session.full_name || session.email} can now log in to the DSP Portal.`,
          });
        } else {
          console.log("No existing driver record found. Creating new driver record...");
          
          // Remove onboarding role first
          const { error: removeError } = await supabase.rpc("remove_user_role", {
            p_user_id: session.user_id,
            p_role: "onboarding",
          });

          if (removeError) {
            console.error("Error removing onboarding role:", removeError);
            // Continue anyway - might already be removed
          }

          // Assign driver role
          const { error: assignError } = await supabase.rpc("assign_user_role", {
            p_user_id: session.user_id,
            p_role: "driver",
          });

          if (assignError) {
            console.error("Error assigning driver role:", assignError);
            throw new Error(`Failed to assign driver role: ${assignError.message}`);
          }

          console.log("Driver role assigned successfully");

          // Use first_name/surname if available, otherwise parse from full_name
          const firstName = session.first_name || session.full_name?.split(' ')[0] || null;
          const surname = session.surname || session.full_name?.split(' ').slice(1).join(' ') || null;
          const fullName = session.full_name || (firstName && surname ? `${firstName} ${surname}` : null);
          
          // Get license info - prefer new fields, fallback to legacy
          const licenseNumber = session.drivers_license_number || session.license_number || null;
          const licenseExpiry = session.license_expiry_date || session.license_expiry || null;
          
          // Get approver user ID
          const { data: { user: approver } } = await supabase.auth.getUser();

          // Prepare driver data - driver_profiles is now the single source of truth
          const passportExpiry =
            session.passport_expiry_date != null && session.passport_expiry_date !== ""
              ? new Date(session.passport_expiry_date as string).toISOString().split("T")[0]
              : null;

          const driverData: Record<string, unknown> = {
            user_id: session.user_id,
            email: session.email,
            name: fullName || session.email,
            first_name: firstName,
            surname: surname,
            contact_phone: session.contact_phone || null,
            address_line_1: session.address_line_1 || null,
            address_line_2: session.address_line_2 || null,
            address_line_3: session.address_line_3 || null,
            postcode: session.post_code || null,
            emergency_contact_name: session.emergency_contact_name || null,
            emergency_contact_phone: session.emergency_contact_phone || null,
            license_number: licenseNumber,
            license_expiry: licenseExpiry ? new Date(licenseExpiry).toISOString().split('T')[0] : null,
            national_insurance: session.national_insurance_number || null,
            passport_number: session.passport_number || null,
            passport_expiry: passportExpiry,
            dvla_code: session.dvla_code || null,
            dbs_check: session.dbs_check ?? false,
            driver_availability: session.driver_availability || null,
            license_picture: session.license_picture || null,
            passport_upload: session.passport_upload || null,
            photo_upload: session.photo_upload || null,
            onboarded_at: new Date().toISOString(),
            onboarded_by: approver?.id || null,
            active: true,
          };

          driverData.tenant_id = targetTenantId;

          console.log("Creating driver_profiles record with data:", driverData);

          // Create driver_profiles record (single source of truth for driver data)
          const { data: newDriver, error: driverError } = await supabase
            .from("driver_profiles")
            .insert(driverData)
            .select("id, user_id, email, name")
            .single();

          if (driverError) {
            console.error("Error creating driver record:", driverError);
            console.error("Full error details:", JSON.stringify(driverError, null, 2));
            throw new Error(`Failed to create driver record: ${driverError.message}. Details: ${JSON.stringify(driverError)}`);
          }

          if (!newDriver) {
            throw new Error("Driver record insert returned no data");
          }

          if (targetTenantId) {
            const { error: roleTenantFixError } = await supabase
              .from("user_roles")
              .update({ tenant_id: targetTenantId })
              .eq("user_id", session.user_id)
              .eq("role", "driver");
            if (roleTenantFixError) throw roleTenantFixError;
          }

          console.log("Driver record created successfully:", newDriver.id);

          toast({
            title: "Application approved",
            description: `Driver account created and role assigned. ${session.full_name || session.email} can now log in to the DSP Portal.`,
          });
        }
      } else if (status === "rejected") {
        toast({
          title: "Application rejected",
          description: `Application for ${session.full_name || session.email} has been rejected.`,
        });
      } else if (status === "re-submit") {
        toast({
          title: "Resubmission requested",
          description: `${session.full_name || session.email} has been notified to resubmit their application.`,
        });
      }

      loadApplications();
      setSelectedApp(null);
    } catch (error) {
      toast({
        title: "Error updating application",
        description: (error as Error).message,
        variant: "destructive",
      });
    }
  };

  const openReviewDialog = (app: OnboardingSession, action: "rejected" | "re-submit") => {
    setReviewAction(action);
    setRejectingApp(app);
    setRejectionComment("");
    setShowRejectDialog(true);
  };

  const submitRejection = async () => {
    if (!rejectingApp) return;
    if (!rejectionComment.trim()) {
      toast({
        title: "Comment required",
        description:
          reviewAction === "rejected"
            ? "Please add a rejection reason before rejecting this application."
            : "Please tell the applicant what needs fixing before requesting a resubmission.",
        variant: "destructive",
      });
      return;
    }

    try {
      setIsSubmittingReject(true);
      await updateStatus(rejectingApp.id, reviewAction, rejectionComment);
      setShowRejectDialog(false);
      setRejectingApp(null);
      setRejectionComment("");
    } finally {
      setIsSubmittingReject(false);
    }
  };

  const getStatusBadge = (status: string) => {
    const variants: Record<string, "default" | "secondary" | "destructive" | "outline"> = {
      in_progress: "secondary",
      submitted: "default",
      accepted: "default",
      rejected: "destructive",
    };

    return (
      <Badge variant={variants[status] || "outline"}>
        {status.replace("_", " ").toUpperCase()}
      </Badge>
    );
  };

  const isImagePath = (path?: string) => {
    if (!path) return false;
    return /\.(png|jpe?g|gif|webp)$/i.test(path.split("?")[0] || path);
  };

  const fileNameFromPath = (path?: string) => {
    if (!path) return "";
    const segment = path.split("?")[0]?.split("/").pop() || path;
    try {
      return decodeURIComponent(segment);
    } catch {
      return segment;
    }
  };

  const sectionTitleClass = "font-semibold border-b pb-2";

  const detailField = (label: string, value?: string | null) => (
    <div className="space-y-1">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-sm font-medium text-foreground">{value?.trim() ? value : "N/A"}</p>
    </div>
  );

  const viewDocument = (field: "license_picture" | "passport_upload" | "photo_upload") => {
    const path = selectedApp?.[field];
    const url = documentUrls[field];
    if (!path || !url) return;
    if (isImagePath(path)) {
      setRevealedDocs((current) => ({ ...current, [field]: true }));
      return;
    }
    window.open(url, "_blank", "noopener,noreferrer");
  };

  const documentField = (
    field: "license_picture" | "passport_upload" | "photo_upload",
    label: string,
  ) => {
    const path = selectedApp?.[field];
    const url = documentUrls[field];
    if (!path) {
      return (
        <div className="space-y-1">
          <p className="text-xs text-muted-foreground">{label}</p>
          <p className="text-sm text-muted-foreground">Not uploaded</p>
        </div>
      );
    }

    return (
      <div className="space-y-1">
        <p className="text-xs text-muted-foreground">{label}</p>
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-medium break-all text-foreground">{fileNameFromPath(path)}</p>
            <Button type="button" size="sm" variant="outline" onClick={() => viewDocument(field)} disabled={!url}>
              View
            </Button>
          </div>
          {revealedDocs[field] && url && isImagePath(path) ? (
            <img src={url} alt={label} className="max-h-40 rounded border" />
          ) : null}
        </div>
      </div>
    );
  };

  if (isLoading) {
    return <div>Loading applications...</div>;
  }

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>Onboarding Applications</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Created</TableHead>
                <TableHead>Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pagedApplications.map((app) => (
                <TableRow key={app.id}>
                  <TableCell>{app.full_name || "N/A"}</TableCell>
                  <TableCell>{app.email}</TableCell>
                  <TableCell>{getStatusBadge(app.status)}</TableCell>
                  <TableCell>{new Date(app.created_at).toLocaleDateString()}</TableCell>
                  <TableCell>
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setSelectedApp(app)}
                      >
                        <Eye className="h-4 w-4" />
                      </Button>
                      {app.status === "submitted" && (
                        <>
                          <Button
                            size="sm"
                            variant="default"
                            onClick={() => updateStatus(app.id, "accepted")}
                          >
                            <CheckCircle className="h-4 w-4" />
                          </Button>
                          <Button
                            size="sm"
                            variant="destructive"
                            onClick={() => openReviewDialog(app, "rejected")}
                          >
                            <XCircle className="h-4 w-4" />
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => openReviewDialog(app, "re-submit")}
                            title="Request resubmit"
                          >
                            <RotateCcw className="h-4 w-4" />
                          </Button>
                        </>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {applications.length > 0 && (
            <ListPaginationBar
              className="mt-4"
              page={appsPage}
              totalPages={appsTotalPages}
              totalItems={appsTotal}
              pageSize={appsPageSize}
              onPrev={appsGoPrev}
              onNext={appsGoNext}
            />
          )}
        </CardContent>
      </Card>

      <Dialog open={!!selectedApp} onOpenChange={() => setSelectedApp(null)}>
        <DialogContent className="max-w-2xl max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Application Details</DialogTitle>
            <DialogDescription>
              Review the applicant's information
            </DialogDescription>
          </DialogHeader>
          {selectedApp && (
            <div className="space-y-6">
              <div className="space-y-3">
                <h3 className={sectionTitleClass}>Personal Information</h3>
                <div className="space-y-3">
                  {detailField("Name", selectedApp.full_name)}
                  {detailField("Email", selectedApp.email)}
                  {detailField("Phone", selectedApp.contact_phone)}
                  {detailField("Address 1", selectedApp.address_line_1)}
                  {detailField("Address 2", selectedApp.address_line_2)}
                  {detailField("Address 3", selectedApp.address_line_3)}
                  {detailField("Post Code", selectedApp.post_code)}
                </div>
              </div>
              <div className="space-y-3">
                <h3 className={sectionTitleClass}>License & Right to Work</h3>
                <div className="space-y-3">
                  {detailField("Drivers License Number", selectedApp.drivers_license_number || selectedApp.license_number)}
                  {detailField("License Expiry", selectedApp.license_expiry_date || selectedApp.license_expiry)}
                  {detailField("National Insurance", selectedApp.national_insurance_number)}
                  {detailField("Passport Number", selectedApp.passport_number)}
                  {detailField("Passport Expiry", selectedApp.passport_expiry_date)}
                </div>
              </div>
              <div className="space-y-3">
                <h3 className={sectionTitleClass}>Identity & Availability</h3>
                <div className="space-y-3">
                  {detailField("DVLA Code", selectedApp.dvla_code)}
                  {detailField("DBS Check", selectedApp.dbs_check ? "Yes" : "No")}
                  {detailField("Driver Availability", selectedApp.driver_availability)}
                </div>
              </div>
              <div className="space-y-3">
                <h3 className={sectionTitleClass}>Emergency Contact</h3>
                <div className="space-y-3">
                  {detailField("Name", selectedApp.emergency_contact_name)}
                  {detailField("Phone", selectedApp.emergency_contact_phone)}
                </div>
              </div>
              <div className="space-y-3">
                <h3 className={sectionTitleClass}>Uploaded Documents</h3>
                {loadingDocs && <p className="text-sm text-muted-foreground">Loading document links...</p>}
                <div className="space-y-3">
                  {documentField("license_picture", "License Picture")}
                  {documentField("passport_upload", "Passport Upload")}
                  {documentField("photo_upload", "Photo Upload")}
                </div>
              </div>
              <div className="space-y-3">
                <h3 className={sectionTitleClass}>Status</h3>
                {getStatusBadge(selectedApp.status)}
                {selectedApp.rejection_comment && (
                  <div className="space-y-1 rounded border bg-muted/40 p-3">
                    <p className="text-xs text-muted-foreground">
                      {selectedApp.status === "re-submit" ? "Resubmission Note" : "Rejection Comment"}
                    </p>
                    <p className="text-sm font-medium whitespace-pre-wrap text-foreground">
                      {selectedApp.rejection_comment}
                    </p>
                  </div>
                )}
              </div>
              {selectedApp.status === "submitted" && (
                <div className="flex gap-2 pt-4">
                  <Button
                    onClick={() => updateStatus(selectedApp.id, "accepted")}
                    className="flex-1"
                  >
                    <CheckCircle className="mr-2 h-4 w-4" />
                    Accept Application
                  </Button>
                  <Button
                    variant="destructive"
                    onClick={() => openReviewDialog(selectedApp, "rejected")}
                    className="flex-1"
                  >
                    <XCircle className="mr-2 h-4 w-4" />
                    Reject Application
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => openReviewDialog(selectedApp, "re-submit")}
                    className="flex-1"
                  >
                    <RotateCcw className="mr-2 h-4 w-4" />
                    Request Resubmit
                  </Button>
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog
        open={showRejectDialog}
        onOpenChange={(open) => {
          setShowRejectDialog(open);
          if (!open) {
            setRejectingApp(null);
            setRejectionComment("");
          }
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{reviewAction === "rejected" ? "Reject Application" : "Request Resubmit"}</DialogTitle>
            <DialogDescription>
              {reviewAction === "rejected"
                ? "Add a comment explaining why this application is rejected. The applicant will see this and can resubmit."
                : "Tell the applicant what to fix. Their form unlocks for editing and they will see this note."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">
              Applicant: {rejectingApp?.full_name || rejectingApp?.email || "Unknown"}
            </p>
            <Textarea
              value={rejectionComment}
              onChange={(e) => setRejectionComment(e.target.value)}
              placeholder={
                reviewAction === "rejected"
                  ? "Enter rejection reason and required corrections..."
                  : "e.g. Your driving licence has expired. Please upload a current one."
              }
              rows={5}
            />
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setShowRejectDialog(false);
                setRejectingApp(null);
                setRejectionComment("");
              }}
              disabled={isSubmittingReject}
            >
              Cancel
            </Button>
            <Button
              variant={reviewAction === "rejected" ? "destructive" : "default"}
              onClick={submitRejection}
              disabled={isSubmittingReject || !rejectionComment.trim()}
            >
              {reviewAction === "rejected"
                ? isSubmittingReject ? "Rejecting..." : "Reject Application"
                : isSubmittingReject ? "Sending..." : "Request Resubmit"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
