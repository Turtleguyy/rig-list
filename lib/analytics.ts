// Product events to PostHog, from the server or the browser, with one plain
// request and no SDK (nothing extra to download on a slow lot connection).
//
// - Off unless NEXT_PUBLIC_POSTHOG_KEY is set (the key is a public project
//   key, safe in the browser). ANALYTICS_OFF=1 turns it off on a server
//   (the browser tests set it).
// - The person is their user id (a random uuid). Never send names, emails,
//   rig names or note text: properties are counts, ids and flags.
// - Never throws and never blocks: a lost event is fine, a broken save isn't.

export type AnalyticsEvent =
  | "signed_up"
  | "invite_created"
  | "invite_accepted"
  | "rig_added"
  | "research_done"
  | "research_failed"
  | "note_saved";

export type EventProperties = Record<string, string | number | boolean | null>;

const DEFAULT_HOST = "https://us.i.posthog.com";

export function analyticsConfig(env: Record<string, string | undefined> = readEnv()) {
  const key = env.NEXT_PUBLIC_POSTHOG_KEY?.trim();
  if (!key || env.ANALYTICS_OFF === "1") return null;
  const host = (env.NEXT_PUBLIC_POSTHOG_HOST?.trim() || DEFAULT_HOST).replace(/\/+$/, "");
  return { key, host };
}

// Spelled out so Next inlines the public values into the browser bundle.
function readEnv(): Record<string, string | undefined> {
  return {
    NEXT_PUBLIC_POSTHOG_KEY: process.env.NEXT_PUBLIC_POSTHOG_KEY,
    NEXT_PUBLIC_POSTHOG_HOST: process.env.NEXT_PUBLIC_POSTHOG_HOST,
    ANALYTICS_OFF: typeof window === "undefined" ? process.env.ANALYTICS_OFF : undefined,
  };
}

/** The request body PostHog's capture endpoint takes. Pure, for tests. */
export function eventBody(key: string, event: AnalyticsEvent, distinctId: string, properties: EventProperties = {}) {
  return {
    api_key: key,
    event,
    distinct_id: distinctId,
    timestamp: new Date().toISOString(),
    properties: { ...properties, $lib: "rig-list", source: typeof window === "undefined" ? "server" : "web" },
  };
}

/** Sends one event. Resolves when sent (or given up on); never rejects. */
export async function capture(event: AnalyticsEvent, distinctId: string | null | undefined, properties?: EventProperties) {
  const config = analyticsConfig();
  if (!config || !distinctId) return;
  try {
    await fetch(`${config.host}/i/v0/e/`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(eventBody(config.key, event, distinctId, properties)),
      keepalive: true, // survives the page going away right after
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    // no signal, blocked, PostHog down: skip it
  }
}

/**
 * This sign-in link created the account: Supabase confirms the email the
 * first time a magic link is used, so a confirmation moments ago means a new
 * account (later sign-ins have an old one).
 */
export function isFirstSignIn(user: { email_confirmed_at?: string | null }, now: number, windowMs = 2 * 60 * 1000): boolean {
  const at = user.email_confirmed_at ? Date.parse(user.email_confirmed_at) : NaN;
  return Number.isFinite(at) && now - at >= -windowMs && now - at <= windowMs;
}
