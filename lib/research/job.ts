import "server-only";
import { TIMED_OUT } from "../research-status";
// One research run, after the route has checked access and claimed it. Runs
// with the secret key inside after(): the phone's request is already done.
//
// Two web lookups run at once (specs and listings), and each writes its
// part to the rig as soon as it lands, so the card fills in while the rest
// is still working. Then the verdict step judges the rig from everything
// stored (no web), and its write ends the run. Meanwhile the rig's
// research_progress says what's happening ("Reading grandesignrv.com").
import type { SupabaseClient } from "@supabase/supabase-js";
import { LOOKUPS, RESEARCH_MODEL, addUsage, emptyUsage, webCall, type WebCall } from "./claude";
import { LISTINGS_SYSTEM, SPECS_SYSTEM, listingsPrompt, specsPrompt, type PromptInput } from "./prompt";
import { ListingsWire, SpecsWire, parseListings, parseSpecs, type Parsed } from "./schema";
import {
  buildFinishPayload,
  buildListingsPayload,
  buildSpecsPayload,
  photoCandidates,
  type PartPayload,
} from "./payload";
import { activityLine, startProgress, type ResearchProgress, type ResearchStep, type StepState } from "./progress";
import { attachPhoto } from "./photo";
import { judge, loadFacts, type ShortCriterion } from "../recheck/run";
import { buildRecheckPayload } from "../recheck/rules";
import { capture } from "../analytics";

/** The whole run, verdict included, ends by then: leaves room under the route's 300 s for the last writes. */
export const RESEARCH_TIMEOUT_MS = 270_000;
/** The three lookups end by then, leaving the verdict step its time. */
export const LOOKUP_TIMEOUT_MS = 210_000;
/** Everything, photo included, ends by then (from the job's start), short of the route's 300 s. */
export const JOB_BUDGET_MS = 290_000;
/** At most one progress write this often (a run's steps come in bursts). */
const PROGRESS_EVERY_MS = 2_500;


/** userId: who started the run (for product analytics only). */
export type Claim = { runId: string; startedAt: string; listId: string; userId?: string };

/**
 * Keeps rigs.research_progress current: step changes go out at once, the
 * "now" line at most every few seconds. Writes go out one at a time, in
 * order, and only while this run is still the rig's live run.
 */
class ProgressWriter {
  private progress: ResearchProgress = startProgress(Date.now());
  private timer: ReturnType<typeof setTimeout> | undefined;
  private last = 0;
  private chain: Promise<void> = Promise.resolve();
  private stopped = false;

  constructor(
    private db: SupabaseClient,
    private rigId: string,
    private startedAt: string,
  ) {}

  step(step: ResearchStep, state: StepState, now?: string) {
    this.progress.steps[step] = state;
    if (now !== undefined) this.progress.now = now;
    this.flush();
  }

  activity(line: string) {
    this.progress.now = line;
    if (this.timer) return;
    const wait = Math.max(0, this.last + PROGRESS_EVERY_MS - Date.now());
    this.timer = setTimeout(() => this.flush(), wait);
  }

  flush(): Promise<void> {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (this.stopped) return this.chain;
    this.last = Date.now();
    const snapshot: ResearchProgress = { ...this.progress, at: this.last, steps: { ...this.progress.steps } };
    this.chain = this.chain.then(async () => {
      // A lost progress line is fine; a rejected chain would stop the run's
      // own writes (stop() awaits it), so it never rejects.
      try {
        const res = await this.db
          .from("rigs")
          .update({ research_progress: snapshot })
          .eq("id", this.rigId)
          .eq("research_status", "running")
          .eq("research_started_at", this.startedAt);
        if (res.error) console.warn(`research ${this.rigId}: progress: ${res.error.message}`);
      } catch (err) {
        console.warn(`research ${this.rigId}: progress:`, err);
      }
    });
    return this.chain;
  }

  /** No more writes (the run's last write clears the progress). */
  async stop() {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.stopped = true;
    await this.chain;
  }
}

type Lookup = Exclude<ResearchStep, "verdict">;
type PartOutcome<T> = { ok: true; result: T } | { ok: false; error: string; superseded?: boolean };

export async function runResearch(db: SupabaseClient, rigId: string, claim: Claim): Promise<void> {
  const t0 = Date.now();
  const seconds = () => Math.round((Date.now() - t0) / 1000);
  const usage = emptyUsage();
  const judgeUsage = { input: 0, output: 0 };
  const progress = new ProgressWriter(db, rigId, claim.startedAt);
  // Stops the other lookups when one finds the run was replaced, or the job
  // crashes: they'd go on searching (and costing) for a dead run.
  const stopLookups = new AbortController();

  const meter = async () => {
    const res = await db
      .from("research_runs")
      .update({
        input_tokens: usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens + judgeUsage.input,
        output_tokens: usage.outputTokens + judgeUsage.output,
        searches: usage.searches,
      })
      .eq("id", claim.runId);
    if (res.error) console.error(`research ${rigId}: usage: ${res.error.message}`);
  };
  const fail = async (error: string) => {
    await progress.stop();
    const res = await db.rpc("fail_research", { p_rig_id: rigId, p_started_at: claim.startedAt, p_error: error });
    if (res.error) console.error(`research ${rigId}: couldn't record failure: ${res.error.message}`);
    // A Retry shouldn't show this run's steps until its own first write.
    const cleared = await db.from("rigs").update({ research_progress: null }).eq("id", rigId).eq("research_started_at", claim.startedAt);
    if (cleared.error) console.warn(`research ${rigId}: progress: ${cleared.error.message}`);
    await capture("research_failed", claim.userId, { list_id: claim.listId, seconds: seconds(), timed_out: error === TIMED_OUT });
  };
  /** Writes one part. False: the run was replaced (timed out and retried), so it stops. */
  const apply = async (part: string, payload: PartPayload): Promise<{ ok: true } | { ok: false; error: string; superseded?: boolean }> => {
    const applied = await db.rpc("apply_research_part", { p_rig_id: rigId, p_started_at: claim.startedAt, p_payload: payload });
    if (applied.error) {
      console.error(`research ${rigId}: ${part}: write: ${applied.error.message}`);
      return { ok: false, error: "Couldn't save the research." };
    }
    if (!applied.data?.ok) {
      console.warn(`research ${rigId}: ${part}: not applied (${applied.data?.reason})`);
      return { ok: false, error: "superseded", superseded: true };
    }
    return { ok: true };
  };

  try {
    const [rig, list, criteria] = await Promise.all([
      db.from("rigs").select("id, list_id, name_raw, tour_urls, listing_urls").eq("id", rigId).single(),
      db.from("lists").select("context").eq("id", claim.listId).single(),
      db.from("list_criteria").select("id, name, description, kind, position, revision").eq("list_id", claim.listId).order("position"),
    ]);
    if (rig.error || list.error || criteria.error) {
      return await fail("Couldn't load the rig to research.");
    }
    void progress.flush();

    // Short ids: models can garble a UUID; c1, c2… map back.
    const shortCriteria: ShortCriterion[] = criteria.data.map((c, i) => ({ ...c, shortId: `c${i + 1}` }));
    const shortIds = new Map(shortCriteria.map((c) => [c.shortId, c.id]));
    const input: PromptInput = {
      nameRaw: rig.data.name_raw,
      tourUrls: rig.data.tour_urls,
      listingUrls: rig.data.listing_urls,
      context: list.data.context,
      criteria: shortCriteria.map((c) => ({ id: c.shortId, name: c.name, description: c.description, kind: c.kind })),
    };
    const lookupsEnd = AbortSignal.any([AbortSignal.timeout(LOOKUP_TIMEOUT_MS), stopLookups.signal]);

    async function lookup<T>(
      step: Lookup,
      call: Pick<WebCall, "system" | "prompt" | "wire">,
      parse: (json: unknown) => Parsed<T>,
      build: (result: T) => PartPayload | null,
    ): Promise<PartOutcome<T>> {
      const t = Date.now();
      const out = await webCall({
        ...call,
        ...LOOKUPS[step],
        signal: lookupsEnd,
        onTool: (tool, toolInput) => {
          const line = activityLine(step, tool, toolInput);
          if (line) progress.activity(line);
        },
      });
      addUsage(usage, out.usage);
      const took = `${((Date.now() - t) / 1000).toFixed(1)}s`;
      const u = out.usage;
      console.log(
        `research ${rigId}: ${step} ${out.ok ? "ok" : `failed (${out.error})`} in ${took} · ${u.model} · ` +
          `in ${u.inputTokens} (+${u.cacheReadTokens} cache read, +${u.cacheWriteTokens} cache write) · out ${u.outputTokens} · ` +
          `${u.searches} searches · ${u.fetches} fetches` +
          (u.webErrors.length ? ` · failed: ${u.webErrors.join(", ")}` : ""),
      );
      if (!out.ok) {
        progress.step(step, "failed");
        return out;
      }
      const parsed = parse(out.json);
      if (!parsed.ok) {
        progress.step(step, "failed");
        return { ok: false, error: `The AI's answer was invalid (${parsed.error}).` };
      }
      const payload = build(parsed.result);
      if (payload) {
        const written = await apply(step, payload);
        if (!written.ok) {
          if (written.superseded) stopLookups.abort();
          progress.step(step, "failed");
          return written;
        }
      }
      progress.step(step, "done");
      return { ok: true, result: parsed.result };
    }

    const [specs, listings] = await Promise.all([
      lookup("specs", { system: SPECS_SYSTEM, prompt: specsPrompt(input), wire: SpecsWire }, parseSpecs, (r) =>
        buildSpecsPayload(r, shortIds),
      ),
      lookup("listings", { system: LISTINGS_SYSTEM, prompt: listingsPrompt(input), wire: ListingsWire }, parseListings, (r) =>
        buildListingsPayload(r),
      ),
    ]);
    if ([specs, listings].some((p) => !p.ok && p.superseded)) {
      stopLookups.abort();
      await progress.stop();
      await meter();
      return;
    }
    // The specs are the heart of a card: without them there's nothing to judge.
    if (!specs.ok) {
      stopLookups.abort();
      await meter();
      return await fail(specs.error);
    }

    // The verdict, from everything stored (the photo is looked for meanwhile).
    progress.step("verdict", "working", "Weighing it against what matters to you…");
    const listingUrls = listings.ok ? buildListingsPayload(listings.result).fields.listing_urls?.value : undefined;
    const photo = attachPhoto(
      db,
      { id: rigId, list_id: claim.listId },
      photoCandidates(specs.result.manufacturer_url, (listingUrls as string[] | undefined) ?? rig.data.listing_urls),
      t0 + JOB_BUDGET_MS,
    );

    const researched = buildSpecsPayload(specs.result, shortIds).criteria ?? [];
    const facts = await loadFacts(
      db,
      rigId,
      list.data.context,
      shortCriteria,
      // Only answers the specs settled: an "unknown" (a price one, say) is the verdict step's to answer.
      new Map(researched.filter((a) => a.result !== "unknown").map((a) => [a.criterion_id, a])),
    );
    if (!facts.ok) {
      console.error(`research ${rigId}: verdict: load: ${facts.error}`);
      await meter();
      await fail("Couldn't load the rig to write the verdict.");
      return void (await photo);
    }
    const left = t0 + RESEARCH_TIMEOUT_MS - Date.now();
    const judged = await judge(facts.prompt, AbortSignal.timeout(Math.max(1_000, left)), {
      model: RESEARCH_MODEL,
      effort: "high",
      timeoutMs: Math.max(1_000, left),
    });
    judgeUsage.input += judged.usage.input;
    judgeUsage.output += judged.usage.output;
    console.log(
      `research ${rigId}: verdict ${judged.ok ? "ok" : `failed (${judged.error})`} at ${seconds()}s · ` +
        `in ${judged.usage.input} · out ${judged.usage.output}`,
    );
    await meter();
    if (!judged.ok) {
      await fail(`Couldn't write the verdict: ${judged.error}`);
      return void (await photo);
    }

    const ours = new Set(facts.decided.keys());
    const rechecked = buildRecheckPayload(judged.wire, shortCriteria, ours);
    const finish = buildFinishPayload(
      shortCriteria,
      researched,
      rechecked.criteria,
      rechecked,
      ours,
      listings.ok ? null : `Found the specs, but the price search failed: ${listings.error}`,
    );
    await progress.stop();
    const written = await apply("finish", finish);
    if (!written.ok) {
      if (!written.superseded) await fail(written.error);
      return void (await photo);
    }

    if (listings.ok) {
      await capture("research_done", claim.userId, {
        list_id: claim.listId,
        seconds: seconds(),
        model: usage.model,
        searches: usage.searches,
        fetches: usage.fetches,
        input_tokens: usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens + judgeUsage.input,
        output_tokens: usage.outputTokens + judgeUsage.output,
        criteria: finish.criteria?.length ?? 0,
      });
    } else {
      await capture("research_failed", claim.userId, { list_id: claim.listId, seconds: seconds(), timed_out: listings.error === TIMED_OUT });
    }
    console.log(`research ${rigId}: done in ${seconds()}s`);
    await photo;
  } catch (err) {
    stopLookups.abort();
    console.error(`research ${rigId}:`, err);
    await meter();
    await fail("Research failed unexpectedly.");
  }
}
