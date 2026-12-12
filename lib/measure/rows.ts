// The parse route's answer: the wire schema Claude fills in, and the checks
// run on it before anything reaches the confirm list. No secrets here, so
// tests can import it.
import { z } from "zod";
import { DIMENSIONS, type ParsedRow } from "../measurements";

/** What Claude returns (kept plain: structured outputs don't take numeric bounds). */
export const ParseWire = z.object({
  rows: z.array(
    z.object({
      area: z.string(),
      dimension: z.enum(DIMENSIONS),
      value_in: z.number(),
      note: z.string().nullable(),
    }),
  ),
});

/** Longest dictation the route takes (a whole rig's worth is a few hundred characters). */
export const MAX_RAW = 2000;

/** Nothing in an RV is longer than this many inches (45 ft). */
const MAX_IN = 540;

/**
 * Keeps rows that make sense: a named area, a length between 0 and 45 ft,
 * rounded to a hundredth of an inch. Anything else is dropped, never guessed at.
 */
export function cleanRows(wire: z.infer<typeof ParseWire>): ParsedRow[] {
  return wire.rows.flatMap((r) => {
    const area = r.area.trim().replace(/\s+/g, " ").slice(0, 80);
    const value = Math.round(r.value_in * 100) / 100;
    if (!area || !Number.isFinite(value) || value <= 0 || value > MAX_IN) return [];
    const note = r.note?.trim().slice(0, 200) || null;
    return [{ area: area[0].toUpperCase() + area.slice(1), dimension: r.dimension, value_in: value, note }];
  });
}
