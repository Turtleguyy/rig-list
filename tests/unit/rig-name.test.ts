import { describe, expect, it } from "vitest";
import {
  cleanUrl,
  extractYear,
  findDuplicate,
  normalizeName,
  normalizeUrl,
  rigTitle,
  splitVerdict,
  tiktokUrl,
  httpUrl,
} from "@/lib/rig-name";

const blank = { year: null, make: null, model: null, tour_urls: [], found_tour_urls: [] };

describe("extractYear", () => {
  it("finds a leading model year", () => {
    expect(extractYear("2026 Grand Design Solitude 414LJMJ")).toBe(2026);
  });
  it("finds a year later in the name", () => {
    expect(extractYear("Grand Design 2024 Solitude")).toBe(2024);
  });
  it("ignores model numbers that aren't years", () => {
    expect(extractYear("Solitude 414LJMJ")).toBeNull();
    expect(extractYear("Montana 3901RK")).toBeNull();
    expect(extractYear("Model 3100")).toBeNull();
  });
});

describe("normalizeName", () => {
  it("ignores case, spacing and punctuation", () => {
    expect(normalizeName("2026 Grand Design Solitude 414-LJMJ")).toBe(
      normalizeName("2026 grand design  solitude 414ljmj"),
    );
  });
});

describe("rigTitle", () => {
  it("uses year/make/model when known", () => {
    expect(rigTitle({ name_raw: "x", year: 2026, make: "Grand Design", model: "Solitude 414LJMJ" })).toBe(
      "2026 Grand Design Solitude 414LJMJ",
    );
  });
  it("falls back to what was typed", () => {
    expect(rigTitle({ name_raw: "  2025 Testline Ridge 395DS ", year: 2025, make: null, model: null })).toBe(
      "2025 Testline Ridge 395DS",
    );
  });
});

describe("httpUrl", () => {
  it.each([
    ["https://maker.example/rig?x=1", "https://maker.example/rig?x=1"],
    [" http://dealer.example/a ", "http://dealer.example/a"],
    ["javascript:alert(1)", null],
    ["data:text/html,hi", null],
    ["ftp://files.example/x", null],
    ["maker.example/rig", null],
    ["", null],
    [null, null],
  ])("%s → %s", (input, want) => {
    expect(httpUrl(input)).toBe(want);
  });
});

describe("tiktokUrl", () => {
  it("slugs make + model, stripping parentheses", () => {
    expect(tiktokUrl({ name_raw: "", year: 2026, make: "Grand Design", model: "Solitude 414LJMJ (Mid-Bunk)" })).toBe(
      "https://www.tiktok.com/discover/grand-design-solitude-414ljmj",
    );
  });
  it("uses the typed name minus the year before research", () => {
    expect(tiktokUrl({ name_raw: "2026 Sample Coach 3610", year: 2026, make: null, model: null })).toBe(
      "https://www.tiktok.com/discover/sample-coach-3610",
    );
  });
  it("returns null with nothing to slug", () => {
    expect(tiktokUrl({ name_raw: "2026", year: 2026, make: null, model: null })).toBeNull();
  });
});

describe("normalizeUrl", () => {
  it("drops scheme, www, trailing slash and TikTok share params", () => {
    expect(normalizeUrl("https://www.tiktok.com/@dealer/video/123/?is_from_webapp=1&sender_device=pc")).toBe(
      "tiktok.com/@dealer/video/123",
    );
    expect(normalizeUrl("tiktok.com/@dealer/video/123")).toBe("tiktok.com/@dealer/video/123");
  });
  it("keeps YouTube's video id only", () => {
    expect(normalizeUrl("https://m.youtube.com/watch?v=abc&t=30s&si=zzz")).toBe("youtube.com/watch?v=abc");
    expect(normalizeUrl("https://youtu.be/abc?si=zzz")).toBe("youtu.be/abc");
  });
  it("keeps meaningful params elsewhere, minus tracking", () => {
    expect(normalizeUrl("https://dealer.com/unit?id=7&utm_source=x")).toBe("dealer.com/unit?id=7");
  });
});

describe("cleanUrl", () => {
  it("adds https to bare links and blanks to null", () => {
    expect(cleanUrl(" youtube.com/watch?v=1 ")).toBe("https://youtube.com/watch?v=1");
    expect(cleanUrl("http://x.com")).toBe("http://x.com");
    expect(cleanUrl("  ")).toBeNull();
  });
});

describe("findDuplicate", () => {
  const rigs = [
    { ...blank, id: "a", name_raw: "2026 Grand Design Solitude 414LJMJ", tour_urls: ["https://www.tiktok.com/@d/video/1"] },
    { ...blank, id: "b", name_raw: "sample coach", year: 2025, make: "Sample", model: "Coach 3610" },
    { ...blank, id: "c", name_raw: "Ridge", found_tour_urls: ["https://youtu.be/xyz"] },
  ];

  it("matches the typed name ignoring case and punctuation", () => {
    expect(findDuplicate(rigs, "2026 grand design solitude 414-ljmj", null)).toEqual({
      kind: "same-name",
      rigId: "a",
      tourOn: null,
    });
  });
  it("matches year/make/model filled by research", () => {
    expect(findDuplicate(rigs, "2025 Sample Coach 3610", null)).toMatchObject({ kind: "same-name", rigId: "b" });
  });
  it("says when the tour link is already on the matching rig", () => {
    expect(findDuplicate(rigs, "2026 Grand Design Solitude 414LJMJ", "tiktok.com/@d/video/1/?is_from_webapp=1")).toEqual({
      kind: "same-name",
      rigId: "a",
      tourOn: "a",
    });
  });
  it("on a name match, says when the tour link is on a different rig", () => {
    // Rig b's name, rig c's (AI-found) tour: the link must not be copied onto b.
    expect(findDuplicate(rigs, "2025 Sample Coach 3610", "https://youtu.be/xyz")).toEqual({
      kind: "same-name",
      rigId: "b",
      tourOn: "c",
    });
  });
  it("on a name match with a brand-new tour link, says it's on no rig", () => {
    expect(findDuplicate(rigs, "Ridge", "https://youtu.be/new")).toEqual({ kind: "same-name", rigId: "c", tourOn: null });
  });
  it("matches a tour link already on another rig, including AI-found ones", () => {
    expect(findDuplicate(rigs, "Something new", "https://youtu.be/xyz?si=q")).toEqual({ kind: "same-tour", rigId: "c" });
  });
  it("lets a different year through as a new rig", () => {
    expect(findDuplicate(rigs, "2025 Grand Design Solitude 414LJMJ", null)).toEqual({ kind: "new" });
  });
});

describe("splitVerdict", () => {
  // A first sentence over 170 chars folds at its last clause break before 150.
  const longHead = (sep: string) =>
    "This fifth wheel has a genuinely good rear bunk room with a real door and a desk nook that could work" +
    sep +
    "though the office space is cramped and the kitchen island blocks the hallway when the slides are in. Second sentence follows here.";

  for (const [name, sep] of [["em dash", " — "], ["comma", ", "], ["semicolon", "; "], ["colon", ": "]] as const) {
    it(`cuts cleanly past a ${name}`, () => {
      const { head, rest } = splitVerdict(longHead(sep));
      expect(head).toBe("This fifth wheel has a genuinely good rear bunk room with a real door and a desk nook that could work…");
      expect(rest).toMatch(/^though the office/);
    });
  }

  it("keeps short verdicts whole", () => {
    expect(splitVerdict("Great rig. Small tail.")).toEqual({ head: "Great rig. Small tail.", rest: "" });
  });
  it("folds everything after the first sentence", () => {
    const v =
      "Best two-bedroom layout we've seen so far this month. The bunk room has a real door and the office fits two desks.";
    expect(splitVerdict(v)).toEqual({
      head: "Best two-bedroom layout we've seen so far this month.",
      rest: "The bunk room has a real door and the office fits two desks.",
    });
  });
});
