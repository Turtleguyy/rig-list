// The app's public origin, for links we email (the magic link's redirect).
// Comes only from server-side configuration, never from request headers
// (Origin, Host, X-Forwarded-Host), which a caller can set to anything.
//
//   SITE_URL                        explicit override (e.g. a LAN address for phone testing)
//   Vercel production               https://$VERCEL_PROJECT_PRODUCTION_URL
//   Vercel preview                  https://$VERCEL_URL (this deployment's own URL)
//   local dev (no SITE_URL)         http://localhost:3000
// Every value must also be in Supabase → Authentication → URL Configuration → Redirect URLs.

type Env = Partial<Record<string, string | undefined>>;

export function siteUrl(env: Env = process.env): string {
  if (env.SITE_URL) return normalize(env.SITE_URL);

  if (env.VERCEL_ENV === "production" && env.VERCEL_PROJECT_PRODUCTION_URL) {
    return normalize(`https://${env.VERCEL_PROJECT_PRODUCTION_URL}`);
  }
  if (env.VERCEL_ENV && env.VERCEL_URL) {
    return normalize(`https://${env.VERCEL_URL}`);
  }
  if (env.NODE_ENV !== "production") return "http://localhost:3000";

  throw new Error("SITE_URL is not set: can't build sign-in links.");
}

function normalize(value: string): string {
  const url = new URL(value); // throws on garbage
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error(`SITE_URL must be http(s): ${value}`);
  }
  return url.origin;
}

/** Where the magic link lands: /auth/confirm on our own origin. */
export function confirmUrl(
  { next, inviteToken }: { next: string; inviteToken?: string },
  origin: string = siteUrl(),
): string {
  const url = new URL("/auth/confirm", origin);
  url.searchParams.set("next", next);
  if (inviteToken) url.searchParams.set("invite", inviteToken);
  return url.toString();
}
