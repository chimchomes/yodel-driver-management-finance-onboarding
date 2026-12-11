export const TENANT_DISABLED_MESSAGE =
  "This company is disabled. Please contact your admin.";

type AccessClient = {
  from: (table: string) => {
    select: (columns: string) => {
      eq: (
        column: string,
        value: string,
      ) => {
        maybeSingle: () => Promise<{
          data: { access_status?: string | null } | null;
          error: { message: string } | null;
        }>;
      } & Promise<{
        data: Array<{ role?: string; tenant_id?: string | null }> | null;
        error: { message: string } | null;
      }>;
    };
  };
};

function denied(corsHeaders: Record<string, string>, status: number, error: string): Response {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

/**
 * Blocks a signed-in company user when their tenant access_status is disabled.
 * Master admins are allowed so they can turn access back on.
 * Returns a 403 response, or null when the caller may continue.
 */
export async function tenantAccessDeniedResponse(
  supabaseAdmin: AccessClient,
  userId: string,
  corsHeaders: Record<string, string>,
): Promise<Response | null> {
  const { data: roles, error } = await supabaseAdmin
    .from("user_roles")
    .select("role, tenant_id")
    .eq("user_id", userId);

  if (error) return denied(corsHeaders, 500, "Could not verify company access.");

  const list = roles ?? [];
  if (list.some((row) => row.role === "master_admin")) return null;

  const tenantId = list.find((row) => row.tenant_id)?.tenant_id;
  if (!tenantId) return null;

  const blocked = await tenantIdAccessDeniedResponse(supabaseAdmin, tenantId, corsHeaders);
  return blocked;
}

/** Blocks writes aimed at a company whose access_status is disabled. */
export async function tenantIdAccessDeniedResponse(
  supabaseAdmin: AccessClient,
  tenantId: string,
  corsHeaders: Record<string, string>,
): Promise<Response | null> {
  const { data: tenant, error } = await supabaseAdmin
    .from("tenants")
    .select("access_status")
    .eq("id", tenantId)
    .maybeSingle();

  if (error) return denied(corsHeaders, 500, "Could not verify company access.");
  if (tenant?.access_status === "disabled") {
    return denied(corsHeaders, 403, TENANT_DISABLED_MESSAGE);
  }
  return null;
}
