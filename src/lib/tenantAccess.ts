import { supabase } from "@/integrations/supabase/client";
import { toast } from "@/hooks/use-toast";

export const TENANT_DISABLED_MESSAGE =
  "This company is disabled. Please contact your admin.";

const NOTICE_KEY = "dsp.tenantDisabledNotice";

let inFlight: Promise<boolean> | null = null;

export function showTenantDisabledNotice(): void {
  const message = sessionStorage.getItem(NOTICE_KEY);
  if (!message) return;
  sessionStorage.removeItem(NOTICE_KEY);
  toast({
    title: "Company disabled",
    description: message,
    variant: "destructive",
  });
}

function onLoginPage(): boolean {
  const path = window.location.pathname;
  return path === "/" || path === "/login" || path === "/onboarding-login";
}

async function checkOnce(): Promise<boolean> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) return false;

  const { data, error } = await supabase.rpc("my_tenant_access_status");
  if (error) {
    console.error("Tenant access check failed:", error);
    return false;
  }
  if (data !== "disabled") return false;

  sessionStorage.setItem(NOTICE_KEY, TENANT_DISABLED_MESSAGE);
  try {
    await supabase.auth.signOut();
  } catch {
    // Still refuse entry if sign-out fails.
  }

  if (!onLoginPage()) {
    window.location.assign("/login");
  }
  return true;
}

/** Returns true when the signed-in company is disabled and the session was ended. */
export function rejectIfTenantDisabled(): Promise<boolean> {
  if (!inFlight) {
    inFlight = checkOnce().finally(() => {
      inFlight = null;
    });
  }
  return inFlight;
}
