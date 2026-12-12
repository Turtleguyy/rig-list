import "server-only";
import { createClient } from "@supabase/supabase-js";
import { requireSupabaseEnv } from "@/lib/env";

/**
 * Service-role client: bypasses RLS. Only for server jobs that run without a
 * user session (research), after the route has checked the caller's access.
 */
export function createAdminClient() {
  const { url } = requireSupabaseEnv();
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!secret) throw new Error("SUPABASE_SECRET_KEY is not set (see .env.example).");
  return createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });
}
