// Copies ALLOWED_SIGNUP_EMAILS and OPEN_SIGNUP into the database, where the
// "before user created" auth hook reads them (Postgres can't read Vercel env).
//
//   npm run sync:signup-config            (reads .env.local)
//   On Vercel: runs before `next build`, production deploys only.
import { createClient } from "@supabase/supabase-js";

async function main() {
  if (process.env.VERCEL && process.env.VERCEL_ENV !== "production") {
    console.log(`sync-signup-config: skipped (VERCEL_ENV=${process.env.VERCEL_ENV}).`);
    return;
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!url || !secret) {
    throw new Error("sync-signup-config: NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY are required.");
  }

  const emails = (process.env.ALLOWED_SIGNUP_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  const open = (process.env.OPEN_SIGNUP ?? "").trim().toLowerCase() === "true";

  const supabase = createClient(url, secret, { auth: { persistSession: false } });
  const { error } = await supabase.rpc("set_signup_config", {
    p_allowed_emails: emails,
    p_open_signup: open,
  });
  if (error) throw new Error(`sync-signup-config: ${error.message}`);

  // Counts only: the emails themselves never go in build logs.
  console.log(`sync-signup-config: ${emails.length} allowed email(s), open sign-up ${open ? "ON" : "off"}.`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
