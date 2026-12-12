import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.39.3";

export type SubscriptionTier = "free" | "tier2" | "tier3";

export const TIER_DRIVER_LIMITS: Record<SubscriptionTier, number> = {
  free: 3,
  tier2: 20,
  tier3: 80,
};

export const DRIVER_LIMIT_REACHED_MESSAGE =
  "You've reached your driver limit. Free up a space or upgrade.";

export const DOWNGRADE_BLOCKED_MESSAGE =
  "You have too many drivers for that plan. Free up spaces first.";

export function normalizePlan(plan: string | null | undefined): SubscriptionTier {
  const p = (plan || "").trim().toLowerCase();
  if (p === "tier2" || p === "tier_2" || p === "2") return "tier2";
  if (p === "tier3" || p === "tier_3" || p === "3") return "tier3";
  if (p === "free" || p === "tier1" || p === "tier_1" || p === "1") return "free";
  if (p === "standard") return "tier3";
  return "free";
}

export function driverLimitForPlan(plan: string | null | undefined, maxUsers?: number | null): number {
  if (typeof maxUsers === "number" && maxUsers > 0) return maxUsers;
  return TIER_DRIVER_LIMITS[normalizePlan(plan)];
}

/** Count drivers that consume a seat (not deleted / not inactive). */
export async function countActiveDrivers(
  supabase: SupabaseClient,
  tenantId: string,
): Promise<number> {
  const { count, error } = await supabase
    .from("driver_profiles")
    .select("id", { count: "exact", head: true })
    .eq("tenant_id", tenantId)
    .neq("status", "deleted")
    .neq("status", "inactive")
    .neq("active", false);

  if (error) {
    // Fallback if status filter quirks: count all then filter in app
    const { data, error: listErr } = await supabase
      .from("driver_profiles")
      .select("status, active")
      .eq("tenant_id", tenantId);
    if (listErr) throw listErr;
    return (data || []).filter((d) => {
      if (d.status === "deleted" || d.status === "inactive") return false;
      if (d.active === false) return false;
      return true;
    }).length;
  }
  return count ?? 0;
}

export async function assertCanAddDriver(
  supabase: SupabaseClient,
  tenantId: string,
): Promise<{ ok: true; limit: number; used: number } | { ok: false; error: string; limit: number; used: number }> {
  const { data: tenant, error } = await supabase
    .from("tenants")
    .select("subscription_plan, max_users, access_status")
    .eq("id", tenantId)
    .maybeSingle();

  if (error || !tenant) {
    return { ok: false, error: "Company not found.", limit: 0, used: 0 };
  }
  if (tenant.access_status === "disabled") {
    return { ok: false, error: "This company is disabled.", limit: 0, used: 0 };
  }

  const limit = driverLimitForPlan(tenant.subscription_plan, tenant.max_users);
  const used = await countActiveDrivers(supabase, tenantId);
  if (used >= limit) {
    return { ok: false, error: DRIVER_LIMIT_REACHED_MESSAGE, limit, used };
  }
  return { ok: true, limit, used };
}
