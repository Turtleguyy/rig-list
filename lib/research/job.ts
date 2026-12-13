import "server-only";
import { TIMED_OUT } from "../research-status";
// One research run, after the route has checked access and claimed it. Runs
// with the secret key inside after(): the phone's request is already done.
import type { SupabaseClient } from "@supabase/supabase-js";
import { researchRig } from "./claude";
import { buildPayload, photoCandidates } from "./payload";
import { attachPhoto } from "./photo";
import { capture } from "../analytics";

/** Leaves room under the route's 300 s for writing the result and the photo. */
export const RESEARCH_TIMEOUT_MS = 270_000;
/** Everything, photo included, ends by then (from the job's start), short of the route's 300 s. */
export const JOB_BUDGET_MS = 290_000;

/** userId: who started the run (for product analytics only). */
export type Claim = { runId: string; startedAt: string; listId: string; userId?: string };

export async function runResearch(db: SupabaseClient, rigId: string, claim: Claim): Promise<void> {
  const t0 = Date.now();
  const seconds = () => Math.round((Date.now() - t0) / 1000);
  const fail = async (error: string) => {
    const res = await db.rpc("fail_research", { p_rig_id: rigId, p_started_at: claim.startedAt, p_error: error });
    if (res.error) console.error(`research ${rigId}: couldn't record failure: ${res.error.message}`);
    await capture("research_failed", claim.userId, { list_id: claim.listId, seconds: seconds(), timed_out: error === TIMED_OUT });
  };

  try {
    const [rig, list, criteria] = await Promise.all([
      db.from("rigs").select("id, list_id, name_raw, tour_urls, listing_urls, found_tour_urls").eq("id", rigId).single(),
      db.from("lists").select("context").eq("id", claim.listId).single(),
      db.from("list_criteria").select("id, name, description, kind, position").eq("list_id", claim.listId).order("position"),
    ]);
    if (rig.error || list.error || criteria.error) {
      return await fail("Couldn't load the rig to research.");
    }

    const outcome = await researchRig(
      {
        nameRaw: rig.data.name_raw,
        tourUrls: rig.data.tour_urls,
        listingUrls: rig.data.listing_urls,
        context: list.data.context,
        // Short ids: models can garble a UUID; c1, c2… map back below.
        criteria: criteria.data.map((c, i) => ({ ...c, id: `c${i + 1}` })),
      },
      { signal: AbortSignal.timeout(RESEARCH_TIMEOUT_MS) },
    );

    const u = outcome.usage;
    console.log(
      `research ${rigId}: ${outcome.ok ? "ok" : "failed"} in ${((Date.now() - t0) / 1000).toFixed(1)}s · ` +
        `${u.model} · in ${u.inputTokens} (+${u.cacheReadTokens} cache read, +${u.cacheWriteTokens} cache write) · ` +
        `out ${u.outputTokens} · ${u.searches} searches · ${u.fetches} fetches`,
    );
    const usage = await db
      .from("research_runs")
      .update({
        input_tokens: u.inputTokens + u.cacheReadTokens + u.cacheWriteTokens,
        output_tokens: u.outputTokens,
        searches: u.searches,
      })
      .eq("id", claim.runId);
    if (usage.error) console.error(`research ${rigId}: usage: ${usage.error.message}`);

    if (!outcome.ok) return await fail(outcome.error);

    const shortIds = new Map(criteria.data.map((c, i) => [`c${i + 1}`, c.id as string]));
    const r = {
      ...outcome.result,
      criteria: outcome.result.criteria
        .filter((c) => shortIds.has(c.criterion_id))
        .map((c) => ({ ...c, criterion_id: shortIds.get(c.criterion_id)! })),
    };
    const payload = buildPayload(r, rig.data);
    console.log(
      `research ${rigId}: returned ${Object.keys(r.card).length} card values, ${r.criteria.length}/${criteria.data.length} criteria, ` +
        `${r.details.length} details, ${r.listings.length} listings, tour ${r.found_tour_url ? "yes" : "no"}, ` +
        `maker page ${r.manufacturer_url ? "yes" : "no"} → writing ${Object.keys(payload.fields).length} fields, ` +
        `${payload.criteria.length} criteria, ${payload.details.length} details`,
    );
    const applied = await db.rpc("apply_research", {
      p_rig_id: rigId,
      p_started_at: claim.startedAt,
      p_payload: payload,
    });
    if (applied.error) return await fail("Couldn't save the research.");
    if (!applied.data?.ok) {
      console.warn(`research ${rigId}: not applied (${applied.data?.reason})`);
      return;
    }

    await capture("research_done", claim.userId, {
      list_id: claim.listId,
      seconds: seconds(),
      model: u.model,
      searches: u.searches,
      fetches: u.fetches,
      input_tokens: u.inputTokens + u.cacheReadTokens + u.cacheWriteTokens,
      output_tokens: u.outputTokens,
      criteria: r.criteria.length,
    });
    await attachPhoto(db, { id: rigId, list_id: claim.listId }, photoCandidates(r), t0 + JOB_BUDGET_MS);
  } catch (err) {
    console.error(`research ${rigId}:`, err);
    await fail("Research failed unexpectedly.");
  }
}
