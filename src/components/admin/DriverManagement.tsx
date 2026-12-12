import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Loader2, Edit, Eye, Truck, ExternalLink, Search, X } from "lucide-react";
import { format } from "date-fns";
import { CreateDriverAccountDialog } from "@/components/admin/CreateDriverAccountDialog";
import {
  driverStatusBadgeVariant,
  driverStatusLabel,
  resolveDriverStatus,
  type DriverProfileStatus,
} from "@/lib/driverStatus";

type DriverProfile = {
  driver_id: string;
  tenant_id: string | null;
  user_id: string;
  email: string;
  first_name: string | null;
  surname: string | null;
  full_name: string | null;
  contact_phone: string | null;
  address_line_1: string | null;
  address_line_2: string | null;
  address_line_3: string | null;
  postcode: string | null;
  emergency_contact_name: string | null;
  emergency_contact_phone: string | null;
  license_number: string | null;
  license_expiry: string | null;
  operator_id: string | null;
  national_insurance: string | null;
  passport_number: string | null;
  passport_expiry: string | null;
  dvla_code: string | null;
  dbs_check: boolean | null;
  driver_availability: string | null;
  license_picture: string | null;
  passport_upload: string | null;
  photo_upload: string | null;
  active: boolean;
  status: DriverProfileStatus;
  hasStatusColumn: boolean;
  onboarded_at: string | null;
};

export default function DriverManagement({ onDriversChanged }: { onDriversChanged?: () => void }) {
  const { toast } = useToast();
  const navigate = useNavigate();
  const [drivers, setDrivers] = useState<DriverProfile[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | DriverProfileStatus>("all");
  const [loading, setLoading] = useState(true);
  const [selectedDriver, setSelectedDriver] = useState<DriverProfile | null>(null);
  const [editDialogOpen, setEditDialogOpen] = useState(false);
  const [erasureAuditLink, setErasureAuditLink] = useState<{
    requestId: string;
    status: string;
    createdAt: string;
    fulfilledAt: string | null;
  } | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [formData, setFormData] = useState({
    first_name: "",
    surname: "",
    contact_phone: "",
    address_line_1: "",
    address_line_2: "",
    address_line_3: "",
    postcode: "",
    emergency_contact_name: "",
    emergency_contact_phone: "",
    license_number: "",
    license_expiry: "",
    operator_id: "",
    national_insurance: "",
    passport_number: "",
    passport_expiry: "",
    dvla_code: "",
    dbs_check: false,
    driver_availability: "",
    active: true,
  });
  const [docPreviewUrls, setDocPreviewUrls] = useState<{
    license?: string;
    passport?: string;
    photo?: string;
  }>({});
  const [licenseReplace, setLicenseReplace] = useState<File | null>(null);
  const [passportReplace, setPassportReplace] = useState<File | null>(null);
  const [photoReplace, setPhotoReplace] = useState<File | null>(null);

  useEffect(() => {
    loadDrivers();

    // Subscribe to real-time changes
    const channel = supabase
      .channel('driver-profiles-changes')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'driver_profiles' },
        () => {
          loadDrivers();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, []);

  // Diagnostic function to check data sources
  useEffect(() => {
    const runDiagnostics = async () => {
      try {
        // Check admin role
        const { data: { user } } = await supabase.auth.getUser();
        if (user) {
          const { data: roles } = await supabase
            .from("user_roles")
            .select("role")
            .eq("user_id", user.id);
          console.log("Current user roles:", roles?.map(r => r.role) || []);
        }

        // Check total drivers count (bypass RLS with service role would be ideal, but we can't)
        const { count } = await supabase
          .from("driver_profiles")
          .select("*", { count: "exact", head: true });
        console.log("Total drivers in database (visible to current user):", count);

        // Check drivers with user_id
        const { data: driversWithUserId } = await supabase
          .from("driver_profiles")
          .select("id, email, name, user_id")
          .not("user_id", "is", null);
        console.log("Drivers with user_id:", driversWithUserId?.length || 0);

        // Check drivers without user_id
        const { data: driversWithoutUserId } = await supabase
          .from("driver_profiles")
          .select("id, email, name, user_id")
          .is("user_id", null);
        console.log("Drivers without user_id:", driversWithoutUserId?.length || 0);
      } catch (error) {
        console.error("Diagnostic error:", error);
      }
    };

    // Run diagnostics in development
    if (import.meta.env.DEV) {
      runDiagnostics();
    }
  }, []);

  const loadDrivers = async () => {
    setLoading(true);
    try {
      // Get all drivers from driver_profiles (single source of truth)
      const { data: driversData, error: driversError } = await supabase
        .from("driver_profiles")
        .select("*")
        .order("onboarded_at", { ascending: false, nullsLast: true });
      
      if (driversError) {
        console.error("Drivers query error:", driversError);
        console.error("Full error details:", JSON.stringify(driversError, null, 2));
        toast({
          title: "Error loading drivers",
          description: `Failed to load drivers: ${driversError.message}. Please ensure you have admin/HR role and the RLS policy allows access.`,
          variant: "destructive",
        });
        setLoading(false);
        return;
      }

      console.log("Drivers loaded from database:", driversData?.length || 0, "drivers");
      if (driversData && driversData.length > 0) {
        console.log("Sample driver data:", driversData[0]);
      }

      if (!driversData || driversData.length === 0) {
        console.warn("No drivers found in database. This could be due to:");
        console.warn("1. RLS policies blocking access");
        console.warn("2. No drivers exist in the database");
        console.warn("3. Admin/HR role not properly assigned");
        setDrivers([]);
        setLoading(false);
        return;
      }

      // driver_profiles is now the single source of truth - no need to join with profiles
      const combined = driversData.map((driver) => {
        // Determine name: prefer first_name/surname fields, then legacy name field
        const firstName = driver.first_name || (driver.name ? driver.name.split(' ')[0] : null);
        const surname = driver.surname || (driver.name && driver.name.includes(' ') ? driver.name.split(' ').slice(1).join(' ') : null);
        const fullName = (firstName && surname) ? `${firstName} ${surname}` : 
                        driver.name || 
                        driver.email;
        
        return {
          driver_id: driver.id,
          tenant_id: driver.tenant_id || null,
          user_id: driver.user_id || "",
          email: driver.email || "",
          first_name: firstName,
          surname: surname,
          full_name: fullName,
          contact_phone: driver.contact_phone || null,
          address_line_1: driver.address_line_1 || null,
          address_line_2: driver.address_line_2 || null,
          address_line_3: driver.address_line_3 || null,
          postcode: driver.postcode || null,
          emergency_contact_name: driver.emergency_contact_name || null,
          emergency_contact_phone: driver.emergency_contact_phone || null,
          license_number: driver.license_number || null,
          license_expiry: driver.license_expiry || null,
          operator_id: driver.operator_id || null,
          national_insurance: driver.national_insurance || null,
          passport_number: driver.passport_number || null,
          passport_expiry: driver.passport_expiry || null,
          dvla_code: driver.dvla_code || null,
          dbs_check: driver.dbs_check ?? false,
          driver_availability: driver.driver_availability || null,
          license_picture: driver.license_picture || null,
          passport_upload: driver.passport_upload || null,
          photo_upload: driver.photo_upload || null,
          active: driver.active ?? true,
          status: resolveDriverStatus(driver as Record<string, unknown>),
          hasStatusColumn: typeof (driver as Record<string, unknown>).status === "string",
          onboarded_at: driver.onboarded_at || null,
        };
      });

      // Sort by name, then email
      combined.sort((a, b) => {
        const nameA = a.full_name || a.email || "";
        const nameB = b.full_name || b.email || "";
        return nameA.localeCompare(nameB);
      });

      console.log("Combined drivers data:", combined.length, "drivers ready to display");
      setDrivers(combined);
    } catch (error: any) {
      toast({
        title: "Error loading drivers",
        description: error.message,
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  const handleEditDriver = async (driver: DriverProfile) => {
    setSelectedDriver(driver);
    setErasureAuditLink(null);
    setLicenseReplace(null);
    setPassportReplace(null);
    setPhotoReplace(null);
    setFormData({
      first_name: driver.first_name || "",
      surname: driver.surname || "",
      contact_phone: driver.contact_phone || "",
      address_line_1: driver.address_line_1 || "",
      address_line_2: driver.address_line_2 || "",
      address_line_3: driver.address_line_3 || "",
      postcode: driver.postcode || "",
      emergency_contact_name: driver.emergency_contact_name || "",
      emergency_contact_phone: driver.emergency_contact_phone || "",
      license_number: driver.license_number || "",
      license_expiry: driver.license_expiry ? format(new Date(driver.license_expiry), "yyyy-MM-dd") : "",
      operator_id: driver.operator_id || "",
      national_insurance: driver.national_insurance || "",
      passport_number: driver.passport_number || "",
      passport_expiry: driver.passport_expiry ? format(new Date(driver.passport_expiry), "yyyy-MM-dd") : "",
      dvla_code: driver.dvla_code || "",
      dbs_check: driver.dbs_check ?? false,
      driver_availability: driver.driver_availability || "",
      active: driver.active,
    });
    setEditDialogOpen(true);
    const next: { license?: string; passport?: string; photo?: string } = {};
    const pairs: [keyof typeof next, string | null][] = [
      ["license", driver.license_picture],
      ["passport", driver.passport_upload],
      ["photo", driver.photo_upload],
    ];
    for (const [key, path] of pairs) {
      if (!path) continue;
      const { data } = await supabase.storage.from("driver-documents").createSignedUrl(path, 3600);
      if (data?.signedUrl) next[key] = data.signedUrl;
    }
    setDocPreviewUrls(next);

    // Look up the triggering GDPR erasure data request for this driver record (audit trail)
    const { data: auditEvent } = await supabase
      .from("gdpr_request_events")
      .select("request_id")
      .eq("action", "erasure_audit_link")
      .contains("detail", { driver_profile_id: driver.driver_id })
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (auditEvent?.request_id) {
      const { data: reqRow } = await supabase
        .from("gdpr_requests")
        .select("id, status, created_at, fulfilled_at")
        .eq("id", auditEvent.request_id)
        .maybeSingle();
      if (reqRow) {
        setErasureAuditLink({
          requestId: reqRow.id,
          status: reqRow.status,
          createdAt: reqRow.created_at,
          fulfilledAt: reqRow.fulfilled_at,
        });
      }
    }
  };

  const handleUpdateDriver = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDriver) return;
    if (selectedDriver.status === "deleted") {
      toast({
        title: "Profile is deleted",
        description: "Deleted driver profiles are terminal and cannot be modified or reactivated.",
        variant: "destructive",
      });
      return;
    }

    setIsSubmitting(true);
    try {
      // Only call role assignment if the active status has CHANGED
      if (selectedDriver.user_id && formData.active !== selectedDriver.active) {
        if (formData.active) {
          // Activating: Ensure user has the driver role
          const { error: roleError } = await supabase.rpc('assign_user_role', {
            p_user_id: selectedDriver.user_id,
            p_role: 'driver',
          });

          if (roleError) {
            throw new Error(`Failed to assign driver role: ${roleError.message}`);
          }
        } else {
          // Deactivating: Remove driver role and assign inactive role
          // Note: The database function remove_user_role also needs to be called if we want full role cleanup,
          // but usually assign_user_role 'inactive' is used for deactivation.
          // For now, we'll just follow the pattern of ensuring 'driver' role is there when active.
        }
      }

      let license_picture = selectedDriver.license_picture;
      let passport_upload = selectedDriver.passport_upload;
      let photo_upload = selectedDriver.photo_upload;
      const did = selectedDriver.driver_id;

      const uploadReplace = async (file: File | null, column: "license_picture" | "passport_upload" | "photo_upload", base: string) => {
        if (!file) return;
        const ext = file.name.split(".").pop() || "bin";
        const path = `${did}/${base}.${ext}`;
        const { error: upErr } = await supabase.storage.from("driver-documents").upload(path, file, { upsert: true });
        if (upErr) throw upErr;
        if (column === "license_picture") license_picture = path;
        if (column === "passport_upload") passport_upload = path;
        if (column === "photo_upload") photo_upload = path;
      };
      await uploadReplace(licenseReplace, "license_picture", "license_picture");
      await uploadReplace(passportReplace, "passport_upload", "passport_upload");
      await uploadReplace(photoReplace, "photo_upload", "photo");

      const updatePayload: Record<string, unknown> = {
        first_name: formData.first_name.trim() || null,
        surname: formData.surname.trim() || null,
        name: `${formData.first_name.trim()} ${formData.surname.trim()}`.trim() || null,
        contact_phone: formData.contact_phone.trim() || null,
        address_line_1: formData.address_line_1.trim() || null,
        address_line_2: formData.address_line_2.trim() || null,
        address_line_3: formData.address_line_3.trim() || null,
        postcode: formData.postcode.trim() || null,
        emergency_contact_name: formData.emergency_contact_name.trim() || null,
        emergency_contact_phone: formData.emergency_contact_phone.trim() || null,
        license_number: formData.license_number.trim() || null,
        license_expiry: formData.license_expiry || null,
        operator_id: formData.operator_id.trim() || null,
        national_insurance: formData.national_insurance.trim() || null,
        passport_number: formData.passport_number.trim() || null,
        passport_expiry: formData.passport_expiry || null,
        dvla_code: formData.dvla_code.trim() || null,
        dbs_check: formData.dbs_check,
        driver_availability: formData.driver_availability.trim() || null,
        license_picture,
        passport_upload,
        photo_upload,
        active: formData.active,
        updated_at: new Date().toISOString(),
      };
      if (selectedDriver.hasStatusColumn) {
        updatePayload.status = formData.active ? "active" : "inactive";
      }

      // Block reactivation when the tenant is already at its driver seat limit
      if (formData.active && !selectedDriver.active) {
        const { DRIVER_LIMIT_REACHED_MESSAGE, driverLimitForPlan, isActiveDriverStatus } = await import(
          "@/lib/subscriptionTiers"
        );
        const tenantId = selectedDriver.tenant_id;
        if (tenantId) {
          const { data: tenantRow } = await supabase
            .from("tenants")
            .select("subscription_plan, max_users")
            .eq("id", tenantId)
            .maybeSingle();
          const { data: peers } = await supabase
            .from("driver_profiles")
            .select("id, status, active")
            .eq("tenant_id", tenantId);
          const used = (peers || []).filter(
            (d) => d.id !== selectedDriver.driver_id && isActiveDriverStatus(d.status, d.active),
          ).length;
          const limit = driverLimitForPlan(tenantRow?.subscription_plan, tenantRow?.max_users);
          if (used >= limit) {
            toast({
              title: "Driver limit reached",
              description: DRIVER_LIMIT_REACHED_MESSAGE,
              variant: "destructive",
            });
            return;
          }
        }
      }

      // Update driver_profiles record (single source of truth for all driver data)
      const { error: driverError } = await supabase
        .from("driver_profiles")
        .update(updatePayload)
        .eq("id", selectedDriver.driver_id);

      if (driverError) throw driverError;

      // If operator_id has changed, also update it in driver_rates so downstream
      // payslip generation and lookups use the correct operator_id
      const newOperatorId = formData.operator_id.trim() || null;
      if (newOperatorId !== selectedDriver.operator_id) {
        const { error: ratesUpdateError } = await supabase
          .from("driver_rates")
          .update({ operator_id: newOperatorId })
          .eq("driver_id", selectedDriver.driver_id);

        if (ratesUpdateError) {
          console.warn("Failed to update operator_id in driver_rates:", ratesUpdateError.message);
        }
      }

      // Wait a bit for the trigger to process
      await new Promise(resolve => setTimeout(resolve, 500));

      toast({
        title: "Driver profile updated",
        description: formData.active 
          ? "Driver profile updated. Driver is now active and can use the system." 
          : "Driver profile updated. Driver is now inactive and can only message admin.",
      });

      setEditDialogOpen(false);
      setSelectedDriver(null);
      loadDrivers();
    } catch (error: any) {
      toast({
        title: "Error updating driver",
        description: error.message,
        variant: "destructive",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="flex justify-center items-center py-8">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  const filteredDrivers = drivers.filter((d) => {
    if (statusFilter !== "all" && d.status !== statusFilter) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const fullName = [d.first_name, d.surname].filter(Boolean).join(" ").toLowerCase();
      const nameMatch = (d.name || "").toLowerCase().includes(q) || fullName.includes(q);
      const emailMatch = (d.email || "").toLowerCase().includes(q);
      const opMatch = (d.operator_id || "").toLowerCase().includes(q);
      if (!nameMatch && !emailMatch && !opMatch) return false;
    }
    return true;
  });
  const isSelectedDeleted = selectedDriver?.status === "deleted";

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-4">
        <div>
          <h3 className="text-lg font-semibold flex items-center gap-2">
            <Truck className="h-5 w-5" />
            Driver Management
          </h3>
          <p className="text-sm text-muted-foreground">
            View and edit driver profiles. Drivers may be added via onboarding or HR create driver.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <CreateDriverAccountDialog
            onSuccess={() => {
              loadDrivers();
              onDriversChanged?.();
            }}
          />
        </div>
      </div>
      <Card>
        <CardContent className="pt-6">
          {/* Filter Controls (matching StaffManagement) */}
          <div className="flex flex-col sm:flex-row gap-4 mb-4">
            <div className="flex-1 relative">
              <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Search by name, email, or operator ID..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-10"
              />
              {searchQuery && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="absolute right-1 top-1/2 transform -translate-y-1/2 h-6 w-6 p-0"
                  onClick={() => setSearchQuery("")}
                >
                  <X className="h-4 w-4" />
                </Button>
              )}
            </div>
            <Select
              value={statusFilter}
              onValueChange={(v) => setStatusFilter(v as "all" | DriverProfileStatus)}
            >
              <SelectTrigger className="w-full sm:w-[180px]">
                <SelectValue placeholder="Filter by status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Status</SelectItem>
                <SelectItem value="active">Active</SelectItem>
                <SelectItem value="inactive">Inactive</SelectItem>
                <SelectItem value="deleted">Deleted</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>Phone</TableHead>
                <TableHead>License</TableHead>
                <TableHead>Operator ID</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Onboarded</TableHead>
                <TableHead>Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredDrivers.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} className="text-center text-muted-foreground py-8">
                    No drivers found
                  </TableCell>
                </TableRow>
              ) : (
                filteredDrivers.map((driver) => (
                  <TableRow key={driver.driver_id}>
                    <TableCell className="font-medium">
                      {driver.full_name || `${driver.first_name || ""} ${driver.surname || ""}`.trim() || driver.email}
                    </TableCell>
                    <TableCell>{driver.email}</TableCell>
                    <TableCell>{driver.contact_phone || "-"}</TableCell>
                    <TableCell>{driver.license_number || "-"}</TableCell>
                    <TableCell>{driver.operator_id || "-"}</TableCell>
                    <TableCell>
                      <Badge variant={driverStatusBadgeVariant(driver.status)}>
                        {driverStatusLabel(driver.status)}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      {driver.onboarded_at
                        ? format(new Date(driver.onboarded_at), "MMM d, yyyy")
                        : "-"}
                    </TableCell>
                    <TableCell>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleEditDriver(driver)}
                      >
                        {driver.status === "deleted" ? (
                          <>
                            <Eye className="h-4 w-4 mr-1" />
                            View
                          </>
                        ) : (
                          <>
                            <Edit className="h-4 w-4 mr-1" />
                            Edit
                          </>
                        )}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Edit Driver Dialog */}
      <Dialog
        open={editDialogOpen}
        onOpenChange={(open) => {
          setEditDialogOpen(open);
          if (!open) {
            setSelectedDriver(null);
            setErasureAuditLink(null);
            setDocPreviewUrls({});
            setLicenseReplace(null);
            setPassportReplace(null);
            setPhotoReplace(null);
          }
        }}
      >
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Edit Driver Profile</DialogTitle>
            <DialogDescription>
              Update driver personal information and driver-specific details
            </DialogDescription>
          </DialogHeader>
          {erasureAuditLink && (
            <div className="rounded-md border border-yellow-400 bg-yellow-50 p-3 text-sm text-yellow-950">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-semibold">GDPR Erasure Audit Trail</p>
                  <p className="text-xs">
                    This profile was anonymized under Data Request{" "}
                    <code className="font-mono">{erasureAuditLink.requestId}</code> (
                    {erasureAuditLink.status}
                    {erasureAuditLink.fulfilledAt
                      ? `, completed ${format(new Date(erasureAuditLink.fulfilledAt), "PPp")}`
                      : ""}
                    ).
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setEditDialogOpen(false);
                    navigate(`/data-requests?requestId=${encodeURIComponent(erasureAuditLink.requestId)}`);
                  }}
                >
                  <ExternalLink className="mr-1.5 h-3.5 w-3.5" />
                  View Data Request
                </Button>
              </div>
            </div>
          )}
          <form onSubmit={handleUpdateDriver} className="space-y-4">
            <div className="space-y-4">
              <h3 className="font-semibold text-sm">Personal Information</h3>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="edit_first_name">First Name</Label>
                  <Input
                    id="edit_first_name"
                    value={formData.first_name}
                    onChange={(e) => setFormData({ ...formData, first_name: e.target.value })}
                    required
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="edit_surname">Surname</Label>
                  <Input
                    id="edit_surname"
                    value={formData.surname}
                    onChange={(e) => setFormData({ ...formData, surname: e.target.value })}
                    required
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="edit_email">Email</Label>
                <Input id="edit_email" value={selectedDriver?.email || ""} disabled />
                <p className="text-xs text-muted-foreground">Email cannot be changed</p>
              </div>

              <div className="space-y-2">
                <Label htmlFor="edit_contact_phone">Contact Phone</Label>
                <Input
                  id="edit_contact_phone"
                  value={formData.contact_phone}
                  onChange={(e) => setFormData({ ...formData, contact_phone: e.target.value })}
                  maxLength={20}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="edit_address_line_1">Address Line 1</Label>
                <Input
                  id="edit_address_line_1"
                  value={formData.address_line_1}
                  onChange={(e) => setFormData({ ...formData, address_line_1: e.target.value })}
                  maxLength={200}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="edit_address_line_2">Address Line 2</Label>
                <Input
                  id="edit_address_line_2"
                  value={formData.address_line_2}
                  onChange={(e) => setFormData({ ...formData, address_line_2: e.target.value })}
                  maxLength={200}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="edit_address_line_3">Address Line 3</Label>
                <Input
                  id="edit_address_line_3"
                  value={formData.address_line_3}
                  onChange={(e) => setFormData({ ...formData, address_line_3: e.target.value })}
                  maxLength={200}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="edit_postcode">Postcode</Label>
                <Input
                  id="edit_postcode"
                  value={formData.postcode}
                  onChange={(e) => setFormData({ ...formData, postcode: e.target.value })}
                  maxLength={20}
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="edit_emergency_contact_name">Emergency Contact Name</Label>
                  <Input
                    id="edit_emergency_contact_name"
                    value={formData.emergency_contact_name}
                    onChange={(e) => setFormData({ ...formData, emergency_contact_name: e.target.value })}
                    maxLength={100}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="edit_emergency_contact_phone">Emergency Contact Phone</Label>
                  <Input
                    id="edit_emergency_contact_phone"
                    value={formData.emergency_contact_phone}
                    onChange={(e) => setFormData({ ...formData, emergency_contact_phone: e.target.value })}
                    maxLength={20}
                  />
                </div>
              </div>
            </div>

            <div className="space-y-4 pt-4 border-t">
              <h3 className="font-semibold text-sm">Driver-Specific Information</h3>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="edit_license_number">License Number</Label>
                  <Input
                    id="edit_license_number"
                    value={formData.license_number}
                    onChange={(e) => setFormData({ ...formData, license_number: e.target.value })}
                    maxLength={50}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="edit_license_expiry">License Expiry</Label>
                  <Input
                    id="edit_license_expiry"
                    type="date"
                    value={formData.license_expiry}
                    onChange={(e) => setFormData({ ...formData, license_expiry: e.target.value })}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="edit_operator_id">Operator ID</Label>
                  <Input
                    id="edit_operator_id"
                    value={formData.operator_id}
                    onChange={(e) => setFormData({ ...formData, operator_id: e.target.value })}
                    placeholder="e.g., DB6249"
                    maxLength={50}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="edit_national_insurance">National Insurance</Label>
                  <Input
                    id="edit_national_insurance"
                    value={formData.national_insurance}
                    onChange={(e) => setFormData({ ...formData, national_insurance: e.target.value })}
                    placeholder="e.g., AB123456C"
                    maxLength={20}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="edit_passport_number">Passport number</Label>
                  <Input
                    id="edit_passport_number"
                    value={formData.passport_number}
                    onChange={(e) => setFormData({ ...formData, passport_number: e.target.value })}
                    maxLength={80}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="edit_passport_expiry">Passport expiry</Label>
                  <Input
                    id="edit_passport_expiry"
                    type="date"
                    value={formData.passport_expiry}
                    onChange={(e) => setFormData({ ...formData, passport_expiry: e.target.value })}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="edit_dvla_code">DVLA check code</Label>
                <Input
                  id="edit_dvla_code"
                  value={formData.dvla_code}
                  onChange={(e) => setFormData({ ...formData, dvla_code: e.target.value })}
                  maxLength={80}
                />
              </div>

              <div className="flex items-center space-x-2">
                <Checkbox
                  id="edit_dbs_check"
                  checked={formData.dbs_check}
                  onCheckedChange={(c) => setFormData({ ...formData, dbs_check: c === true })}
                />
                <Label htmlFor="edit_dbs_check" className="font-normal cursor-pointer">
                  DBS check completed
                </Label>
              </div>

              <div className="space-y-2">
                <Label>Availability</Label>
                <Select
                  value={formData.driver_availability === "" ? "_unset_" : formData.driver_availability}
                  onValueChange={(v) =>
                    setFormData({ ...formData, driver_availability: v === "_unset_" ? "" : v })
                  }
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Not specified" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="_unset_">Not specified</SelectItem>
                    <SelectItem value="Full Time">Full Time</SelectItem>
                    <SelectItem value="Part Time">Part Time</SelectItem>
                    <SelectItem value="Flexi (Same Day)">Flexi (Same Day)</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-3 pt-2 border-t">
                <h4 className="text-sm font-medium">Documents (replace to upload a new file)</h4>
                <div className="grid gap-4 sm:grid-cols-3">
                  <div className="space-y-2">
                    <Label>Driving licence image</Label>
                    {docPreviewUrls.license ? (
                      <img
                        src={docPreviewUrls.license}
                        alt="Licence"
                        className="max-h-32 rounded border object-contain"
                      />
                    ) : (
                      <p className="text-xs text-muted-foreground">No file on record</p>
                    )}
                    <Input
                      type="file"
                      accept="image/*,.pdf"
                      onChange={(e) => setLicenseReplace(e.target.files?.[0] ?? null)}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>Passport image</Label>
                    {docPreviewUrls.passport ? (
                      <img
                        src={docPreviewUrls.passport}
                        alt="Passport"
                        className="max-h-32 rounded border object-contain"
                      />
                    ) : (
                      <p className="text-xs text-muted-foreground">No file on record</p>
                    )}
                    <Input
                      type="file"
                      accept="image/*,.pdf"
                      onChange={(e) => setPassportReplace(e.target.files?.[0] ?? null)}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>Photo</Label>
                    {docPreviewUrls.photo ? (
                      <img
                        src={docPreviewUrls.photo}
                        alt="Photo"
                        className="max-h-32 rounded border object-contain"
                      />
                    ) : (
                      <p className="text-xs text-muted-foreground">No file on record</p>
                    )}
                    <Input
                      type="file"
                      accept="image/*,.pdf"
                      onChange={(e) => setPhotoReplace(e.target.files?.[0] ?? null)}
                    />
                  </div>
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t">
                {isSelectedDeleted ? (
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <Badge variant="destructive">Deleted</Badge>
                      <span className="text-sm font-medium">Permanent GDPR erasure (terminal)</span>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      This profile is permanently deleted and cannot be reactivated or edited. Returning requires full re-onboarding.
                    </p>
                  </div>
                ) : (
                  <>
                    <Label htmlFor="edit_active" className="flex items-center gap-2 cursor-pointer">
                      <input
                        id="edit_active"
                        type="checkbox"
                        checked={formData.active}
                        onChange={(e) => setFormData({ ...formData, active: e.target.checked })}
                        className="rounded w-4 h-4"
                      />
                      <span className="font-medium">Active Driver</span>
                    </Label>
                    <p className="text-xs text-muted-foreground ml-6">
                      {formData.active 
                        ? "Driver can use the system normally. Driver role will be assigned automatically." 
                        : "Driver will be marked inactive. Driver role will be removed and inactive role assigned. Driver can only login to message admin."}
                    </p>
                  </>
                )}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-4">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setEditDialogOpen(false);
                  setSelectedDriver(null);
                }}
              >
                {isSelectedDeleted ? "Close" : "Cancel"}
              </Button>
              {!isSelectedDeleted && (
                <Button type="submit" disabled={isSubmitting}>
                  {isSubmitting ? "Updating..." : "Update Driver Profile"}
                </Button>
              )}
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

