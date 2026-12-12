// "Looks right" on an AI value: it becomes ours (origin 'user', verified),
// keeping its source link, and research never replaces it again. The value
// we saw is written along with the mark: a re-run may have changed the value
// on the server since the card was drawn, and confirming must never adopt a
// value nobody looked at.
import type { SupabaseClient } from "@supabase/supabase-js";
import { expectRow, type Outcome } from "./save-queue";
import { CHOICE_FIELDS, NUMBER_FIELDS, TEXT_FIELDS, URL_FIELDS, type RigPatch } from "./rig-edit";
import type { Rig, RigCriterion } from "./rig-types";

const CONFIRMABLE: readonly string[] = [...TEXT_FIELDS, ...NUMBER_FIELDS, ...URL_FIELDS, ...CHOICE_FIELDS];

/** The values on screen for these fields (only rig columns we may write). */
export function seenValues(rig: Rig, fields: string[]): RigPatch {
  const seen: Record<string, unknown> = {};
  for (const f of fields) if (CONFIRMABLE.includes(f)) seen[f] = rig[f as keyof Rig];
  return seen as RigPatch;
}

/** Mark first, then the values: the same order as an edit (see editWrites). */
export function confirmFieldWrites(db: SupabaseClient, rig: Rig, fields: string[]): (() => PromiseLike<Outcome>)[] {
  const seen = seenValues(rig, fields);
  const meta = Object.keys(seen).map((field) => ({ rig_id: rig.id, field, origin: "user", verified: true }));
  return [
    () => db.from("rig_field_meta").upsert(meta, { onConflict: "rig_id,field" }),
    () => expectRow(db.from("rigs").update(seen).eq("id", rig.id).select("id")),
  ];
}

/** The answer and note we saw become ours. */
export function confirmCriterionWrite(db: SupabaseClient, seen: RigCriterion): PromiseLike<Outcome> {
  return expectRow(
    db
      .from("rig_criteria")
      .update({ result: seen.result, note: seen.note, origin: "user", verified: true })
      .eq("rig_id", seen.rig_id)
      .eq("criterion_id", seen.criterion_id)
      .select("rig_id"),
  );
}
