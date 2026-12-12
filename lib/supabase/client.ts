import { createBrowserClient } from "@supabase/ssr";
import { requireSupabaseEnv } from "@/lib/env";

// Supabase client for Client Components. Runs as the signed-in user (RLS applies).
export function createClient() {
  const { url, publishableKey } = requireSupabaseEnv();
  return createBrowserClient(url, publishableKey);
}

let browserClient: ReturnType<typeof createClient> | undefined;

/**
 * The signed-in user's client, made on first use. Call it in event handlers
 * and effects, never during render: Client Components also render on the
 * server, and creating the client there starts its auth session (which reads
 * the clock, an error while Next prerenders).
 */
export function db() {
  browserClient ??= createClient();
  return browserClient;
}
