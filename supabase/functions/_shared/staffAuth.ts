import { createClient } from "npm:@supabase/supabase-js@2.98.0";

export async function isAuthorizedStaffOrWorker(request: Request): Promise<boolean> {
  const authHeader = request.headers.get("authorization") ?? "";
  if (!authHeader.toLowerCase().startsWith("bearer ")) return false;
  const token = authHeader.slice(7).trim();
  if (!token) return false;

  const workerToken = Deno.env.get("ORDER_NOTIFICATION_WORKER_TOKEN");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if ((workerToken && token === workerToken) || (serviceRoleKey && token === serviceRoleKey)) {
    return true;
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!supabaseUrl || !anonKey) return false;

  const client = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await client.rpc("is_order_staff");
  return !error && data === true;
}
