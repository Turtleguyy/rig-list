import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { getSupabaseEnv } from "@/lib/env";
import { authGate } from "@/lib/auth-gate";

// Refreshes the Supabase auth session on each request and writes the
// updated cookies to both the request (for Server Components) and the response.
export async function updateSession(request: NextRequest) {
  let response = NextResponse.next({ request });

  const env = getSupabaseEnv();
  if (!env) return response; // Not configured yet: serve the page anyway.

  const supabase = createServerClient(env.url, env.publishableKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        for (const { name, value } of cookiesToSet) {
          request.cookies.set(name, value);
        }
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) {
          response.cookies.set(name, value, options);
        }
      },
    },
  });

  // Do not put code between createServerClient and this call: it validates
  // the JWT and refreshes it if needed.
  const { data } = await supabase.auth.getClaims();
  const signedIn = Boolean(data?.claims?.sub);

  // Optimistic check only: pages, actions and RLS re-check the user.
  const decision = authGate({
    method: request.method,
    pathname: request.nextUrl.pathname,
    search: request.nextUrl.search,
    signedIn,
    isServerAction: request.headers.has("next-action"),
  });

  if (decision.kind === "redirect") {
    const url = request.nextUrl.clone();
    url.pathname = decision.pathname;
    url.search = "";
    if (decision.next) url.searchParams.set("next", decision.next);
    return withCookies(NextResponse.redirect(url), response);
  }

  if (decision.kind === "unauthorized") {
    return withCookies(NextResponse.json({ error: "Not signed in." }, { status: 401 }), response);
  }

  return response;
}

// Keep any refreshed/cleared auth cookies on a replacement response.
function withCookies(target: NextResponse, source: NextResponse) {
  for (const cookie of source.cookies.getAll()) target.cookies.set(cookie);
  return target;
}
