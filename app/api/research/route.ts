// POST { rigId }: start researching a rig. Checks the caller's access and the
// list's daily budget, claims the run, answers 202 at once, and does the work
// in after(), so a locked phone or lost signal doesn't stop it.
import { after } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { runResearch } from "@/lib/research/job";
import { dailyLimit as limitFor } from "@/lib/ai-budget";

const dailyLimit = () => limitFor("research");

export const maxDuration = 300;


const json = (status: number, body: Record<string, unknown>) => Response.json(body, { status });

/**
 * Research can't start: say so on the rig itself, so the card shows why (with
 * Retry) after a refresh too, instead of a "Researching…" with no run behind
 * it. A rig that's running or done keeps its state.
 */
async function refuse(db: ReturnType<typeof createAdminClient>, rigId: string, status: number, error: string) {
  const res = await db
    .from("rigs")
    .update({ research_status: "failed", research_error: error })
    .eq("id", rigId)
    .in("research_status", ["pending", "failed"]);
  if (res.error) console.error(`research ${rigId}: refuse: ${res.error.message}`);
  return json(status, { error });
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { rigId?: unknown } | null;
  const rigId = typeof body?.rigId === "string" ? body.rigId : null;
  if (!rigId || !/^[0-9a-f-]{36}$/i.test(rigId)) return json(400, { error: "Which rig?" });

  // Access first, as the signed-in user: RLS only shows rigs in your lists.
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  if (!auth?.claims?.sub) return json(401, { error: "Sign in again." });
  const visible = await supabase.from("rigs").select("id").eq("id", rigId).maybeSingle();
  if (visible.error) return json(500, { error: "Couldn't check the rig. Try again." });
  if (!visible.data) return json(404, { error: "That rig isn't in your list." });

  const db = createAdminClient();
  // The browser tests set this so quick add doesn't start paid research runs.
  if (process.env.RESEARCH_OFF === "1") return refuse(db, rigId, 503, "Research is turned off on this server.");

  const claim = await db.rpc("claim_research", { p_rig_id: rigId, p_daily_limit: dailyLimit() });
  if (claim.error) {
    console.error(`research ${rigId}: claim: ${claim.error.message}`);
    return json(500, { error: "Couldn't start research. Try again." });
  }
  const c = claim.data as { ok: boolean; reason?: string; run_id?: string; started_at?: string; list_id?: string };
  if (!c.ok) {
    if (c.reason === "running") return json(409, { error: "Already researching this rig." });
    // Not 409: the phone reads that as "research is running" and would show it.
    if (c.reason === "rechecking") return json(423, { error: "This rig is being re-checked. Try again in a minute." });
    if (c.reason === "budget") {
      // The limit is a rolling 24 hours (claim_research counts runs since then).
      const error = `Your list has used its ${dailyLimit()} research runs in the last 24 hours. Try again later.`;
      return refuse(db, rigId, 429, error);
    }
    return json(404, { error: "That rig isn't in your list." });
  }

  const userId = auth.claims.sub;
  after(() => runResearch(db, rigId, { runId: c.run_id!, startedAt: c.started_at!, listId: c.list_id!, userId }));
  return json(202, { status: "running", startedAt: c.started_at });
}
