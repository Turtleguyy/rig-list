// Re-check against criteria: which answers are out of date, which rigs need a
// re-check, and the prompt that judges a rig from what's already stored
// (card values, detail lines, tape and spec measurements, our notes'
// highlights). Pure, so the rules are unit-tested; the Claude call is in
// ./run.ts. Nothing about who's shopping is in here: it all comes from the
// list's rows.
import { z } from "zod";
import type { Criterion, CriterionResult, Rig, RigCriterion, RigDetail } from "../rig-types";
import type { Measurement } from "../measurements";
import { formatInches, formatLength } from "../units";
import { CARGO_LB, TRUCK_LABELS, formatMoney, formatNumber } from "../format";
import { rigTitle } from "../rig-name";

// ---------------------------------------------------------------------------
// Out-of-date answers
// ---------------------------------------------------------------------------

/** list_criteria.revision; rows read before it existed count as 1. */
export type RevisedCriterion = Pick<Criterion, "id" | "kind" | "name" | "description"> & { revision?: number };
/** rig_criteria.criterion_revision: the revision the answer was given against (null = current). */
export type StampedAnswer = Pick<RigCriterion, "result" | "note" | "origin" | "verified" | "source_url"> & {
  criterion_revision?: number | null;
};

export type AnswerView = {
  result: CriterionResult;
  note: string | null;
  /** The AI answered an older version of this criterion: shown as "?" until re-checked. */
  stale: boolean;
  /** The AI's answer, not yet confirmed. */
  unverified: boolean;
};

/**
 * What the card shows for one criterion. Our own answers always stand (a
 * re-check never changes them). An AI answer to an older version of the
 * criterion reads "?" until the rig is re-checked.
 */
export function answerView(c: RevisedCriterion, rc: StampedAnswer | undefined): AnswerView {
  if (!rc) return { result: "unknown", note: null, stale: false, unverified: false };
  const ai = rc.origin === "ai";
  if (ai && isStale(c, rc)) return { result: "unknown", note: "Criterion changed: re-check", stale: true, unverified: false };
  return { result: rc.result, note: rc.note, stale: false, unverified: ai && !rc.verified };
}

function isStale(c: RevisedCriterion, rc: StampedAnswer): boolean {
  return rc.criterion_revision != null && rc.criterion_revision !== (c.revision ?? 1);
}

/**
 * A rig needs a re-check when one of the list's criteria has no answer for
 * it, or the AI's answer is to an older version, and there's something to
 * judge it from (detail lines or measurements). Passed and sold rigs don't.
 */
export function needsRecheck(
  rig: Pick<Rig, "id" | "status">,
  criteria: readonly RevisedCriterion[],
  answers: ReadonlyMap<string, StampedAnswer>,
  hasEvidence: boolean,
): boolean {
  if (!criteria.length || !hasEvidence) return false;
  if (rig.status === "Pass" || rig.status === "Sold") return false;
  return criteria.some((c) => {
    const rc = answers.get(c.id);
    return !rc || (rc.origin === "ai" && isStale(c, rc));
  });
}

// ---------------------------------------------------------------------------
// The re-check job's state on the card
// ---------------------------------------------------------------------------

/** Same as public.research_stale_after(). */
export const RECHECK_STALE_MS = 6 * 60 * 1000;
export const RECHECK_TIMED_OUT = "Re-check timed out";

export type RecheckFields = { recheck_status: "running" | "failed" | null; recheck_error: string | null; recheck_started_at: string | null };

export type RecheckView = { kind: "none" } | { kind: "busy" } | { kind: "failed"; error: string };

export function recheckView(rig: RecheckFields, now: number): RecheckView {
  if (rig.recheck_status === "running") {
    const started = rig.recheck_started_at ? Date.parse(rig.recheck_started_at) : NaN;
    if (Number.isFinite(started) && now - started > RECHECK_STALE_MS) return { kind: "failed", error: RECHECK_TIMED_OUT };
    return { kind: "busy" };
  }
  if (rig.recheck_status === "failed") return { kind: "failed", error: rig.recheck_error || "Re-check failed." };
  return { kind: "none" };
}

// ---------------------------------------------------------------------------
// What the model returns
// ---------------------------------------------------------------------------

export const RecheckWire = z.object({
  criteria: z.array(
    z.object({
      criterion_id: z.string(),
      result: z.enum(["yes", "partial", "no", "unknown"]),
      note: z.string().describe('Short, e.g. "Rear bunk room w/ door, 6′5″ wide by tape"'),
    }),
  ),
  verdict: z.string().describe("One or two sentences. Lead with any failed must-have."),
  tone: z.enum(["win", "maybe", "no"]),
});
export type RecheckWire = z.infer<typeof RecheckWire>;

export type RecheckPayload = {
  criteria: { criterion_id: string; revision: number; result: CriterionResult; note: string }[];
  verdict: string;
  tone: "win" | "maybe" | "no";
};

/**
 * Maps the model's short ids (c1, c2…) back to criteria and their revisions,
 * keeps one answer per criterion, and drops answers to criteria we decided
 * ourselves (the database would skip them anyway).
 */
export function buildRecheckPayload(
  wire: RecheckWire,
  criteria: readonly (RevisedCriterion & { shortId: string })[],
  ours: ReadonlySet<string>,
): RecheckPayload {
  const byShort = new Map(criteria.map((c) => [c.shortId, c]));
  const seen = new Set<string>();
  const out: RecheckPayload["criteria"] = [];
  for (const a of wire.criteria) {
    const c = byShort.get(a.criterion_id.trim());
    if (!c || seen.has(c.id) || ours.has(c.id)) continue;
    seen.add(c.id);
    out.push({ criterion_id: c.id, revision: c.revision ?? 1, result: a.result, note: a.note.trim().slice(0, 200) });
  }
  // One the AI left out still gets an answer, stamped with this revision, or
  // the rig would keep asking for a re-check that can't change anything.
  for (const c of criteria) {
    if (seen.has(c.id) || ours.has(c.id)) continue;
    out.push({ criterion_id: c.id, revision: c.revision ?? 1, result: "unknown", note: "Not enough detail to say" });
  }
  return { criteria: out, verdict: wire.verdict.trim().slice(0, 600), tone: wire.tone };
}

// ---------------------------------------------------------------------------
// The prompt
// ---------------------------------------------------------------------------

/** Stable across rigs and lists (so it caches): the rules only. */
export const RECHECK_SYSTEM = `You judge one RV (usually a fifth wheel) against a shopping list's criteria, using only the facts given: the card values, detail lines, measurements and the shoppers' notes. You have no web access and must not use outside knowledge about this model.

For each criterion
- Answer yes, partial, no or unknown, with a short note that says what shows it.
- Unknown when the facts given don't settle it. Never guess or fill gaps from general knowledge.
- Tape measurements were taken in person by the shoppers. They beat brochure specs and detail lines when they disagree. When a tape measurement decides an answer, cite it in the note with "by tape", e.g. "~ 6′5″ wide by tape".
- Answers the shoppers already decided are listed as decided: treat them as true, and don't contradict them in the verdict.
- Answers marked RESEARCHED were just found on the web, with sources: keep them unless the other facts clearly contradict them.
- Return one answer per criterion id given, using those ids.

Verdict and tone
- verdict: one or two plain sentences on how well this rig fits these shoppers. Weigh must-haves first. If the rig fails a must-have, say so plainly in the first sentence.
- tone: "no" if it fails a must-have; "win" if every must-have is a clear yes and nothing serious counts against it; otherwise "maybe".

Finish with the JSON object the response format asks for, and nothing else.`;

export type RecheckInput = {
  rig: Pick<
    Rig,
    | "name_raw"
    | "year"
    | "make"
    | "model"
    | "type"
    | "price"
    | "length_ft"
    | "dry_weight_lb"
    | "gvwr_lb"
    | "pin_weight_lb"
    | "sleeps"
    | "master"
    | "truck_class"
  >;
  context: string;
  criteria: readonly (RevisedCriterion & { shortId: string })[];
  /** Answers that are ours (origin 'user'), by criterion id. */
  decided: ReadonlyMap<string, Pick<RigCriterion, "result" | "note">>;
  /** A research run's own sourced answers, by criterion id (only from the run that's judging). */
  researched?: ReadonlyMap<string, Pick<RigCriterion, "result" | "note">>;
  details: readonly Pick<RigDetail, "section" | "label" | "value">[];
  measurements: readonly Pick<Measurement, "area" | "dimension" | "value_in" | "note" | "source">[];
  /** Highlights from the shoppers' notes that weren't dismissed. */
  highlights: readonly string[];
};

export function recheckPrompt(input: RecheckInput): string {
  const r = input.rig;
  const lines: string[] = [`Rig: ${rigTitle(r)}`];
  const card: [string, string | null][] = [
    ["Type", r.type],
    ["Price", r.price !== null ? formatMoney(r.price) : null],
    ["Length", r.length_ft !== null ? `${formatNumber(r.length_ft)} ft` : null],
    ["Dry weight", r.dry_weight_lb !== null ? `${formatNumber(r.dry_weight_lb)} lb (loaded est. ${formatNumber(r.dry_weight_lb + CARGO_LB)} lb)` : null],
    ["GVWR", r.gvwr_lb !== null ? `${formatNumber(r.gvwr_lb)} lb` : null],
    ["Pin weight", r.pin_weight_lb !== null ? `${formatNumber(r.pin_weight_lb)} lb` : null],
    ["Sleeps", r.sleeps !== null ? String(r.sleeps) : null],
    ["Master", r.master],
    ["Truck", r.truck_class ? TRUCK_LABELS[r.truck_class] : null],
  ];
  for (const [label, value] of card) if (value) lines.push(`${label}: ${value}`);

  lines.push("", "List context:", input.context.trim() || "(none given)", "", "Criteria:");
  for (const c of input.criteria) {
    const decided = input.decided.get(c.id);
    const head = `- id ${c.shortId} · ${c.kind === "must" ? "MUST-HAVE" : "nice to have"} · ${c.name}: ${c.description || "(no description)"}`;
    const researched = decided ? undefined : input.researched?.get(c.id);
    if (decided) lines.push(`${head}\n  DECIDED by the shoppers: ${decided.result}${decided.note ? ` (${decided.note})` : ""}`);
    else if (researched) lines.push(`${head}\n  RESEARCHED: ${researched.result}${researched.note ? ` (${researched.note})` : ""}`);
    else lines.push(head);
  }

  lines.push("", "Detail lines:");
  if (input.details.length) {
    let section = "";
    for (const d of input.details) {
      if (d.section !== section) {
        section = d.section;
        lines.push(`[${section}]`);
      }
      lines.push(`- ${d.label ? `${d.label}: ` : ""}${d.value}`);
    }
  } else {
    lines.push("(none)");
  }

  const tape = input.measurements.filter((m) => m.source === "tape");
  const spec = input.measurements.filter((m) => m.source === "spec");
  const fmt = (m: RecheckInput["measurements"][number]) =>
    `- ${m.area} ${m.dimension}: ${formatLength(m.value_in)} (${formatInches(m.value_in)})${m.note ? `, ${m.note}` : ""}`;
  lines.push("", "Tape measurements (taken in person):", ...(tape.length ? tape.map(fmt) : ["(none)"]));
  if (spec.length) lines.push("", "Spec measurements (brochure):", ...spec.map(fmt));

  lines.push("", "From the shoppers' notes:", ...(input.highlights.length ? input.highlights.map((h) => `- ${h}`) : ["(none)"]));
  return lines.join("\n");
}
