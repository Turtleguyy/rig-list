// The edit sheet's form ↔ rig mapping. Pure, so "what counts as a change" is
// unit-tested: saving a field marks it origin 'user' forever (research never
// touches it again), so only fields the user actually edited may be written.
import { TONES, TRUCK_CLASSES, type Rig } from "./rig-types";
import { parseNumberInput, parseUrlLines } from "./format";
import type { SupabaseClient } from "@supabase/supabase-js";
import { expectRow, type Outcome } from "./save-queue";

export const TEXT_FIELDS = ["name_raw", "make", "model", "type", "location", "seller", "master", "verdict"] as const;
export const NUMBER_FIELDS = ["year", "price", "length_ft", "dry_weight_lb", "gvwr_lb", "pin_weight_lb", "sleeps"] as const;
export const INTEGER_FIELDS: readonly string[] = ["year", "sleeps"];
export const URL_FIELDS = ["listing_urls", "tour_urls", "found_tour_urls"] as const;
export const CHOICE_FIELDS = ["truck_class", "tone"] as const;

export type EditField =
  | (typeof TEXT_FIELDS)[number]
  | (typeof NUMBER_FIELDS)[number]
  | (typeof URL_FIELDS)[number]
  | (typeof CHOICE_FIELDS)[number];

export type EditValues = Record<EditField, string>;
export type RigPatch = Partial<Pick<Rig, EditField>>;

/** What each input starts with. The form renders exactly these strings. */
export function initialEditValues(rig: Rig): EditValues {
  const values = {} as EditValues;
  for (const f of TEXT_FIELDS) values[f] = rig[f] ?? "";
  for (const f of NUMBER_FIELDS) values[f] = rig[f] === null ? "" : String(rig[f]);
  for (const f of URL_FIELDS) values[f] = rig[f].join("\n");
  for (const f of CHOICE_FIELDS) values[f] = rig[f] ?? "";
  return values;
}

// Browsers hand back textarea values with \n line endings.
const sameInput = (a: string, b: string) => a.replace(/\r\n?/g, "\n") === b.replace(/\r\n?/g, "\n");

/**
 * Compares the submitted form with what it started from. A field is written
 * only if its input changed and the parsed value differs from the current rig,
 * so opening the sheet and saving a price never rewrites (and claims) an AI
 * verdict, link or anything else the user didn't touch.
 */
export function diffRigEdit(
  rig: Rig,
  submitted: EditValues,
  /**
   * What the inputs were filled with when the sheet opened. Pass it: the rig
   * may have changed since (fresh data, research), and only what the user
   * edited relative to the form, not to the newer rig, may be written.
   */
  initial: EditValues = initialEditValues(rig),
): { patch: RigPatch; errors: Partial<Record<EditField, string>> } {
  const patch: RigPatch = {};
  const errors: Partial<Record<EditField, string>> = {};
  const touched = (f: EditField) => !sameInput(submitted[f] ?? "", initial[f]);

  for (const f of TEXT_FIELDS) {
    if (!touched(f)) continue;
    const value = submitted[f].trim() || null;
    if (f === "name_raw" && value === null) {
      errors.name_raw = "A rig needs a name.";
      continue;
    }
    if (value !== (rig[f] ?? null)) (patch as Record<string, unknown>)[f] = value;
  }

  for (const f of NUMBER_FIELDS) {
    if (!touched(f)) continue;
    const value = parseNumberInput(submitted[f]);
    const integer = INTEGER_FIELDS.includes(f);
    if (value !== null && (Number.isNaN(value) || (integer && !Number.isInteger(value)))) {
      errors[f] = integer ? "Whole number, please." : "Just the number, please.";
      continue;
    }
    if (value !== rig[f]) patch[f] = value;
  }

  for (const f of URL_FIELDS) {
    if (!touched(f)) continue;
    const urls = parseUrlLines(submitted[f]);
    if (urls.join("\n") !== rig[f].join("\n")) patch[f] = urls;
  }

  if (touched("truck_class")) {
    const v = submitted.truck_class;
    const value = (TRUCK_CLASSES as readonly string[]).includes(v) ? (v as Rig["truck_class"]) : null;
    if (value !== rig.truck_class) patch.truck_class = value;
  }
  if (touched("tone")) {
    const v = submitted.tone;
    const value = (TONES as readonly string[]).includes(v) ? (v as Rig["tone"]) : null;
    if (value !== rig.tone) patch.tone = value;
  }

  return { patch, errors };
}

/** rig_field_meta rows claiming `fields` as ours: verified, so research never overwrites them. */
export function userFieldMeta(rigId: string, fields: string[]) {
  return fields.map((field) => ({ rig_id: rigId, field, origin: "user" as const, verified: true, source_url: null }));
}

/** The fields quick add fills from what the user typed (all of them are theirs). */
export function quickAddFields(input: { price: number | null; tourUrl: string | null }): string[] {
  return ["name_raw", ...(input.price !== null ? ["price"] : []), ...(input.tourUrl !== null ? ["tour_urls"] : [])];
}

/**
 * The writes for an edit, in order. The field meta (origin 'user') goes
 * first: research skips a field once it's ours, so a run landing between the
 * two writes leaves the field alone, or writes it and is then overwritten by
 * our value. The other order let the AI's value win and get marked as ours.
 */
export function editWrites(
  db: SupabaseClient,
  rigId: string,
  patch: RigPatch,
  meta: ReturnType<typeof userFieldMeta>,
): (() => PromiseLike<Outcome>)[] {
  return [
    () => db.from("rig_field_meta").upsert(meta, { onConflict: "rig_id,field" }),
    () => expectRow(db.from("rigs").update(patch).eq("id", rigId).select("id")),
  ];
}
