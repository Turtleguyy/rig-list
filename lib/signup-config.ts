// Pure helpers for scripts/sync-signup-config.ts, split out so they can be
// unit-tested without touching the database.

type Env = Record<string, string | undefined>;

const set = (value: string | undefined) => Boolean(value?.trim());

/**
 * Inside an actual Vercel build (not a local run whose .env.local came from
 * `vercel env pull`, which also writes VERCEL=1 and VERCEL_ENV=development).
 * Vercel's build machines set CI=1, and git deploys set VERCEL_GIT_COMMIT_SHA;
 * neither ends up in a pulled .env.local with a value.
 */
export function isVercelBuild(env: Env): boolean {
  return set(env.VERCEL) && (set(env.CI) || set(env.VERCEL_GIT_COMMIT_SHA));
}

/** Why the sync should not run, or null to run it. Only production Vercel builds sync. */
export function skipReason(env: Env): string | null {
  if (isVercelBuild(env) && env.VERCEL_ENV !== "production") {
    return `Vercel ${env.VERCEL_ENV || "unknown"} build`;
  }
  return null;
}

export function parseSignupConfig(env: Env) {
  const emails = (env.ALLOWED_SIGNUP_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  const open = (env.OPEN_SIGNUP ?? "").trim().toLowerCase() === "true";
  return { emails, open };
}
