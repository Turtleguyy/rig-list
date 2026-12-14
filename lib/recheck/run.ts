import "server-only";
// The re-check job: one Claude Haiku call per rig (no web search), judging it
// against the list's criteria from what's stored. Runs with the secret key in
// after(), once the route has checked access and claimed the rigs.
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { describeApiError } from "../research/errors";
import { TIMED_OUT } from "../research-status";
import { RIG_COLUMNS, type Rig, type RigCriterion, type RigDetail } from "../rig-types";
import type { Measurement } from "../measurements";
import {
  RECHECK_SYSTEM,
  RECHECK_TIMED_OUT,
  RecheckWire,
  buildRecheckPayload,
  recheckPrompt,
  type RevisedCriterion,
} from "./rules";

export const RECHECK_MODEL = "claude-haiku-5-5";
/** Rigs judged at once. */
const CONCURRENCY = 6;
/** One rig's call. */
const CALL_TIMEOUT_MS = 60_000;

export type Claimed = { rig_id: string; run_id: string };

type Usage = { input: number; output: number };

export type JudgeOutcome = { ok: true; wire: RecheckWire; usage: Usage } | { ok: false; error: string; usage: Usage };

/**
 * Judges one rig from its stored facts (no web access). The re-check uses
 * Haiku; a research run's verdict step uses its own model.
 */
export async function judge(
  prompt: string,
  signal: AbortSignal,
  opts: { model?: string; effort?: "low" | "medium" | "high"; timeoutMs?: number } = {},
): Promise<JudgeOutcome> {
  const client = new Anthropic();
  const usage = { input: 0, output: 0 };
  try {
    const message = await client.messages.parse(
      {
        model: opts.model ?? RECHECK_MODEL,
        max_tokens: 8000,
        output_config: { effort: opts.effort ?? "medium", format: zodOutputFormat(RecheckWire) },
        // Cached across the rigs of one re-check.
        system: [{ type: "text", text: RECHECK_SYSTEM, cache_control: { type: "ephemeral" } }],
        messages: [{ role: "user", content: prompt }],
      },
      { timeout: opts.timeoutMs ?? CALL_TIMEOUT_MS, maxRetries: 1, signal },
    );
    usage.input = message.usage.input_tokens + (message.usage.cache_read_input_tokens ?? 0) + (message.usage.cache_creation_input_tokens ?? 0);
    usage.output = message.usage.output_tokens;
    if (message.stop_reason === "refusal") return { ok: false, error: "The AI declined to judge this rig.", usage };
    if (message.stop_reason === "max_tokens") return { ok: false, error: "The AI's answer was cut off.", usage };
    const parsed = RecheckWire.safeParse(message.parsed_output);
    if (!parsed.success) return { ok: false, error: "The AI's answer was invalid.", usage };
    return { ok: true, wire: parsed.data, usage };
  } catch (err) {
    const error = describeApiError(err, signal.aborted);
    return { ok: false, error: error === TIMED_OUT ? RECHECK_TIMED_OUT : error, usage };
  }
}

export type ShortCriterion = RevisedCriterion & { shortId: string };

/**
 * Reads what's stored about a rig (card values, detail lines, measurements,
 * answers, highlights) and builds the judging prompt. `researched`: a
 * research run's own answers, shown to the judge as such.
 */
export async function loadFacts(
  db: SupabaseClient,
  rigId: string,
  context: string,
  criteria: readonly ShortCriterion[],
  researched?: ReadonlyMap<string, Pick<RigCriterion, "result" | "note">>,
): Promise<{ ok: true; prompt: string; decided: Map<string, Pick<RigCriterion, "criterion_id" | "result" | "note" | "origin">> } | { ok: false; error: string }> {
  const [rig, details, measurements, answers, highlights] = await Promise.all([
    db.from("rigs").select(RIG_COLUMNS).eq("id", rigId).single(),
    db.from("rig_details").select("section, label, value, position").eq("rig_id", rigId).order("section").order("position"),
    db.from("rig_measurements").select("area, dimension, value_in, note, source").eq("rig_id", rigId),
    db.from("rig_criteria").select("criterion_id, result, note, origin").eq("rig_id", rigId),
    db.from("rig_highlights").select("text, pinned").eq("rig_id", rigId).eq("dismissed", false).order("pinned", { ascending: false }),
  ]);
  const error = rig.error ?? details.error ?? measurements.error ?? answers.error ?? highlights.error;
  if (error) return { ok: false, error: error.message };
  const decided = new Map(
    (answers.data as Pick<RigCriterion, "criterion_id" | "result" | "note" | "origin">[])
      .filter((a) => a.origin === "user")
      .map((a) => [a.criterion_id, a]),
  );
  const prompt = recheckPrompt({
    rig: rig.data as unknown as Rig,
    context,
    criteria,
    decided,
    researched,
    details: details.data as Pick<RigDetail, "section" | "label" | "value">[],
    measurements: (measurements.data as Measurement[]).map((m) => ({ ...m, value_in: Number(m.value_in) })),
    highlights: (highlights.data ?? []).map((h) => h.text as string),
  });
  return { ok: true, prompt, decided };
}

/**
 * Re-checks every claimed rig, a few at a time, and ends by `deadline`
 * (epoch ms): a rig not reached by then is marked failed, so its card offers
 * Retry. Logs; never throws.
 */
export async function runRecheck(
  db: SupabaseClient,
  listId: string,
  startedAt: string,
  claimed: Claimed[],
  deadline: number,
): Promise<void> {
  const t0 = Date.now();
  const fail = async (rigId: string, error: string) => {
    const res = await db.rpc("fail_recheck", { p_rig_id: rigId, p_started_at: startedAt, p_error: error });
    if (res.error) console.error(`recheck ${rigId}: couldn't record failure: ${res.error.message}`);
  };

  const [list, criteria] = await Promise.all([
    db.from("lists").select("context").eq("id", listId).single(),
    db.from("list_criteria").select("id, name, description, kind, position, revision").eq("list_id", listId).order("position"),
  ]);
  if (list.error || criteria.error) {
    console.error(`recheck ${listId}: couldn't load the list: ${(list.error ?? criteria.error)?.message}`);
    for (const c of claimed) await fail(c.rig_id, "Couldn't load the list to re-check.");
    return;
  }
  // Short ids: models can garble a UUID.
  const shortCriteria = (criteria.data as (RevisedCriterion & { position: number })[]).map((c, i) => ({ ...c, shortId: `c${i + 1}` }));

  let ok = 0;
  let failed = 0;
  const totals = { input: 0, output: 0 };
  const queue = [...claimed];

  async function one({ rig_id: rigId, run_id: runId }: Claimed) {
    const left = deadline - Date.now();
    if (left < 10_000) {
      failed++;
      // Never sent to the AI: it doesn't count against the daily budget.
      const refund = await db.from("research_runs").delete().eq("id", runId);
      if (refund.error) console.error(`recheck ${rigId}: refund: ${refund.error.message}`);
      return fail(rigId, "Re-check ran out of time before this rig. Tap Retry.");
    }
    try {
      const facts = await loadFacts(db, rigId, list.data?.context ?? "", shortCriteria);
      if (!facts.ok) {
        failed++;
        console.error(`recheck ${rigId}: load: ${facts.error}`);
        return fail(rigId, "Couldn't load the rig to re-check.");
      }
      const { prompt, decided } = facts;

      const outcome = await judge(prompt, AbortSignal.timeout(Math.min(CALL_TIMEOUT_MS, left - 5_000)));
      totals.input += outcome.usage.input;
      totals.output += outcome.usage.output;
      const metered = await db
        .from("research_runs")
        .update({ input_tokens: outcome.usage.input, output_tokens: outcome.usage.output, searches: 0 })
        .eq("id", runId);
      if (metered.error) console.error(`recheck ${rigId}: meter: ${metered.error.message}`);
      if (!outcome.ok) {
        failed++;
        return fail(rigId, outcome.error);
      }

      const payload = buildRecheckPayload(outcome.wire, shortCriteria, new Set(decided.keys()));
      const applied = await db.rpc("apply_recheck", { p_rig_id: rigId, p_started_at: startedAt, p_payload: payload });
      if (applied.error) {
        failed++;
        console.error(`recheck ${rigId}: write: ${applied.error.message}`);
        return fail(rigId, "Couldn't save the re-check.");
      }
      if (!applied.data?.ok) console.warn(`recheck ${rigId}: not applied (${applied.data?.reason})`);
      else ok++;
    } catch (err) {
      failed++;
      console.error(`recheck ${rigId}:`, err);
      await fail(rigId, "Re-check failed unexpectedly.");
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, queue.length) }, async () => {
      for (let next = queue.shift(); next; next = queue.shift()) await one(next);
    }),
  );
  console.log(
    `recheck ${listId}: ${ok} ok, ${failed} failed of ${claimed.length} in ${((Date.now() - t0) / 1000).toFixed(1)}s · ` +
      `${RECHECK_MODEL} · in ${totals.input} · out ${totals.output}`,
  );
}
