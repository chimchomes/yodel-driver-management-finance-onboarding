export type DriverProfileStatus = "active" | "inactive" | "deleted";

export type DriverStatusInput = {
  status?: string | null;
  active?: boolean | null;
  email?: string | null;
  first_name?: string | null;
  name?: string | null;
};

/**
 * Resolves a driver profile's lifecycle status: "active", "inactive", or "deleted".
 * Reads the explicit driver_profiles.status column when present, and falls back to
 * placeholder/active inspection so the UI remains safe even before migration
 * 07_driver_profile_status.sql is applied on an existing database.
 */
export function resolveDriverStatus(driver: DriverStatusInput): DriverProfileStatus {
  if (driver.status === "deleted") return "deleted";
  if (driver.status === "inactive") return "inactive";
  if (driver.status === "active") return "active";

  const email = (driver.email || "").trim();
  const isDeletedPlaceholder =
    /^deleted\d+@dsp\.com$/i.test(email) ||
    /^deleted-[a-f0-9]+@anonymized\.invalid$/i.test(email) ||
    (driver.first_name || "").trim().toLowerCase() === "deleted user" ||
    (driver.name || "").trim().toLowerCase() === "deleted user deleted user";

  if (isDeletedPlaceholder) return "deleted";
  return driver.active === false ? "inactive" : "active";
}

export function isDriverDeleted(driver: DriverStatusInput): boolean {
  return resolveDriverStatus(driver) === "deleted";
}

export function driverStatusLabel(status: DriverProfileStatus): string {
  if (status === "deleted") return "Deleted";
  if (status === "inactive") return "Inactive";
  return "Active";
}

export function driverStatusBadgeVariant(
  status: DriverProfileStatus,
): "default" | "secondary" | "destructive" {
  if (status === "deleted") return "destructive";
  if (status === "inactive") return "secondary";
  return "default";
}
