// Pulls highlights from notes nobody will edit again (imported from the old
// tracker), or from every note not read yet. One Claude Haiku call per note.
// Writes to the database with the secret key. Usage:
//   node --env-file=.env.local --conditions=react-server --import tsx scripts/highlights-backfill.ts <list-id> [--all] [--dry-run]
// Default: imported notes only. --all: every note whose current text hasn't
// been read. --dry-run: count them, call nothing. Safe to re-run: a note
// already read (unchanged since) is skipped.
import { createClient } from "@supabase/supabase-js";
import { runHighlights, type NoteRunResult } from "../lib/highlights/extract";

const args = process.argv.slice(2);
const listId = args.find((a) => !a.startsWith("--"));
const all = args.includes("--all");
const dryRun = args.includes("--dry-run");
if (!listId || !/^[0-9a-f-]{36}$/i.test(listId)) {
  console.error("Usage: highlights-backfill.ts <list-id> [--all] [--dry-run]");
  process.exit(1);
}

const CONCURRENCY = 4;

async function main() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!url || !secret) throw new Error("NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY must be set.");
  const db = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });

  const ids: string[] = [];
  for (let from = 0; ; from += 1000) {
    let q = db
      .from("rig_notes")
      .select("id, body, highlighted_body, imported, rigs!inner(list_id)")
      .eq("rigs.list_id", listId)
      .order("id")
      .range(from, from + 999);
    if (!all) q = q.eq("imported", true);
    const page = await q;
    if (page.error) throw new Error(page.error.message);
    for (const n of page.data) if (n.body && n.body !== n.highlighted_body) ids.push(n.id as string);
    if (page.data.length < 1000) break;
  }
  console.log(`${ids.length} note(s) to read${dryRun ? " (dry run: nothing called)" : ""}.`);
  if (dryRun || !ids.length) return;

  const counts: Record<NoteRunResult, number> = { updated: 0, unchanged: 0, gone: 0, failed: 0 };
  const queue = [...ids];
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      for (let id = queue.shift(); id; id = queue.shift()) counts[await runHighlights(db, id)]++;
    }),
  );
  console.log(JSON.stringify(counts));
  const { count } = await db
    .from("rig_highlights")
    .select("id, rigs!inner(list_id)", { count: "exact", head: true })
    .eq("rigs.list_id", listId);
  console.log(`${count ?? "?"} highlight(s) in the list now.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
