// POST { rigId }: pull highlights out of your note on this rig. The phone
// calls it a few seconds after your note stops changing. Answers 202 at once
// and does the work in after(); the card gets the result through realtime.
import { after } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { runHighlights } from "@/lib/highlights/extract";
import { dailyLimit } from "@/lib/ai-budget";

export const maxDuration = 60;

const json = (status: number, body: Record<string, unknown>) => Response.json(body, { status });

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { rigId?: unknown } | null;
  const rigId = typeof body?.rigId === "string" ? body.rigId : null;
  if (!rigId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rigId)) return json(400, { error: "Which rig?" });

  // As the signed-in user: RLS shows notes only on rigs in your lists.
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  const userId = auth?.claims?.sub;
  if (!userId) return json(401, { error: "Sign in again." });
  const note = await supabase
    .from("rig_notes")
    .select("id, rigs!inner(list_id)")
    .eq("rig_id", rigId)
    .eq("author_id", userId)
    .maybeSingle();
  if (note.error) return json(500, { error: "Couldn't read your note." });
  // No note (it was cleared): its highlights went with it.
  if (!note.data) return json(200, { status: "none" });
  if (process.env.RESEARCH_OFF === "1") return json(503, { error: "AI is turned off on this server." });
  const listId = (note.data as unknown as { rigs: { list_id: string } }).rigs.list_id;

  const db = createAdminClient();
  const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const runs = await db
    .from("research_runs")
    .select("id", { count: "exact", head: true })
    .eq("list_id", listId)
    .eq("kind", "highlights")
    .gt("started_at", since);
  if (runs.error) return json(500, { error: "Couldn't check the budget." });
  if ((runs.count ?? 0) >= dailyLimit("highlights")) {
    return json(429, { error: "Your list has pulled highlights from enough notes for today." });
  }

  const noteId = note.data.id as string;
  after(() => runHighlights(db, noteId).then(() => undefined));
  return json(202, { status: "running" });
}
