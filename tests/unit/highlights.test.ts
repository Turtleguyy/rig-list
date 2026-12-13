import { describe, expect, it } from "vitest";
import { MAX_HIGHLIGHTS, MAX_HIGHLIGHT_CHARS, cleanHighlights, highlightsPrompt } from "@/lib/highlights/rules";

const wire = (...texts: string[]) => ({ highlights: texts.map((text) => ({ text })) });

describe("cleanHighlights", () => {
  it("trims, joins lines and drops list bullets", () => {
    expect(cleanHighlights(wire("  - Stairs\n are steep ", "• Dealer: Sam"))).toEqual(["Stairs are steep", "Dealer: Sam"]);
  });
  it("drops a closing period, but not an ellipsis", () => {
    expect(cleanHighlights(wire("Awning motor is loud.", "Price is 62k...", "Ends at e.g."))).toEqual([
      "Awning motor is loud",
      "Price is 62k...",
      "Ends at e.g",
    ]);
  });
  it("drops empties and repeats (ignoring case and spacing)", () => {
    expect(cleanHighlights(wire("Bunk room 77 by 96", "", "bunk  room 77 by 96"))).toEqual(["Bunk room 77 by 96"]);
  });
  it("never repeats a pinned or dismissed one", () => {
    expect(cleanHighlights(wire("Soft spot by the door", "Great kitchen"), ["soft spot by the door"])).toEqual(["Great kitchen"]);
  });
  it("shortens long ones", () => {
    const [t] = cleanHighlights(wire("x".repeat(200)));
    expect(t.length).toBe(MAX_HIGHLIGHT_CHARS);
    expect(t.endsWith("…")).toBe(true);
  });
  it(`keeps at most ${MAX_HIGHLIGHTS}, in order`, () => {
    const out = cleanHighlights(wire(...Array.from({ length: 10 }, (_, i) => `Fact ${i}`)));
    expect(out).toEqual(Array.from({ length: MAX_HIGHLIGHTS }, (_, i) => `Fact ${i}`));
  });
});

describe("highlightsPrompt", () => {
  it("gives the rig, the note and what's already on the card", () => {
    const text = highlightsPrompt({ rigName: "2026 Testline Ridge", body: "Steep stairs. Desk is 60 wide.", already: ["Steep stairs"] });
    expect(text).toBe(
      "Rig: 2026 Testline Ridge\n\nNote:\nSteep stairs. Desk is 60 wide.\n\nAlready on the card (don't repeat):\n- Steep stairs",
    );
  });
  it("leaves the list out when there's nothing yet", () => {
    expect(highlightsPrompt({ rigName: "R", body: "B", already: [] })).not.toContain("Already");
  });
});
