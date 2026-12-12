import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { io } from "next/cache";
import { requireSupabaseEnv } from "@/lib/env";

// Supabase client for Server Components, Server Actions and Route Handlers.
// Runs as the signed-in user via their session cookies (RLS applies).
// Create a new one per request; never share it between requests.
export async function createClient() {
  const { url, publishableKey } = requireSupabaseEnv();
  const cookieStore = await cookies();
  // With partial prefetching, cookies() can resolve during a runtime
  // prerender, and the auth client reads the clock as soon as it starts
  // (Date.now() is an error there). io() keeps everything after it out of
  // prerenders; on a real request it resolves immediately.
  await io();

  return createServerClient(url, publishableKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, options);
          }
        } catch {
          // Called from a Server Component, where cookies are read-only.
          // Safe to ignore: proxy.ts refreshes the session on every request.
        }
      },
    },
  });
}
