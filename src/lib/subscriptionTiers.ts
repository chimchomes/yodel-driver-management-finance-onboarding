/**
 * Subscription tier definitions (shared by app + docs).
 * Free is app-only; Tier 2 / Tier 3 use Stripe Price IDs from edge secrets.
 */

export type SubscriptionTier = "free" | "tier2" | "tier3";

export const TIER_DRIVER_LIMITS: Record<SubscriptionTier, number> = {
  free: 3,
  tier2: 20,
  tier3: 80,
};

export const TIER_LABELS: Record<SubscriptionTier, string> = {
  free: "Free",
  tier2: "Tier 2",
  tier3: "Tier 3",
};

export const TIER_PRICES: Record<SubscriptionTier, string> = {
  free: "£0",
  tier2: "£9.99 / year",
  tier3: "£24.99 / year",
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
  // Legacy default before Stripe tiers
  if (p === "standard") return "tier3";
  return "free";
}

export function driverLimitForPlan(plan: string | null | undefined, maxUsers?: number | null): number {
  if (typeof maxUsers === "number" && maxUsers > 0) return maxUsers;
  return TIER_DRIVER_LIMITS[normalizePlan(plan)];
}

export function isActiveDriverStatus(status: string | null | undefined, active?: boolean | null): boolean {
  if (status === "deleted") return false;
  if (status === "inactive") return false;
  if (active === false) return false;
  return true;
}
