// Notes → highlights: what the model returns and how it's cleaned up. Pure,
// so the rules are unit-tested; the Claude call is in ./extract.ts.
import { z } from "zod";

export const MAX_HIGHLIGHTS = 6;
export const MAX_HIGHLIGHT_CHARS = 90;
/** A longer note is still read, up to this much (notes are short in practice). */
export const MAX_NOTE_CHARS = 8000;

export const HighlightsWire = z.object({
  highlights: z
    .array(z.object({ text: z.string().describe("One short fact, at most ~12 words") }))
    .describe(`At most ${MAX_HIGHLIGHTS}, most useful first; empty if the note has none`),
});
export type HighlightsWire = z.infer<typeof HighlightsWire>;

const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

/**
 * Trimmed, one line each, not too long, no repeats of each other or of what
 * the card already has (pinned or dismissed), most useful first, capped.
 */
export function cleanHighlights(wire: HighlightsWire, keep: readonly string[] = []): string[] {
  const seen = new Set(keep.map(norm));
  const out: string[] = [];
  for (const { text } of wire.highlights) {
    // A bullet on the card, not a sentence: no list mark, no closing period.
    let t = text.trim().replace(/\s+/g, " ").replace(/^[-•*·]\s*/, "").replace(/(?<!\.)\.$/, "");
    if (!t) continue;
    if (t.length > MAX_HIGHLIGHT_CHARS) t = `${t.slice(0, MAX_HIGHLIGHT_CHARS - 1).trimEnd()}…`;
    const key = norm(t);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
    if (out.length === MAX_HIGHLIGHTS) break;
  }
  return out;
}

export const HIGHLIGHTS_SYSTEM = `You pull the important facts out of a shopper's note about one RV, so they show on the rig's card in a shared shopping list.

A fact is worth pulling when it would matter when comparing rigs or deciding: measurements, problems or damage, what they loved or hated, layout observations (beds, doors, desk, storage), the price or deal they were offered, the dealer or salesperson, and what still needs checking.

Rules
- Only what the note says. Never add, infer or embellish.
- Each fact is short and stands alone: at most about 12 words, no full sentences needed. Keep numbers and units exactly as written.
- Most useful first. At most ${MAX_HIGHLIGHTS}. A note with nothing worth pulling (e.g. "nice", "call back") gets none.
- Skip anything listed as already on the card, even if worded differently.
- Write in the note's own voice and language; no "the shopper says".`;

export function highlightsPrompt(input: { rigName: string; body: string; already: readonly string[] }): string {
  const lines = [`Rig: ${input.rigName}`, "", "Note:", input.body.slice(0, MAX_NOTE_CHARS)];
  if (input.already.length) {
    lines.push("", "Already on the card (don't repeat):", ...input.already.map((t) => `- ${t}`));
  }
  return lines.join("\n");
}
