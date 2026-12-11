// Applies supabase/migrations to the remote database.
//   npm run db:push                 (extra args pass through, e.g. -- --dry-run)
// Env comes from `node --env-file=.env.local` (dotenv syntax), never from
// sourcing the file as shell code, so shell characters like & ; $ ( ) need no
// quoting or escaping. URL syntax still applies: a password containing
// @ # / ? % : must be percent-encoded in SUPABASE_DB_URL (see .env.example).
import { spawnSync } from "node:child_process";

const dbUrl = process.env.SUPABASE_DB_URL;
if (!dbUrl) {
  console.error("db-push: SUPABASE_DB_URL is not set in .env.local (see .env.example).");
  process.exit(1);
}

const result = spawnSync("supabase", ["db", "push", `--remote=${dbUrl}`, ...process.argv.slice(2)], {
  stdio: "inherit",
  shell: false, // argv is passed as-is: no shell parsing of the URL
});
if (result.error) {
  const hint = result.error.code === "ENOENT" ? " (supabase CLI not found: run `npm install`, then `npm run db:push`)" : "";
  console.error(`db-push: couldn't start the Supabase CLI: ${result.error.message}${hint}`);
  process.exit(1);
}
process.exit(result.status ?? 1);
