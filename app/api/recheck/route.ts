// POST { rigIds }: re-check these rigs against the list's criteria (one rig,
// or every rig that needs it). Checks the caller can see every rig and that
// they're all in one list, claims them within the list's daily budget,
// answers 202 at once, and judges them in after(). Cards update through
// realtime as each rig lands.
import { after } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { runRecheck, type Claimed } from "@/lib/recheck/run";
import { dailyLimit } from "@/lib/ai-budget";

export const maxDuration = 300;
/** Everything ends by then (from the request), short of the 300 s. */
const JOB_BUDGET_MS = 285_000;
const MAX_RIGS = 500;

const json = (status: number, body: Record<string, unknown>) => Response.json(body, { status });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: Request) {
  const t0 = Date.now();
  const body = (await request.json().catch(() => null)) as { rigIds?: unknown } | null;
  const rigIds = Array.isArray(body?.rigIds) ? [...new Set(body.rigIds)] : [];
  if (!rigIds.length || rigIds.length > MAX_RIGS || !rigIds.every((id) => typeof id === "string" && UUID.test(id))) {
    return json(400, { error: "Which rigs?" });
  }

  // Access first, as the signed-in user: RLS only shows rigs in your lists.
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  if (!auth?.claims?.sub) return json(401, { error: "Sign in again." });
  const visible = await supabase.from("rigs").select("id, list_id").in("id", rigIds as string[]);
  if (visible.error) return json(500, { error: "Couldn't check the rigs. Try again." });
  // A rig deleted meanwhile (or not saved yet) is left out, not a reason to
  // refuse the rest. The rest must all be in one list.
  const lists = new Set(visible.data.map((r) => r.list_id as string));
  if (lists.size !== 1) return json(404, { error: "Those rigs aren't in your list." });
  const [listId] = lists;
  if (process.env.RESEARCH_OFF === "1") return json(503, { error: "AI is turned off on this server." });

  const db = createAdminClient();
  const claim = await db.rpc("claim_recheck", {
    p_list_id: listId,
    p_rig_ids: visible.data.map((r) => r.id as string),
    p_daily_limit: dailyLimit("recheck"),
  });
  if (claim.error) {
    console.error(`recheck ${listId}: claim: ${claim.error.message}`);
    return json(500, { error: "Couldn't start the re-check. Try again." });
  }
  const c = claim.data as { started_at: string; claimed: Claimed[]; over_budget: number };
  if (!c.claimed.length) {
    if (c.over_budget) return json(429, { error: "Your list has re-checked enough rigs for today. Try again tomorrow." });
    return json(409, { error: "Those rigs are already being checked." });
  }

  after(() => runRecheck(db, listId, c.started_at, c.claimed, t0 + JOB_BUDGET_MS));
  return json(202, {
    claimed: c.claimed.length,
    claimedIds: c.claimed.map((r) => r.rig_id),
    overBudget: c.over_budget,
    startedAt: c.started_at,
  });
}
